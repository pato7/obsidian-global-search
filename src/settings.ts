import { App, PluginSettingTab, Setting } from "obsidian";
import type { FuzzyTolerance } from "./fuzzy";
import type GlobalSearchPlugin from "./main";

export interface GlobalSearchSettings {
  maxResults: number;
  maxSuggestions: number;
  excludedFolders: string[];
  showTagChipsForText: boolean;
  showRibbonIcon: boolean;
  searchFrontmatter: boolean;
  fuzzyTolerance: FuzzyTolerance;
}

export const DEFAULT_SETTINGS: GlobalSearchSettings = {
  maxResults: 50,
  maxSuggestions: 12,
  excludedFolders: [".trash"],
  showTagChipsForText: true,
  showRibbonIcon: true,
  searchFrontmatter: true,
  fuzzyTolerance: "strict",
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
