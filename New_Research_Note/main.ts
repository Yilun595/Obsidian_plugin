import { App, Modal, Notice, Plugin, PluginSettingTab, Setting, TFile, TFolder, normalizePath } from "obsidian";

interface PaperNoteSettings {
  elsevierApiKey: string;
  targetFolder: string;
  templatePath: string;
}

const DEFAULT_SETTINGS: PaperNoteSettings = {
  elsevierApiKey: "033323260655b57ce95db42c37bc2423",
  targetFolder: "Paper Note",
  templatePath: "template/Paper Note-template",
};

interface PaperMetadata {
  title: string;
  journal: string;
  year: string;
  type: string;
}

export default class NewResearchNotePlugin extends Plugin {
  settings: PaperNoteSettings;

  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: "new-paper-note-doi",
      name: "NewPaperNoteDOI",
      callback: () => {
        new DOIInputModal(this.app, this).open();
      },
    });

    this.addSettingTab(new NewResearchNoteSettingTab(this.app, this));
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  async fetchPaperMetadata(doi: string): Promise<PaperMetadata> {
    const url = `https://api.elsevier.com/content/article/doi/${doi}`;
    const response = await fetch(url, {
      headers: {
        "X-ELS-APIKey": this.settings.elsevierApiKey,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`Elsevier API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const coredata = data["full-text-retrieval-response"]?.coredata;

    if (!coredata) {
      throw new Error("Could not parse article metadata from API response");
    }

    const title = coredata["dc:title"] || "Untitled";
    const journal = coredata["prism:publicationName"] || "";
    const coverDate = coredata["prism:coverDate"] || "";
    const year = coverDate ? coverDate.substring(0, 4) : "";

    let type = "Article";
    const dcType = coredata["dc:type"] || "";
    if (typeof dcType === "string" && dcType.toLowerCase().includes("review")) {
      type = "Review";
    }

    return { title, journal, year, type };
  }

  sanitizeFilename(name: string): string {
    return name.replace(/[\\/:*?"<>|]/g, "-").trim();
  }

  async createPaperNote(doi: string) {
    const rawDoi = doi.replace(/^https?:\/\/doi\.org\//, "").trim();

    if (!rawDoi) {
      new Notice("DOI cannot be empty");
      return;
    }

    try {
      new Notice("Fetching paper metadata...");
      const metadata = await this.fetchPaperMetadata(rawDoi);

      const sanitizedTitle = this.sanitizeFilename(metadata.title);
      const today = new Date().toISOString().split("T")[0];

      // Load template from vault
      let templateContent = "";
      try {
        const templateFile = this.app.vault.getAbstractFileByPath(
          normalizePath(this.settings.templatePath + ".md"),
        );
        if (templateFile instanceof TFile) {
          templateContent = await this.app.vault.read(templateFile);
          templateContent = templateContent.replace(/\{\{title\}\}/g, sanitizedTitle);
        }
      } catch {
        // Template not found — use a sensible default
        templateContent = `# ${sanitizedTitle}

> [!abstract] Key Note
> Key critics.

---

## Research Question
### Context


### Objective


---

## Method Summary



---

## Result Summary



---

## Related Papers

-

---

## To-Do / Follow-up

- [ ] `;
      }

      const frontmatter = `---
title: "${sanitizedTitle}"
year: ${metadata.year}
journal: ${metadata.journal}
doi: ${rawDoi}
tags:
  - paper
  - status/unread
date: ${today}
city:
climate zone:
country:
type: ${metadata.type}
---

`;

      // Strip any existing frontmatter from the template
      const bodyContent = templateContent.replace(/^---[\s\S]*?---\n*/, "");
      const fileContent = frontmatter + bodyContent;

      // Ensure target folder exists
      const folderPath = normalizePath(this.settings.targetFolder);
      const folder = this.app.vault.getAbstractFileByPath(folderPath);
      if (!(folder instanceof TFolder)) {
        await this.app.vault.createFolder(folderPath);
      }

      // Create file
      const filename = `${sanitizedTitle || rawDoi.replace(/\//g, "-")}.md`;
      const filePath = normalizePath(`${folderPath}/${filename}`);

      const file = await this.app.vault.create(filePath, fileContent);

      // Open the new file
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(file);

      new Notice(`Paper note created: ${filename}`);
    } catch (error) {
      console.error("Error creating paper note:", error);
      new Notice(`Error: ${error.message}`);
    }
  }
}

class DOIInputModal extends Modal {
  plugin: NewResearchNotePlugin;
  inputEl: HTMLInputElement;

  constructor(app: App, plugin: NewResearchNotePlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    const { contentEl } = this;

    contentEl.addClass("doi-input-modal");
    contentEl.createEl("h2", { text: "Enter DOI" });

    this.inputEl = contentEl.createEl("input", {
      type: "text",
      placeholder: "e.g., 10.1016/j.jbiomech.2023.111000",
    });
    this.inputEl.style.width = "100%";
    this.inputEl.style.marginBottom = "1em";

    const submitBtn = contentEl.createEl("button", { text: "Create Note" });
    submitBtn.onclick = () => {
      const doi = this.inputEl.value;
      if (doi.trim()) {
        this.close();
        this.plugin.createPaperNote(doi);
      } else {
        new Notice("Please enter a DOI");
      }
    };

    this.inputEl.addEventListener("keypress", (e) => {
      if (e.key === "Enter") {
        submitBtn.click();
      }
    });

    this.inputEl.focus();
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

class NewResearchNoteSettingTab extends PluginSettingTab {
  plugin: NewResearchNotePlugin;

  constructor(app: App, plugin: NewResearchNotePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "New Research Note Settings" });

    new Setting(containerEl)
      .setName("Elsevier API Key")
      .setDesc("Your Elsevier API key for fetching paper metadata")
      .addText((text) =>
        text
          .setPlaceholder("API Key")
          .setValue(this.plugin.settings.elsevierApiKey)
          .onChange(async (value) => {
            this.plugin.settings.elsevierApiKey = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Target Folder")
      .setDesc("Folder where paper notes will be created")
      .addText((text) =>
        text
          .setPlaceholder("Paper Note")
          .setValue(this.plugin.settings.targetFolder)
          .onChange(async (value) => {
            this.plugin.settings.targetFolder = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Template Path")
      .setDesc("Path to the template file in your vault (relative to vault root, without .md extension)")
      .addText((text) =>
        text
          .setPlaceholder("template/Paper Note-template")
          .setValue(this.plugin.settings.templatePath)
          .onChange(async (value) => {
            this.plugin.settings.templatePath = value;
            await this.plugin.saveSettings();
          }),
      );
  }
}
