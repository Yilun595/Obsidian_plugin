# DOI Research Note — Obsidian Plugin Summary

## Overview
**DOI Research Note** is an Obsidian plugin that automates the creation of structured markdown notes for academic papers. Given a **DOI** (Digital Object Identifier), it fetches metadata from the **Crossref API** and generates a formatted note with YAML frontmatter and a template-driven body.

## How It Works

1. **User triggers the command** `NewPaperNoteDOI` from the command palette.
2. **A modal appears** asking for a DOI (e.g., `10.1016/j.jbiomech.2023.111000`). It strips any `https://doi.org/` prefix automatically.
3. **A subfolder picker appears**, listing the direct subfolders of the configured Route Folder (plus a "(root of ...)" option). This is a fuzzy-searchable modal (`FuzzySuggestModal`); only existing folders can be chosen — the folder isn't created on the fly.
4. **The plugin calls the Crossref API** (`https://api.crossref.org/works/{doi}`), sending a `User-Agent` header with the user's email for Crossref's Polite Pool.
5. **Extracted metadata:**
   - **Title** — sanitized to remove invalid filename characters (`\ / : * ? " < > |` → `-`)
   - **Journal** — from `container-title`
   - **Year** — from `published` date-parts, falling back to `issued` date-parts
6. **A markdown file is created** in the chosen subfolder, named after the sanitized title (falling back to the DOI with `/` replaced by `-`).

## File Structure

| File | Purpose |
|---|---|
| `main.ts` | Plugin source code (Plugin class, DOI input modal, subfolder picker, settings tab) |
| `manifest.json` | Plugin metadata (id: `doi-research-note`, minAppVersion: 0.15.0) |
| `package.json` | Dependencies: Obsidian API, TypeScript, esbuild |
| `tsconfig.json` | TypeScript configuration (target ES2020, module ESNext) |
| `esbuild.config.mjs` | Build script — bundles `main.ts` into `main.js` |
| `styles.css` | Styling for the DOI input modal |
| `Paper Note-template.md` | Default template used as the body of new notes |
| `main.js` | Compiled/bundled output (git-ignored, built locally) |

## Generated Note Structure

Each note contains **YAML frontmatter**, built entirely in code from the Crossref metadata (not from the template file), followed by the template's body:

```yaml
---
title: "Sanitized Article Title"
year: 2023
journal: "Journal Name"
doi: 10.1016/...
tags:
  - paper
  - status/unread
date: 2026-09-15
city:
climate zone:
country:
type:
---
```

The template file's own frontmatter (if any) is stripped and discarded — only its body is used. The body includes sections for:
- **Key Note** (abstract/critique callout)
- **Research Question** (context & objective)
- **Method Summary**
- **Result Summary**
- **Related Papers**
- **To-Do / Follow-up**

## Configuration (Settings Tab)

| Setting | Description | Default |
|---|---|---|
| Email (Crossref Polite Pool) | Email included in the User-Agent header for Crossref API access | `YOUR_EMAIL@EXAMPLE.COM` |
| Route Folder | Base folder for paper notes; at note-creation time you pick a subfolder inside it to save into | `Paper Note` |
| Template Path | Vault path to the template file (without `.md`) | `template/Paper Note-template` |

## Key Behaviors

- **Subfolder selection:** Creating a note is a two-step flow — enter DOI, then pick a subfolder of the Route Folder (or its root) via a fuzzy-search modal.
- **Fallback template:** If the configured template file is missing, a hardcoded default body is used instead.
- **Filename fallback:** If the title is empty or invalid, the DOI (with `/` replaced by `-`) becomes the filename.
- **Folder auto-creation:** The Route Folder itself is created automatically if it doesn't exist (subfolders are not).
- **Auto-open:** The newly created note is opened in the current workspace leaf.
- **Notifications:** Users see notices for "Fetching paper metadata...", success, and error messages.

## Build & Development

```bash
npm run dev       # Watch mode with inline sourcemaps
npm run build     # Production build
```

Built with **esbuild** targeting `es2020` (CommonJS format), bundling only the plugin code — the Obsidian API and CodeMirror packages are treated as external dependencies.
