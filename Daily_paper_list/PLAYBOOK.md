# Daily Journal Digest — how it works

Replaces the old openclaw "Daily Morning Brief" cron (which also did
weather + Telegram — both dropped here).

## Trigger

Windows Scheduled Task **"Daily Journal Digest"**, daily at 07:00
Asia/Singapore, running `run_digest.ps1`.

## Pipeline

1. **`fetch_papers.py`** (plain Python, no LLM) — fetches the 5 feeds in
   `rss_feeds.txt`, resolves DOIs via CrossRef, extracts authors/dates
   embedded in ScienceDirect's `<description>` field, filters out anything
   already in `seen-papers.json`, records every fetched candidate into
   `seen-papers.json` (pruning entries older than 60 days), and prints the
   still-unseen candidates as JSON to stdout.
2. **`run_digest.ps1`** (the wrapper) reads that JSON plus
   `research_topics.txt`, and if there's anything new, builds a prompt with
   both embedded as plain text and pipes it into `claude -p` via stdin.
   Claude's only job is to select up to 5 relevant papers and write one
   file — it is **not** given Bash access in this invocation (paper
   titles/abstracts are untrusted external text, so the automated run
   doesn't hand it a tool that could act on an injection attempt).
3. The note is saved to
   `C:\git\My-Vault\Research\Paper-digest\journal-digest-{date}.md`.

## Output format (exact)

```
# Journal Digest — YYYY-MM-DD

- [ ] **Paper Title**
  - *Journal Name* · Available online DD Mon YYYY
  - Author1, Author2, Author3
  - https://doi.org/10.xxxx/xxxxxx
```

No Topics/Sources preamble, no "Selected Papers (N)" heading, no closing
note, no weather, no emoji. `doi_url` is always preferred; the raw
ScienceDirect `link` is only used as a fallback when DOI resolution fails
for that paper.

## Files in this folder

| File | Role |
|------|------|
| `run_digest.ps1` | Entry point run by the scheduled task |
| `fetch_papers.py` | RSS fetch + DOI resolution + dedup (no LLM) |
| `rss_feeds.txt` | The 5 feed URLs |
| `research_topics.txt` | The 6 topics used for relevance matching |
| `seen-papers.json` | Every candidate ever fetched (selected or not), `{doi, doi_url, link, title, firstSeen}`; pruned at 60 days |
| `run_log.txt` | Append-only log of each run |
| `last_prompt.txt` | The exact prompt sent to Claude on the most recent run (debugging) |

## Debugging a run

Check `run_log.txt` for fetch counts, DOI-resolution results, and Claude's
final reply. If nothing was saved, check whether the log says "No new
candidate papers today" (expected — dedup working) vs an actual error.
