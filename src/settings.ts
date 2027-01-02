import { App, PluginSettingTab, Setting } from "obsidian";
import type { FuzzyTolerance } from "./fuzzy";
import type { ThumbnailSource } from "./search";
import type GlobalSearchPlugin from "./main";

export interface GlobalSearchSettings {
  maxResults: number;
  maxSuggestions: number;
  excludedFolders: string[];
  showTagChipsForText: boolean;
  showRibbonIcon: boolean;
  searchFrontmatter: boolean;
  fuzzyTolerance: FuzzyTolerance;
  showThumbnails: boolean;
  thumbnailSource: ThumbnailSource;
  thumbnailProperties: string[];
  allowExternalThumbnails: boolean;
  maxHistoryItems: number;
  searchHistory: string[];
}

export const DEFAULT_SETTINGS: GlobalSearchSettings = {
  maxResults: 50,
  maxSuggestions: 12,
  excludedFolders: [".trash"],
  showTagChipsForText: true,
  showRibbonIcon: true,
  searchFrontmatter: true,
  fuzzyTolerance: "strict",
  showThumbnails: true,
  thumbnailSource: "both",
  thumbnailProperties: ["image", "thumbnail", "feature", "cover", "banner"],
  allowExternalThumbnails: true,
  maxHistoryItems: 20,
  searchHistory: [],
};

export class GlobalSearchSettingTab extends PluginSettingTab {
  plugin: GlobalSearchPlugin;

  constructor(app: App, plugin: GlobalSearchPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Maximum search results")
      .setDesc("Maximum number of notes shown in the results list.")
      .addText((text) =>
        text
          .setPlaceholder("50")
          .setValue(String(this.plugin.settings.maxResults))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            if (!Number.isNaN(parsed) && parsed >= 5 && parsed <= 500) {
              this.plugin.settings.maxResults = parsed;
              await this.plugin.saveSettings();
            }
          })
      );

    new Setting(containerEl)
      .setName("Maximum autocomplete suggestions")
      .setDesc("Maximum number of #tag or @property items shown in the dropdown.")
      .addText((text) =>
        text
          .setPlaceholder("12")
          .setValue(String(this.plugin.settings.maxSuggestions))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            if (!Number.isNaN(parsed) && parsed >= 3 && parsed <= 50) {
              this.plugin.settings.maxSuggestions = parsed;
              await this.plugin.saveSettings();
            }
          })
      );

    new Setting(containerEl)
      .setName("Show matching tag chips for plain text")
      .setDesc(
        "When typing regular words without #, show clickable matching #tag chips above the results."
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showTagChipsForText)
          .onChange(async (value) => {
            this.plugin.settings.showTagChipsForText = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Search frontmatter values in full-text")
      .setDesc("Include frontmatter property values when matching regular search words.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.searchFrontmatter)
          .onChange(async (value) => {
            this.plugin.settings.searchFrontmatter = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Fuzzy typo tolerance")
      .setDesc(
        "Fallback matching when an unquoted word has no exact hit. Strict skips 4-letter words (prevents nike matching bike)."
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("off", "Off (exact only)")
          .addOption("strict", "Strict (5+ chars: 1 edit, 9+: 2)")
          .addOption("balanced", "Balanced (5–6 chars: 1 edit, 7+: 2)")
          .addOption("loose", "Loose (4–6 chars: 1 edit, 7+: 2)")
          .setValue(this.plugin.settings.fuzzyTolerance)
          .onChange(async (value) => {
            this.plugin.settings.fuzzyTolerance = value as FuzzyTolerance;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show image thumbnails")
      .setDesc("Display a small square preview image next to matching notes.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showThumbnails)
          .onChange(async (value) => {
            this.plugin.settings.showThumbnails = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Thumbnail source")
      .setDesc("Choose whether thumbnails come from frontmatter properties, the note body, or both.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("both", "Frontmatter, then first body image")
          .addOption("frontmatter", "Frontmatter only")
          .addOption("body", "First body image only")
          .setValue(this.plugin.settings.thumbnailSource)
          .onChange(async (value) => {
            this.plugin.settings.thumbnailSource = value as ThumbnailSource;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Frontmatter image properties")
      .setDesc("Comma-separated property names checked in order for thumbnail images.")
      .addText((text) =>
        text
          .setPlaceholder("image, thumbnail, feature, cover, banner")
          .setValue(this.plugin.settings.thumbnailProperties.join(", "))
          .onChange(async (value) => {
            this.plugin.settings.thumbnailProperties = value
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s.length > 0);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Allow external image URLs")
      .setDesc("Load remote http(s) thumbnail URLs. Turn off to display only local vault images.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.allowExternalThumbnails)
          .onChange(async (value) => {
            this.plugin.settings.allowExternalThumbnails = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show ribbon icon")
      .setDesc("Add a magnifying glass button to the left ribbon.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showRibbonIcon)
          .onChange(async (value) => {
            this.plugin.settings.showRibbonIcon = value;
            await this.plugin.saveSettings();
            this.plugin.updateRibbonIcon();
          })
      );

    new Setting(containerEl)
      .setName("Excluded folders")
      .setDesc("One folder path prefix per line to exclude from search results.")
      .addTextArea((text) =>
        text
          .setPlaceholder(".trash\nTemplates")
          .setValue(this.plugin.settings.excludedFolders.join("\n"))
          .onChange(async (value) => {
            this.plugin.settings.excludedFolders = value
              .split(/\r?\n|,/)
              .map((line) => line.trim().replace(/^\/+|\/+$/g, ""))
              .filter((line) => line.length > 0);
            await this.plugin.saveSettings();
            this.plugin.indexStore.markExcludedDirty();
          })
      );

    new Setting(containerEl)
      .setName("Maximum search history items")
      .setDesc(
        "Number of recent queries saved when opening a note (set to 0 to disable). Browse anytime with Alt+Up/Down."
      )
      .addText((text) =>
        text
          .setPlaceholder("20")
          .setValue(String(this.plugin.settings.maxHistoryItems))
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 50) {
              this.plugin.settings.maxHistoryItems = parsed;
              this.plugin.settings.searchHistory =
                parsed === 0
                  ? []
                  : this.plugin.settings.searchHistory.slice(0, parsed);
              await this.plugin.saveSettings();
            }
          })
      );

    new Setting(containerEl)
      .setName("Clear search history")
      .setDesc(
        `Currently storing ${this.plugin.settings.searchHistory.length} recent ${
          this.plugin.settings.searchHistory.length === 1 ? "query" : "queries"
        }.`
      )
      .addButton((button) =>
        button
          .setButtonText("Clear")
          .setDisabled(this.plugin.settings.searchHistory.length === 0)
          .onClick(async () => {
            this.plugin.settings.searchHistory = [];
            await this.plugin.saveSettings();
            this.display();
          })
      );

    new Setting(containerEl)
      .setName("Rebuild search index")
      .setDesc("Force a full re-index of all Markdown notes in the vault.")
      .addButton((button) =>
        button.setButtonText("Rebuild").onClick(async () => {
          button.setDisabled(true);
          button.setButtonText("Indexing...");
          await this.plugin.indexStore.rebuildIndex();
          button.setButtonText("Done");
          window.setTimeout(() => {
            button.setButtonText("Rebuild");
            button.setDisabled(false);
          }, 1200);
        })
      );
  }
}
