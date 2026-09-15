import {
  App,
  FuzzySuggestModal,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  TFolder,
  normalizePath,
} from "obsidian";

interface DOIResearchNoteSettings {
  email: string;
  routeFolder: string;
  templatePath: string;
}

const DEFAULT_SETTINGS: DOIResearchNoteSettings = {
  email: "YOUR_EMAIL@EXAMPLE.COM",
  routeFolder: "Paper Note",
  templatePath: "template/Paper Note-template",
};

interface PaperMetadata {
  title: string;
  journal: string;
  year: string;
}

export default class DOIResearchNotePlugin extends Plugin {
  settings: DOIResearchNoteSettings;

  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: "new-paper-note-doi",
      name: "NewPaperNoteDOI",
      callback: () => {
        new DOIInputModal(this.app, this).open();
      },
    });

    this.addSettingTab(new DOIResearchNoteSettingTab(this.app, this));
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  async fetchPaperMetadata(doi: string): Promise<PaperMetadata> {
    const url = `https://api.crossref.org/works/${doi}`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": `DOI_Research_Note_Plugin/1.0 (mailto:${this.settings.email})`,
      },
    });

    if (!response.ok) {
      throw new Error(`Crossref API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const message = data["message"];

    if (!message) {
      throw new Error("Could not parse article metadata from Crossref API response");
    }

    const title = message["title"]?.[0] || "Untitled";
    const journal = message["container-title"]?.[0] || "";

    // Extract year from published date-parts, falling back to issued date-parts
    let year = "";
    const publishedParts = message["published"]?.["date-parts"];
    const issuedParts = message["issued"]?.["date-parts"];
    const dateParts = publishedParts || issuedParts;
    if (dateParts?.[0]?.[0]) {
      year = String(dateParts[0][0]);
    }

    return { title, journal, year };
  }

  sanitizeFilename(name: string): string {
    return name.replace(/[\\/:*?"<>|]/g, "-").trim();
  }

  async openSubfolderPicker(doi: string) {
    const routePath = normalizePath(this.settings.routeFolder);
    let routeFolder = this.app.vault.getAbstractFileByPath(routePath);
    if (!(routeFolder instanceof TFolder)) {
      routeFolder = await this.app.vault.createFolder(routePath);
    }

    new SubfolderSuggestModal(this.app, routeFolder as TFolder, (folderPath) => {
      this.createPaperNote(doi, folderPath);
    }).open();
  }

  async createPaperNote(doi: string, folderPath: string) {
    const rawDoi = doi.replace(/^https?:\/\/doi\.org\//, "").trim();

    if (!rawDoi) {
      new Notice("DOI cannot be empty");
      return;
    }

    try {
      new Notice("Fetching paper metadata from Crossref...");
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
type:
---

`;

      // Strip any existing frontmatter from the template
      const bodyContent = templateContent.replace(/^---[\s\S]*?---\n*/, "");
      const fileContent = frontmatter + bodyContent;

      // Ensure target folder exists
      const normalizedFolderPath = normalizePath(folderPath);
      const folder = this.app.vault.getAbstractFileByPath(normalizedFolderPath);
      if (!(folder instanceof TFolder)) {
        await this.app.vault.createFolder(normalizedFolderPath);
      }

      // Create file
      const filename = `${sanitizedTitle || rawDoi.replace(/\//g, "-")}.md`;
      const filePath = normalizePath(`${normalizedFolderPath}/${filename}`);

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
  plugin: DOIResearchNotePlugin;
  inputEl: HTMLInputElement;

  constructor(app: App, plugin: DOIResearchNotePlugin) {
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
        this.plugin.openSubfolderPicker(doi);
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

class SubfolderSuggestModal extends FuzzySuggestModal<TFolder | null> {
  routeFolder: TFolder;
  onChoose: (folderPath: string) => void;

  constructor(app: App, routeFolder: TFolder, onChoose: (folderPath: string) => void) {
    super(app);
    this.routeFolder = routeFolder;
    this.onChoose = onChoose;
    this.setPlaceholder(`Select a subfolder of "${routeFolder.path}"`);
  }

  getItems(): (TFolder | null)[] {
    const subfolders = this.routeFolder.children.filter(
      (child): child is TFolder => child instanceof TFolder,
    );
    return [null, ...subfolders];
  }

  getItemText(item: TFolder | null): string {
    return item === null ? `(root of ${this.routeFolder.path})` : item.name;
  }

  onChooseItem(item: TFolder | null): void {
    this.onChoose(item === null ? this.routeFolder.path : item.path);
  }
}

class DOIResearchNoteSettingTab extends PluginSettingTab {
  plugin: DOIResearchNotePlugin;

  constructor(app: App, plugin: DOIResearchNotePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "DOI Research Note Settings" });

    new Setting(containerEl)
      .setName("Email (Crossref Polite Pool)")
      .setDesc("Your email address included in the User-Agent header for Crossref API access")
      .addText((text) =>
        text
          .setPlaceholder("YOUR_EMAIL@EXAMPLE.COM")
          .setValue(this.plugin.settings.email)
          .onChange(async (value) => {
            this.plugin.settings.email = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Route Folder")
      .setDesc(
        "Base folder for paper notes. When creating a note, you'll pick a subfolder inside this folder to save into.",
      )
      .addText((text) =>
        text
          .setPlaceholder("Paper Note")
          .setValue(this.plugin.settings.routeFolder)
          .onChange(async (value) => {
            this.plugin.settings.routeFolder = value;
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
