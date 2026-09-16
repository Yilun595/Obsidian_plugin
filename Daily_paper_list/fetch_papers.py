#!/usr/bin/env python3
"""
fetch_papers.py
Fetches RSS feeds listed in rss_feeds.txt, resolves DOIs via CrossRef,
filters out anything already seen, records every fetched candidate into
seen-papers.json (so nothing is ever re-surfaced), and prints the
still-unseen candidates as a JSON array to stdout for relevance selection.

Usage:
    python fetch_papers.py [feeds_file] [topics_file] [seen_file]

Defaults (relative to this script's directory):
    feeds_file  = rss_feeds.txt
    topics_file = research_topics.txt
    seen_file   = seen-papers.json

Output (stdout): JSON array of paper objects:
    [
      {
        "title": "...",
        "authors": "...",
        "journal": "...",
        "published": "...",
        "doi": "...",
        "doi_url": "...",
        "link": "..."
      },
      ...
    ]

Side effect: seen_file is updated in place — every candidate returned here
(and every one that was filtered out for already being seen) is recorded,
and entries older than SEEN_RETENTION_DAYS are pruned.
"""

import sys
import os
import json
import re
import io
import urllib.request
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, date, timezone, timedelta

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))

NAMESPACES = {
    "dc":      "http://purl.org/dc/elements/1.1/",
    "content": "http://purl.org/rss/1.0/modules/content/",
    "prism":   "http://prismstandard.org/namespaces/basic/2.0/",
    "atom":    "http://www.w3.org/2005/Atom",
}

DOI_RE = re.compile(r"10\.\d{4,9}/[^\s\"'<>]+", re.IGNORECASE)
SD_RSS_RE = re.compile(r"rss\.sciencedirect\.com/publication/science/(\d{8})", re.IGNORECASE)

CUTOFF_DAYS = 7            # RSS feeds are only checked for items published within this window
SEEN_RETENTION_DAYS = 60   # prune seen-list entries older than this (pure housekeeping)
MAX_ABSTRACT_CHARS = 600

CROSSREF_EMAIL = "yilun.li@bears-berkeley.sg"
CROSSREF_TIMEOUT = 15


def _text(el, tag, ns_key=None):
    child = el.find(f"{{{NAMESPACES[ns_key]}}}{tag}") if ns_key else el.find(tag)
    return (child.text or "").strip() if child is not None else ""


def _all_text(el, tag, ns_key=None):
    """Return a list of stripped text values for every matching child (e.g. multiple dc:creator)."""
    path = f"{{{NAMESPACES[ns_key]}}}{tag}" if ns_key else tag
    return [(c.text or "").strip() for c in el.findall(path) if (c.text or "").strip()]


def extract_authors(item_el):
    creators = _all_text(item_el, "creator", "dc")
    if creators:
        return ", ".join(creators)
    return ""


PUBDATE_DESC_RE = re.compile(r"Publication date:\s*(.*?)\s*Source:", re.IGNORECASE)
AUTHORS_DESC_RE = re.compile(r"Author\(s\):\s*(.*)$", re.IGNORECASE)


def extract_from_description(clean_desc):
    """ScienceDirect feeds embed 'Publication date: ... Source: ... Author(s): ...'
    inside the description instead of using pubDate/dc:creator. Pull them out."""
    pub_date = ""
    authors = ""
    m = PUBDATE_DESC_RE.search(clean_desc)
    if m:
        pub_date = m.group(1).strip()
    m = AUTHORS_DESC_RE.search(clean_desc)
    if m:
        authors = m.group(1).strip()
    return pub_date, authors


def extract_doi(item_el, link_text):
    doi = _text(item_el, "doi", "prism")
    if doi:
        return doi.strip()
    for id_el in item_el.findall(f"{{{NAMESPACES['dc']}}}identifier"):
        val = (id_el.text or "").strip()
        if val.lower().startswith("doi:"):
            return val[4:].strip()
        m = DOI_RE.search(val)
        if m:
            return m.group(0)
    m = DOI_RE.search(link_text)
    if m:
        return m.group(0)
    guid = _text(item_el, "guid")
    m = DOI_RE.search(guid)
    if m:
        return m.group(0)
    return ""


