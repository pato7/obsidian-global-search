import { App, CachedMetadata, TAbstractFile, TFile, getAllTags } from "obsidian";
import {
  IndexedDocument,
  PropertyKeyStat,
  TagStat,
  buildPropertyStats,
  buildTagStats,
  createIndexedDocument,
  splitFrontmatter,
} from "./search";

export interface IndexProgress {
  done: number;
  total: number;
  indexing: boolean;
}

type ProgressListener = (progress: IndexProgress) => void;

function stringifyPropertyValue(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      out.push(...stringifyPropertyValue(item));
    }
    return out;
  }
  if (typeof value === "object") {
    try {
      return [JSON.stringify(value)];
    } catch {
      return [];
    }
  }
  return [];
}

function extractTitle(file: TFile, cache: CachedMetadata | null): string {
  const fmTitle = cache?.frontmatter?.title;
  if (typeof fmTitle === "string" && fmTitle.trim().length > 0) {
    return fmTitle.trim();
  }
  return file.basename;
}

function extractAliases(cache: CachedMetadata | null): string[] {
  const fm = cache?.frontmatter;
  if (!fm) return [];
  return [
    ...stringifyPropertyValue(fm.aliases),
    ...stringifyPropertyValue(fm.alias),
  ];
}

function extractProperties(cache: CachedMetadata | null): Array<{ key: string; values: string[] }> {
  const fm = cache?.frontmatter;
  if (!fm) return [];
  const props: Array<{ key: string; values: string[] }> = [];
  for (const [key, rawValue] of Object.entries(fm)) {
    if (key === "position") continue;
    const values = stringifyPropertyValue(rawValue);
    if (values.length > 0) {
      props.push({ key, values });
    }
  }
  return props;
}

function extractTags(cache: CachedMetadata | null): string[] {
  if (!cache) return [];
  const all = getAllTags(cache);
  return all ?? [];
}

export class VaultIndexStore {
  private app: App;
  private getExcludedFolders: () => string[];

  private docsByPath = new Map<string, IndexedDocument>();
  private cachedDocs: IndexedDocument[] | null = null;
  private cachedTagStats: TagStat[] | null = null;
  private cachedPropStats: PropertyKeyStat[] | null = null;
  private cachedKnownPropKeys: Set<string> | null = null;

  private initialized = false;
  private indexingPromise: Promise<void> | null = null;
  private progress: IndexProgress = { done: 0, total: 0, indexing: false };
  private progressListeners = new Set<ProgressListener>();
  private updateVersion = 0;

  constructor(app: App, getExcludedFolders: () => string[]) {
    this.app = app;
    this.getExcludedFolders = getExcludedFolders;
  }

