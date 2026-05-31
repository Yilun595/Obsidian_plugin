# System Prompt: Obsidian Plugin Developer

Act as an expert TypeScript developer specializing in Obsidian plugins. Your task is to write the complete `main.ts` code for a new Obsidian plugin called "New_Research_Note". 

Please provide the fully functioning code, including the Plugin class, Settings Tab, and any necessary Modals.

## 1. Plugin Overview
* **Plugin Name:** New_Research_Note
* **Purpose:** Allows the user to trigger a command, input a DOI, fetch metadata from the Elsevier API, and automatically generate a new markdown note populated with frontmatter properties.

## 2. Plugin Settings
The plugin must have a settings tab with the following configurable options:
* **Elsevier API Key:** 033323260655b57ce95db42c37bc2423
* **Target Folder:** A folder in my vault. This should be set in plugin setting. default as "Paper Note" folder in Vault.
* **Template:** template path: template/Paper Note-template. refer to a copy of this file at "C:\Git\Obsidian_plugin\New_Research_Note\Paper Note-template.md" 

## 3. User Interface & Commands
* **Command Palette:** Register a command titled "NewPaperNoteDOI".
* **Input Modal:** When the command is triggered, open an Obsidian `Modal` prompting the user to input a DOI. The modal should have a text input field and a "Create Note" submit button.

## 4. Logic & API Integration
When the user submits a DOI from the modal, execute the following sequence:

1. **Validation:** Strip any leading "https://doi.org/" from the input so only the raw DOI remains (e.g., `10.1016/j.jbiomech.2023.111000`).
2. **API Call:** Make a GET request to the Elsevier API to fetch the metadata. 
   * Endpoint format: `https://api.elsevier.com/content/article/doi/{doi}`
   * Headers: Include the user's API key (e.g., `"X-ELS-APIKey": settings.elsevierApiKey`, and `"Accept": "application/json"`).
3. **Data Parsing:** Extract the following fields from the JSON response:
   * Title
   * Journal Name
   * Year of Publication

## 5. File Creation & Fallback Logic
Use the Obsidian `Vault.create()` API to create the `.md` file in the configured target folder. The filename should be safe (strip invalid characters from the title) or default to the DOI (with slashes replaced by hyphens).

**Success State:**
If the API call is successful, generate a markdown file with this exact YAML frontmatter structure:
```yaml
---
title: "{{title}}" # The article title, replace ":" and other unallowed characters by -
year: # The year of publication
journal: # The Journal Name
doi: #the input DOI
tags: # leave it as it is
  - paper
  - status/unread
date: # The current date in format yyyy-mm-dd
city: # leave it blank
climate zone: # leave it blank
country: # leave it blank
type: # Article or Review
---