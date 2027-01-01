import { Plugin } from "obsidian";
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
    const loaded = (await this.loadData()) as Partial<GlobalSearchSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