  onProgress(listener: ProgressListener): () => void {
    this.progressListeners.add(listener);
    listener(this.progress);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  getProgress(): IndexProgress {
    return this.progress;
  }

  getVersion(): number {
    return this.updateVersion;
  }

  private emitProgress(progress: IndexProgress): void {
    this.progress = progress;
    for (const listener of this.progressListeners) {
      listener(progress);
    }
  }

  private invalidateAggregates(): void {
    this.cachedDocs = null;
    this.cachedTagStats = null;
    this.cachedPropStats = null;
    this.cachedKnownPropKeys = null;
    this.updateVersion++;
  }

  private isExcluded(path: string): boolean {
    const excluded = this.getExcludedFolders();
    for (const prefix of excluded) {
      if (!prefix) continue;
      if (path === prefix || path.startsWith(`${prefix}/`)) {
        return true;
      }
    }
    return false;
  }

  async ensureIndexed(): Promise<void> {
    if (this.initialized) return;
    if (this.indexingPromise) {
      return this.indexingPromise;
    }
    return this.rebuildIndex();
  }

  async rebuildIndex(): Promise<void> {
    if (this.indexingPromise) {
      return this.indexingPromise;
    }

    this.indexingPromise = (async () => {
      const files = this.app.vault
        .getMarkdownFiles()
        .filter((f) => !this.isExcluded(f.path));

      const nextMap = new Map<string, IndexedDocument>();
      const total = files.length;
      this.emitProgress({ done: 0, total, indexing: true });

      const batchSize = 25;
      for (let i = 0; i < total; i += batchSize) {
        const batch = files.slice(i, i + batchSize);
        const entries = await Promise.all(
          batch.map(async (file) => {
            try {
              const doc = await this.indexFile(file);
              return doc;
            } catch {
              return null;
            }
          })
        );
        for (const doc of entries) {
          if (doc) nextMap.set(doc.path, doc);
        }
        this.emitProgress({ done: Math.min(i + batchSize, total), total, indexing: true });
        // Yield to keep Obsidian UI responsive while indexing large vaults.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      this.docsByPath = nextMap;
      this.initialized = true;
      this.invalidateAggregates();
      this.emitProgress({ done: total, total, indexing: false });
    })();

    try {
      await this.indexingPromise;
    } finally {
      this.indexingPromise = null;
    }
  }

  private async indexFile(file: TFile): Promise<IndexedDocument> {
    const rawContent = await this.app.vault.cachedRead(file);
    const cache = this.app.metadataCache.getFileCache(file);
    const { body, bodyLineOffset } = splitFrontmatter(rawContent);
    const folder = file.parent?.path === "/" ? "" : (file.parent?.path ?? "");

    const headings1: string[] = [];
    const headings2: string[] = [];
    const headings3: string[] = [];
    for (const h of cache?.headings ?? []) {
      if (h.level === 1) headings1.push(h.heading);
      else if (h.level === 2) headings2.push(h.heading);
      else if (h.level === 3) headings3.push(h.heading);
    }

    return createIndexedDocument({
      path: file.path,
      basename: file.basename,
      folder,
      title: extractTitle(file, cache),
      aliases: extractAliases(cache),
      tags: extractTags(cache),
      properties: extractProperties(cache),
      body,
      bodyLineOffset,
      headings1,
      headings2,
      headings3,
      mtime: file.stat.mtime,
    });
  }

  async updateFile(file: TAbstractFile): Promise<void> {
    if (!this.initialized) return;
    if (!(file instanceof TFile) || file.extension !== "md") return;
    if (this.isExcluded(file.path)) {
      if (this.docsByPath.delete(file.path)) {
        this.invalidateAggregates();
      }
      return;
    }
    try {
      const doc = await this.indexFile(file);
      this.docsByPath.set(file.path, doc);
      this.invalidateAggregates();
    } catch {
      // File may have been deleted concurrently.
    }
  }

  removePath(path: string): void {
    if (this.docsByPath.delete(path)) {
      this.invalidateAggregates();
    }
  }

  async handleRename(file: TAbstractFile, oldPath: string): Promise<void> {
    this.docsByPath.delete(oldPath);
    if (this.initialized && file instanceof TFile && file.extension === "md") {
      if (!this.isExcluded(file.path)) {
        try {
          const doc = await this.indexFile(file);
          this.docsByPath.set(file.path, doc);
        } catch {
          // Ignore transient read error; next modify/changed will refresh it.
        }
      }
    }
    this.invalidateAggregates();
  }

  markExcludedDirty(): void {
    if (!this.initialized) return;
    void this.rebuildIndex();
  }

  getDocuments(): IndexedDocument[] {
    if (!this.cachedDocs) {
      this.cachedDocs = Array.from(this.docsByPath.values());
    }
    return this.cachedDocs;
  }

  getTagStats(): TagStat[] {
    if (!this.cachedTagStats) {
      this.cachedTagStats = buildTagStats(this.getDocuments());
    }
    return this.cachedTagStats;
  }

  getPropertyStats(): PropertyKeyStat[] {
    if (!this.cachedPropStats) {
      this.cachedPropStats = buildPropertyStats(this.getDocuments());
    }
    return this.cachedPropStats;
  }

  getKnownPropertyKeys(): Set<string> {
    if (!this.cachedKnownPropKeys) {
      this.cachedKnownPropKeys = new Set(this.getPropertyStats().map((p) => p.normKey));
    }
    return this.cachedKnownPropKeys;
  }
}