def _normalise_title(t):
    t = t.lower().strip()
    t = re.sub(r"[^a-z0-9\s]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def _normalise_url(u):
    u = (u or "").strip().rstrip("/")
    u = re.sub(r"\?.*$", "", u)  # strip query params (e.g. ?dgcid=rss_sd_all)
    return u


def batch_resolve_dois_via_crossref(papers_without_doi, feed_url):
    count = len(papers_without_doi)
    if count == 0:
        return

    sd_match = SD_RSS_RE.search(feed_url)
    if sd_match:
        issn = sd_match.group(1)
        hyphen_issn = f"{issn[:4]}-{issn[4:]}"
        print(f"[INFO]   Batch DOI resolve via CrossRef (ISSN {hyphen_issn}, {count} papers)", file=sys.stderr)
        try:
            url = (
                f"https://api.crossref.org/journals/{issn}/works"
                f"?rows=100&sort=published&order=desc"
                f"&mailto={urllib.parse.quote(CROSSREF_EMAIL)}"
            )
            req = urllib.request.Request(url, headers={"User-Agent": "JournalDigest/1.0 (mailto:" + CROSSREF_EMAIL + ")"})
            with urllib.request.urlopen(req, timeout=CROSSREF_TIMEOUT) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            items = data.get("message", {}).get("items", [])
            lookup = {}
            for item in items:
                t = item.get("title", [""])[0]
                if t:
                    lookup[_normalise_title(t)] = item.get("DOI", "").strip()
            resolved = 0
            for p in papers_without_doi:
                doi = lookup.get(_normalise_title(p["title"]), "")
                if doi:
                    p["doi"] = doi
                    p["doi_url"] = f"https://doi.org/{doi}"
                    resolved += 1
            print(f"[INFO]     -> resolved {resolved}/{count} DOIs", file=sys.stderr)
            return
        except Exception as exc:
            print(f"[WARN]   Batch CrossRef failed: {exc}", file=sys.stderr)
            print("[INFO]   Falling back to per-title CrossRef lookups...", file=sys.stderr)

    for p in papers_without_doi:
        title = p["title"]
        print(f"[INFO]   Resolving DOI via CrossRef: {title[:60]}...", file=sys.stderr)
        try:
            query_url = (
                "https://api.crossref.org/works?query.title="
                + urllib.parse.quote(title)
                + "&rows=1"
                + f"&mailto={urllib.parse.quote(CROSSREF_EMAIL)}"
            )
            req = urllib.request.Request(query_url, headers={"User-Agent": "JournalDigest/1.0 (mailto:" + CROSSREF_EMAIL + ")"})
            with urllib.request.urlopen(req, timeout=8) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            items = data.get("message", {}).get("items", [])
            if items:
                doi = items[0].get("DOI", "").strip()
                if doi:
                    p["doi"] = doi
                    p["doi_url"] = f"https://doi.org/{doi}"
        except Exception as exc:
            print(f"[WARN]   CrossRef lookup failed for '{title[:50]}...': {exc}", file=sys.stderr)


def parse_date(date_str):
    if not date_str:
        return None
    for fmt in ("%a, %d %b %Y %H:%M:%S %z", "%a, %d %b %Y %H:%M:%S GMT", "%a, %d %b %Y %H:%M:%S +0000"):
        try:
            return datetime.strptime(date_str, fmt)
        except ValueError:
            pass
    for fmt in ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%d"):
        try:
            return datetime.strptime(date_str, fmt)
        except ValueError:
            pass
    return None


def is_recent(date_str, cutoff_days=CUTOFF_DAYS):
    dt = parse_date(date_str)
    if dt is None:
        return True
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    cutoff = datetime.now(timezone.utc) - timedelta(days=cutoff_days)
    return dt >= cutoff


def fetch_feed(url):
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; JournalDigestBot/1.0; +https://github.com/openclaw)"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read()


def parse_feed(xml_bytes, feed_url):
    papers = []
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        print(f"[WARN] XML parse error for {feed_url}: {exc}", file=sys.stderr)
        return papers

    tag = root.tag.lower()
    is_atom = "atom" in tag or root.tag == f"{{{NAMESPACES['atom']}}}feed"

    if is_atom:
        items = root.findall(f"{{{NAMESPACES['atom']}}}entry")
        journal = _text(root, "title", "atom") or _text(root, "title") or feed_url
    else:
        channel = root.find("channel")
        items = channel.findall("item") if channel is not None else root.findall("item")
        journal = _text(channel, "title") if channel is not None else feed_url

    journal = re.sub(r"^ScienceDirect Publication:\s*", "", journal).strip()

    for item in items:
        if is_atom:
            title = _text(item, "title", "atom") or _text(item, "title")
            link = ""
            for link_el in item.findall(f"{{{NAMESPACES['atom']}}}link"):
                rel = link_el.get("rel", "alternate")
                if rel == "alternate":
                    link = link_el.get("href", "")
                    break
            if not link:
                link = _text(item, "link", "atom") or _text(item, "link")
            pub_date = (
                _text(item, "published", "atom") or _text(item, "updated", "atom")
                or _text(item, "published") or _text(item, "updated")
            )
            abstract = _text(item, "summary", "atom") or _text(item, "content", "atom") or _text(item, "summary")
        else:
            title = _text(item, "title")
            link = _text(item, "link")
            pub_date = _text(item, "pubDate")
            abstract = _text(item, "description") or _text(item, "abstract", "dc") or _text(item, "description", "content")

        if not is_recent(pub_date):
            continue

        title = re.sub(r"<[^>]+>", "", title).strip()
        abstract = re.sub(r"<[^>]+>", " ", abstract)
        abstract = re.sub(r"\s+", " ", abstract).strip()

        doi = extract_doi(item, link)
        doi_url = f"https://doi.org/{doi}" if doi else ""
        authors = extract_authors(item)

        desc_pub_date, desc_authors = extract_from_description(abstract)
        if not pub_date:
            pub_date = desc_pub_date
        if not authors:
            authors = desc_authors

        if len(abstract) > MAX_ABSTRACT_CHARS:
            abstract = abstract[:MAX_ABSTRACT_CHARS].rstrip() + "..."

        papers.append({
            "title": title,
            "authors": authors,
            "doi": doi,
            "doi_url": doi_url,
            "journal": journal,
            "published": pub_date,
            "link": link,
            "abstract": abstract,
        })

    return papers


def load_seen(seen_file):
    if not os.path.exists(seen_file):
        return []
    with open(seen_file, encoding="utf-8-sig") as fh:
        data = json.load(fh)
    return data.get("seen", [])


def save_seen(seen_file, seen_entries):
    with open(seen_file, "w", encoding="utf-8") as fh:
        json.dump({"seen": seen_entries}, fh, indent=2, ensure_ascii=False)


def main():
    feeds_file = sys.argv[1] if len(sys.argv) > 1 else os.path.join(SCRIPT_DIR, "rss_feeds.txt")
    seen_file = sys.argv[3] if len(sys.argv) > 3 else os.path.join(SCRIPT_DIR, "seen-papers.json")

    try:
        with open(feeds_file, encoding="utf-8") as fh:
            urls = [line.strip() for line in fh if line.strip() and not line.startswith("#")]
    except FileNotFoundError:
        print(f"[ERROR] Feeds file not found: {feeds_file}", file=sys.stderr)
        sys.exit(1)

    seen_entries = load_seen(seen_file)
    today = date.today()

    # prune entries older than SEEN_RETENTION_DAYS
    kept = []
    for e in seen_entries:
        try:
            first_seen = datetime.strptime(e["firstSeen"], "%Y-%m-%d").date()
        except (KeyError, ValueError):
            kept.append(e)
            continue
        if (today - first_seen).days <= SEEN_RETENTION_DAYS:
            kept.append(e)
    pruned_count = len(seen_entries) - len(kept)
    seen_entries = kept

    seen_keys = set()
    for e in seen_entries:
        if e.get("doi_url"):
            seen_keys.add(_normalise_url(e["doi_url"]))
        if e.get("link"):
            seen_keys.add(_normalise_url(e["link"]))

    all_papers = []
    for url in urls:
        print(f"[INFO] Fetching: {url}", file=sys.stderr)
        try:
            xml_bytes = fetch_feed(url)
            papers = parse_feed(xml_bytes, url)
            print(f"[INFO]   -> {len(papers)} recent paper(s)", file=sys.stderr)
            papers_needing_doi = [p for p in papers if not p["doi"]]
            if papers_needing_doi:
                batch_resolve_dois_via_crossref(papers_needing_doi, url)
            all_papers.extend(papers)
        except Exception as exc:
            print(f"[WARN] Failed to fetch {url}: {exc}", file=sys.stderr)

    unseen = []
    newly_seen = []
    for p in all_papers:
        key_doi = _normalise_url(p["doi_url"]) if p["doi_url"] else None
        key_link = _normalise_url(p["link"]) if p["link"] else None
        if (key_doi and key_doi in seen_keys) or (key_link and key_link in seen_keys):
            continue
        unseen.append(p)
        newly_seen.append({
            "doi": p["doi"],
            "doi_url": p["doi_url"],
            "link": p["link"],
            "title": p["title"],
            "firstSeen": today.isoformat(),
        })
        if key_doi:
            seen_keys.add(key_doi)
        if key_link:
            seen_keys.add(key_link)

    seen_entries.extend(newly_seen)
    save_seen(seen_file, seen_entries)
    print(f"[INFO] Seen-list: pruned {pruned_count} old entries, added {len(newly_seen)} new, "
          f"total now {len(seen_entries)}", file=sys.stderr)

    # abstract not needed downstream once selection context isn't required; keep it for relevance judging
    print(json.dumps(unseen, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
