import { MarkdownView, Notice, Plugin } from "obsidian";
import { InFileSearchModal } from "./in-file-modal";
import { VaultIndexStore } from "./index-store";
import { GlobalSearchModal } from "./modal";
import {
  DEFAULT_SETTINGS,
  GlobalSearchSettingTab,
  GlobalSearchSettings,
} from "./settings";

export default class GlobalSearchPlugin extends Plugin {
  settings: GlobalSearchSettings = DEFAULT_SETTINGS;
  indexStore!: VaultIndexStore;
  lastQuery = "";

  private ribbonIconEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.indexStore = new VaultIndexStore(this.app, () => this.settings.excludedFolders);

    this.addCommand({
      id: "open-global-search",
      name: "Open global search",
      callback: () => this.openSearchModal(),
    });

    this.addCommand({
      id: "search-in-current-file",
      name: "Search in current file",
      callback: () => {
        void this.openInFileSearchModal();
      },
    });

    this.updateRibbonIcon();
    this.addSettingTab(new GlobalSearchSettingTab(this.app, this));

    // Incremental vault index updates
    this.registerEvent(
      this.app.vault.on("create", (file) => {
        void this.indexStore.updateFile(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        void this.indexStore.updateFile(file);
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        this.indexStore.removePath(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        void this.indexStore.handleRename(file, oldPath);
      })
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        void this.indexStore.updateFile(file);
      })
    );

    // Warm up the index once layout is ready so opening the modal is instant.
    this.app.workspace.onLayoutReady(() => {
      void this.indexStore.ensureIndexed();
    });
  }

  openSearchModal(): void {
    new GlobalSearchModal(this.app, this).open();
  }

  async openInFileSearchModal(): Promise<void> {
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = activeView?.file ?? this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") {
      new Notice("Open a Markdown note to search inside it.");
      return;
    }
    const content = activeView?.editor
      ? activeView.editor.getValue()
      : await this.app.vault.cachedRead(file);
    new InFileSearchModal(this.app, this, file, content).open();
  }

  updateRibbonIcon(): void {
    if (this.settings.showRibbonIcon) {
      if (!this.ribbonIconEl) {
        this.ribbonIconEl = this.addRibbonIcon("search", "Open global search", () => {
          this.openSearchModal();
        });
      }
    } else if (this.ribbonIconEl) {
      this.ribbonIconEl.remove();
      this.ribbonIconEl = null;
    }
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as (Partial<GlobalSearchSettings> & { fuzzySearch?: boolean }) | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});
    // Migrate older boolean setting if present.
    if (loaded && loaded.fuzzyTolerance === undefined && loaded.fuzzySearch === false) {
      this.settings.fuzzyTolerance = "off";
    }
    if (!Array.isArray(this.settings.searchHistory)) {
      this.settings.searchHistory = [];
    } else {
      this.settings.searchHistory = this.settings.searchHistory
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, Math.max(0, this.settings.maxHistoryItems));
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
