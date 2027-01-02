import { App, MarkdownView, Modal, TFile, setIcon } from "obsidian";
import { addHistoryEntry, removeHistoryEntry, stepHistory } from "./history";
import { TextRange, findHighlightRanges } from "./normalize";
import {
  ActiveTokenInfo,
  applyTokenReplacement,
  formatPropertyValueToken,
  getActiveToken,
} from "./query";
import {
  SearchResult,
  findFirstMatchLine,
  resolveThumbnailRef,
  searchDocuments,
  suggestPropertyKeys,
  suggestPropertyValues,
  suggestTags,
} from "./search";
import type GlobalSearchPlugin from "./main";

interface AutocompleteItem {
  kind: "tag" | "property-key" | "property-value";
  label: string;
  secondary?: string;
  count: number;
  replacement: string;
  appendSpace: boolean;
  reopenAfterInsert?: boolean;
}

export function appendHighlightedText(
  container: HTMLElement,
  text: string,
  ranges: TextRange[]
): void {
  if (!text) return;
  if (ranges.length === 0) {
    container.appendText(text);
    return;
  }

  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      container.appendText(text.slice(cursor, range.start));
    }
    const mark = container.createEl("mark", { cls: "ogs-highlight" });
    mark.setText(text.slice(range.start, range.end));
    cursor = range.end;
  }
  if (cursor < text.length) {
    container.appendText(text.slice(cursor));
  }
}

export class GlobalSearchModal extends Modal {
  private plugin: GlobalSearchPlugin;

  private inputEl!: HTMLInputElement;
  private clearBtnEl!: HTMLButtonElement;
  private statusEl!: HTMLElement;
  private autocompleteEl!: HTMLElement;
  private historyChipsEl!: HTMLElement;
  private tagChipsEl!: HTMLElement;
  private resultsEl!: HTMLElement;

  private activeToken: ActiveTokenInfo | null = null;
  private autocompleteItems: AutocompleteItem[] = [];
  private autocompleteIndex = 0;
  private autocompleteDismissedForQuery: string | null = null;

  private historyIndex = -1;
  private historyDraft = "";

  private results: SearchResult[] = [];
  private resultIndex = 0;
  private lastPointerX = -1;
  private lastPointerY = -1;
  private searchDebounceTimer: number | null = null;
  private unsubscribeProgress: (() => void) | null = null;

  constructor(app: App, plugin: GlobalSearchPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    const { modalEl, contentEl } = this;
    modalEl.addClass("ogs-modal");
    contentEl.empty();
    contentEl.addClass("ogs-container");

    // Anchor wraps input row and floating autocomplete dropdown so opening suggestions never shifts layout.
    const inputAnchor = contentEl.createDiv({ cls: "ogs-input-anchor" });

    // Search header
    const inputRow = inputAnchor.createDiv({ cls: "ogs-input-row" });
    const iconEl = inputRow.createDiv({ cls: "ogs-search-icon" });
    setIcon(iconEl, "search");

    this.inputEl = inputRow.createEl("input", {
      type: "text",
      cls: "ogs-input",
      attr: {
        placeholder: "Search notes… (# tag, @ property, - exclude)",
        spellcheck: "false",
        autocomplete: "off",
      },
    });

    this.clearBtnEl = inputRow.createEl("button", {
      cls: "ogs-clear-btn clickable-icon ogs-hidden",
      attr: { type: "button", "aria-label": "Clear search" },
    });
    setIcon(this.clearBtnEl, "x");
    this.clearBtnEl.addEventListener("click", () => {
      this.inputEl.value = "";
      this.plugin.lastQuery = "";
      this.historyIndex = -1;
      this.historyDraft = "";
      this.autocompleteDismissedForQuery = null;
      this.inputEl.focus();
      this.refreshAll();
    });

    // Autocomplete dropdown overlaid directly beneath input row
    this.autocompleteEl = inputAnchor.createDiv({ cls: "ogs-autocomplete ogs-hidden" });

    // Recent search history chips (shown when query is empty)
    this.historyChipsEl = contentEl.createDiv({ cls: "ogs-history-chips ogs-hidden" });

    // Optional matching tag quick-filter chips for plain text queries
    this.tagChipsEl = contentEl.createDiv({ cls: "ogs-tag-chips ogs-hidden" });

    // Status line (count / indexing progress / syntax hints)
    this.statusEl = contentEl.createDiv({ cls: "ogs-status" });

    // Results list
    this.resultsEl = contentEl.createDiv({ cls: "ogs-results" });

    // Keyboard shortcut footer (hidden on mobile)
    const footerEl = contentEl.createDiv({ cls: "ogs-footer" });
    const hints: Array<[string, string]> = [
      ["↑↓", "Navigate"],
      ["Alt+↑↓", "History"],
      ["↵", "Open"],
      ["Ctrl+↵", "New tab"],
      ["-term", "Exclude"],
      ["Esc", "Close"],
    ];
    for (const [key, label] of hints) {
      const hint = footerEl.createSpan({ cls: "ogs-hint" });
      hint.createEl("kbd", { text: key });
      hint.appendText(label);
    }

    // Restore last query for faster iterative searching
    if (this.plugin.lastQuery) {
      this.inputEl.value = this.plugin.lastQuery;
      this.inputEl.select();
    }

    // Event bindings
    this.inputEl.addEventListener("input", () => {
      this.plugin.lastQuery = this.inputEl.value;
      this.historyIndex = -1;
      this.historyDraft = "";
      this.autocompleteDismissedForQuery = null;
      this.updateClearButton();
      this.updateAutocomplete();
      this.scheduleSearch();
    });

    this.inputEl.addEventListener("keydown", (evt) => this.handleKeydown(evt));
    this.inputEl.addEventListener("click", () => this.updateAutocomplete());
    this.inputEl.addEventListener("keyup", (evt) => {
      if (evt.key === "ArrowLeft" || evt.key === "ArrowRight" || evt.key === "Home" || evt.key === "End") {
        this.updateAutocomplete();
      }
    });

    this.unsubscribeProgress = this.plugin.indexStore.onProgress((progress) => {
      if (progress.indexing) {
        this.statusEl.setText(`Indexing vault… ${progress.done} / ${progress.total}`);
      } else {
        this.refreshAll();
      }
    });

    this.updateClearButton();
    void this.plugin.indexStore.ensureIndexed().then(() => {
      if (this.modalEl.isConnected) {
        this.refreshAll();
      }
    });

    window.setTimeout(() => this.inputEl.focus(), 0);
  }

  onClose(): void {
    if (this.searchDebounceTimer !== null) {
      window.clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = null;
    }
    if (this.unsubscribeProgress) {
      this.unsubscribeProgress();
      this.unsubscribeProgress = null;
    }
    this.contentEl.empty();
  }

  private updateClearButton(): void {
    this.clearBtnEl.toggleClass("ogs-hidden", this.inputEl.value.length === 0);
  }

  private scheduleSearch(): void {
    if (this.searchDebounceTimer !== null) {
      window.clearTimeout(this.searchDebounceTimer);
    }
    this.searchDebounceTimer = window.setTimeout(() => {
      this.searchDebounceTimer = null;
      this.runSearch();
    }, 75);
  }

  private refreshAll(): void {
    this.updateClearButton();
    this.updateAutocomplete();
    this.runSearch();
  }

  private isAutocompleteVisible(): boolean {
    return (
      this.autocompleteItems.length > 0 &&
      !this.autocompleteEl.hasClass("ogs-hidden")
    );
  }

  private hideAutocomplete(): void {
    this.autocompleteEl.addClass("ogs-hidden");
    this.autocompleteEl.empty();
    this.autocompleteItems = [];
    this.autocompleteIndex = 0;
  }

  private updateAutocomplete(): void {
    const query = this.inputEl.value;
    if (this.autocompleteDismissedForQuery === query) {
      this.hideAutocomplete();
      return;
    }

    const selStart = this.inputEl.selectionStart ?? query.length;
    const selEnd = this.inputEl.selectionEnd ?? selStart;
    if (selStart !== selEnd) {
      this.hideAutocomplete();
      return;
    }
    const active = getActiveToken(query, selStart);
    this.activeToken = active;

    if (!active || active.kind === "text") {
      this.hideAutocomplete();
      return;
    }

    const maxSuggestions = this.plugin.settings.maxSuggestions;
    const isNegated = active.token.negated;
    const negPrefix = isNegated ? "-" : "";
    const items: AutocompleteItem[] = [];

    if (active.kind === "tag") {
      const stats = suggestTags(this.plugin.indexStore.getTagStats(), active.query, maxSuggestions);
      for (const s of stats) {
        items.push({
          kind: "tag",
          label: `#${s.tag}`,
          count: s.count,
          replacement: `${negPrefix}#${s.tag}`,
          appendSpace: true,
        });
      }
    } else if (active.kind === "property-key") {
      const stats = suggestPropertyKeys(
        this.plugin.indexStore.getPropertyStats(),
        active.query,
        maxSuggestions
      );
      for (const s of stats) {
        const secondary = s.variants.length > 0 ? `also: ${s.variants.join(", ")}` : undefined;
        items.push({
          kind: "property-key",
          label: `@${s.key}`,
          secondary,
          count: s.count,
          replacement: `${negPrefix}@${s.key}:`,
          appendSpace: false,
          reopenAfterInsert: true,
        });
      }
    } else if (active.kind === "property-value" && active.propertyKey) {
      const stats = suggestPropertyValues(
        this.plugin.indexStore.getPropertyStats(),
        active.propertyKey,
        active.query,
        maxSuggestions
      );
      for (const s of stats) {
        items.push({
          kind: "property-value",
          label: s.value,
          secondary: `@${active.propertyKey}:`,
          count: s.count,
          replacement: formatPropertyValueToken(active.propertyKey, s.value, isNegated),
          appendSpace: true,
        });
      }
    }

    if (items.length === 0) {
      this.hideAutocomplete();
      return;
    }

    this.autocompleteItems = items;
    this.autocompleteIndex = 0;
    this.renderAutocomplete();
  }

  private renderAutocomplete(): void {
    this.autocompleteEl.empty();
    this.autocompleteEl.removeClass("ogs-hidden");

    const header = this.autocompleteEl.createDiv({ cls: "ogs-ac-header" });
    if (this.activeToken?.kind === "tag") {
      header.setText("Tags — Enter/Tab to insert");
    } else if (this.activeToken?.kind === "property-key") {
      header.setText("Properties — Enter/Tab to pick values");
    } else if (this.activeToken?.kind === "property-value") {
      header.setText(`Values for @${this.activeToken.propertyKey}`);
    }

    const highlightQuery = this.activeToken?.query ?? "";
    const highlightTerms = highlightQuery ? [highlightQuery] : [];

    this.autocompleteItems.forEach((item, idx) => {
      const row = this.autocompleteEl.createDiv({
        cls: "ogs-ac-item",
      });
      if (idx === this.autocompleteIndex) {
        row.addClass("is-selected");
      }

      const mainEl = row.createDiv({ cls: "ogs-ac-main" });
      const badge = mainEl.createSpan({
        cls: `ogs-ac-kind ogs-ac-kind-${item.kind}`,
      });
      badge.setText(item.kind === "tag" ? "#" : "@");

      const labelEl = mainEl.createSpan({ cls: "ogs-ac-label" });
      const displayLabel = item.kind === "property-value" ? item.label : item.label.slice(1);
      appendHighlightedText(labelEl, displayLabel, findHighlightRanges(displayLabel, highlightTerms));

      if (item.secondary) {
        mainEl.createSpan({ cls: "ogs-ac-secondary", text: item.secondary });
      }

      row.createSpan({ cls: "ogs-ac-count", text: String(item.count) });

      row.addEventListener("mousemove", (evt) => {
        if (evt.clientX === this.lastPointerX && evt.clientY === this.lastPointerY) return;
        this.lastPointerX = evt.clientX;
        this.lastPointerY = evt.clientY;
        if (this.autocompleteIndex !== idx) {
          this.autocompleteIndex = idx;
          this.updateAutocompleteSelection();
        }
      });
      row.addEventListener("mousedown", (evt) => {
        // Prevent input blur before selection applies.
        evt.preventDefault();
        this.acceptAutocompleteItem(idx);
      });
    });
  }

  private updateAutocompleteSelection(): void {
    const rows = this.autocompleteEl.querySelectorAll(".ogs-ac-item");
    rows.forEach((el, idx) => {
      el.classList.toggle("is-selected", idx === this.autocompleteIndex);
      if (idx === this.autocompleteIndex) {
        (el as HTMLElement).scrollIntoView({ block: "nearest" });
      }
    });
  }

  private acceptAutocompleteItem(idx: number): void {
    const item = this.autocompleteItems[idx];
    const active = this.activeToken;
    if (!item || !active) return;

    const { query, cursor } = applyTokenReplacement(
      this.inputEl.value,
      active.token,
      item.replacement,
      item.appendSpace
    );
    this.inputEl.value = query;
    this.plugin.lastQuery = query;
    this.inputEl.setSelectionRange(cursor, cursor);
    this.autocompleteDismissedForQuery = null;
    this.updateClearButton();

    if (item.reopenAfterInsert) {
      this.updateAutocomplete();
    } else {
      this.hideAutocomplete();
    }
    this.runSearch();
    this.inputEl.focus();
  }

  private renderTagChips(rawQuery: string, textTerms: string[]): void {
    this.tagChipsEl.empty();

    if (!this.plugin.settings.showTagChipsForText || textTerms.length === 0) {
      this.tagChipsEl.addClass("ogs-hidden");
      return;
    }

    const cursor = this.inputEl.selectionStart ?? rawQuery.length;
    const active = getActiveToken(rawQuery, cursor);
    if (active && (active.kind !== "text" || active.token.negated)) {
      this.tagChipsEl.addClass("ogs-hidden");
      return;
    }

    const lookupQuery =
      active && active.kind === "text" && active.query.length > 0
        ? active.query
        : textTerms[textTerms.length - 1];

    const matchingTags = suggestTags(this.plugin.indexStore.getTagStats(), lookupQuery, 6);
    if (matchingTags.length === 0) {
      this.tagChipsEl.addClass("ogs-hidden");
      return;
    }

    this.tagChipsEl.removeClass("ogs-hidden");
    this.tagChipsEl.createSpan({ cls: "ogs-chips-label", text: "Matching tags:" });

    for (const stat of matchingTags) {
      const chip = this.tagChipsEl.createEl("button", {
        cls: "ogs-tag-chip",
        attr: { type: "button" },
      });
      const labelSpan = chip.createSpan();
      appendHighlightedText(labelSpan, `#${stat.tag}`, findHighlightRanges(`#${stat.tag}`, [lookupQuery]));
      chip.createSpan({ cls: "ogs-chip-count", text: String(stat.count) });

      chip.addEventListener("mousedown", (evt) => {
        evt.preventDefault();
        if (active && active.kind === "text") {
          const { query, cursor: nextCursor } = applyTokenReplacement(
            this.inputEl.value,
            active.token,
            `#${stat.tag}`,
            true
          );
          this.inputEl.value = query;
          this.plugin.lastQuery = query;
          this.inputEl.setSelectionRange(nextCursor, nextCursor);
        } else {
          const sep = this.inputEl.value.endsWith(" ") || this.inputEl.value.length === 0 ? "" : " ";
          const nextQuery = `${this.inputEl.value}${sep}#${stat.tag} `;
          this.inputEl.value = nextQuery;
          this.plugin.lastQuery = nextQuery;
          this.inputEl.setSelectionRange(nextQuery.length, nextQuery.length);
        }
        this.autocompleteDismissedForQuery = null;
        this.refreshAll();
        this.inputEl.focus();
      });
    }
  }

  private renderHistoryChips(rawQuery: string): void {
    this.historyChipsEl.empty();

    const history = this.plugin.settings.searchHistory;
    if (
      this.plugin.settings.maxHistoryItems <= 0 ||
      history.length === 0 ||
      rawQuery.trim().length > 0
    ) {
      this.historyChipsEl.addClass("ogs-hidden");
      return;
    }

    this.historyChipsEl.removeClass("ogs-hidden");
    this.historyChipsEl.createSpan({
      cls: "ogs-chips-label",
      text: "Recent:",
      attr: { title: "Click a recent search or press Alt+Up / Alt+Down to cycle history" },
    });

    for (const entry of history.slice(0, 6)) {
      const chip = this.historyChipsEl.createDiv({ cls: "ogs-history-chip" });
      const labelBtn = chip.createEl("button", {
        cls: "ogs-history-chip-label",
        attr: { type: "button", title: entry },
        text: entry,
      });
      labelBtn.addEventListener("mousedown", (evt) => {
        evt.preventDefault();
        this.inputEl.value = entry;
        this.plugin.lastQuery = entry;
        this.historyIndex = -1;
        this.historyDraft = "";
        this.autocompleteDismissedForQuery = null;
        this.inputEl.setSelectionRange(entry.length, entry.length);
        this.refreshAll();
        this.inputEl.focus();
      });

      const removeBtn = chip.createEl("button", {
        cls: "ogs-history-chip-remove clickable-icon",
        attr: { type: "button", "aria-label": `Remove ${entry} from history` },
      });
      setIcon(removeBtn, "x");
      removeBtn.addEventListener("mousedown", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        this.plugin.settings.searchHistory = removeHistoryEntry(
          this.plugin.settings.searchHistory,
          entry
        );
        void this.plugin.saveSettings();
        this.renderHistoryChips(this.inputEl.value);
        this.inputEl.focus();
      });
    }
  }

  private runSearch(): void {
    const progress = this.plugin.indexStore.getProgress();
    const rawQuery = this.inputEl.value;
    const docs = this.plugin.indexStore.getDocuments();

    const output = searchDocuments(docs, rawQuery, {
      limit: this.plugin.settings.maxResults,
      searchFrontmatter: this.plugin.settings.searchFrontmatter,
      fuzzyTolerance: this.plugin.settings.fuzzyTolerance,
      knownNormPropertyKeys: this.plugin.indexStore.getKnownPropertyKeys(),
    });

    this.results = output.results;
    this.resultIndex = 0;

    this.renderHistoryChips(rawQuery);
    this.renderTagChips(rawQuery, output.textTerms);

    if (!progress.indexing) {
      const hasQuery = rawQuery.trim().length > 0;
      if (!hasQuery) {
        this.statusEl.setText(
          `Recent notes (${output.total} indexed) — type # for tags, @ for properties`
        );
      } else if (output.total > output.results.length) {
        this.statusEl.setText(`Showing ${output.results.length} of ${output.total} matches`);
      } else {
        this.statusEl.setText(`${output.total} ${output.total === 1 ? "match" : "matches"}`);
      }
    }

    this.renderResults(output.results);
  }

  private resolveThumbnailUrl(result: SearchResult): string | null {
    const settings = this.plugin.settings;
    if (!settings.showThumbnails) return null;

    const ref = resolveThumbnailRef(
      result.doc,
      settings.thumbnailSource,
      settings.thumbnailProperties,
      settings.allowExternalThumbnails
    );
    if (!ref) return null;
    if (/^https?:\/\//i.test(ref)) {
      return ref;
    }

    const linked = this.app.metadataCache.getFirstLinkpathDest(ref, result.doc.path);
    if (linked) {
      return this.app.vault.getResourcePath(linked);
    }

    const byPath = this.app.vault.getAbstractFileByPath(ref);
    if (byPath instanceof TFile) {
      return this.app.vault.getResourcePath(byPath);
    }

    return null;
  }

  private renderResults(results: SearchResult[]): void {
    this.resultsEl.empty();

    if (results.length === 0) {
      const empty = this.resultsEl.createDiv({ cls: "ogs-empty" });
      empty.setText("No matching notes found.");
      return;
    }

    results.forEach((result, idx) => {
      const item = this.resultsEl.createDiv({ cls: "ogs-result-item" });
      if (idx === this.resultIndex) {
        item.addClass("is-selected");
      }

      const bodyEl = item.createDiv({ cls: "ogs-result-main" });

      const header = bodyEl.createDiv({ cls: "ogs-result-header" });
      const titleEl = header.createDiv({ cls: "ogs-result-title" });
      const displayTitle = result.doc.title || result.doc.basename;
      appendHighlightedText(titleEl, displayTitle, result.titleRanges);

      if (result.doc.folder) {
        header.createSpan({ cls: "ogs-result-folder", text: result.doc.folder });
      }

      if (result.doc.title && result.doc.title !== result.doc.basename) {
        bodyEl.createDiv({ cls: "ogs-result-filename", text: result.doc.basename });
      }

      // Matched property, tag & fuzzy badges
      if (
        result.isFuzzy ||
        result.matchedProperties.length > 0 ||
        result.matchedTags.length > 0
      ) {
        const badges = bodyEl.createDiv({ cls: "ogs-result-badges" });
        if (result.isFuzzy) {
          badges.createSpan({ cls: "ogs-badge ogs-badge-fuzzy", text: "fuzzy" });
        }
        for (const prop of result.matchedProperties) {
          const pill = badges.createSpan({ cls: "ogs-badge ogs-badge-prop" });
          pill.setText(`${prop.key}: ${prop.value}`);
        }
        for (const tag of result.matchedTags.slice(0, 5)) {
          const pill = badges.createSpan({ cls: "ogs-badge ogs-badge-tag" });
          pill.setText(`#${tag}`);
        }
      }

      if (result.snippet) {
        const snippetEl = bodyEl.createDiv({ cls: "ogs-result-snippet" });
        appendHighlightedText(snippetEl, result.snippet, result.snippetRanges);
      }

      const thumbUrl = this.resolveThumbnailUrl(result);
      if (thumbUrl) {
        const thumbEl = item.createEl("img", {
          cls: "ogs-result-thumb",
          attr: {
            src: thumbUrl,
            alt: "",
            loading: "lazy",
            decoding: "async",
            referrerpolicy: "no-referrer",
          },
        });
        thumbEl.addEventListener("error", () => {
          thumbEl.remove();
        });
      }

      item.addEventListener("mousemove", (evt) => {
        if (evt.clientX === this.lastPointerX && evt.clientY === this.lastPointerY) return;
        this.lastPointerX = evt.clientX;
        this.lastPointerY = evt.clientY;
        if (this.resultIndex !== idx) {
          this.resultIndex = idx;
          this.updateResultSelection();
        }
      });
      item.addEventListener("click", (evt) => {
        const newTab = evt.ctrlKey || evt.metaKey;
        void this.openResult(idx, newTab);
      });
    });
  }

  private updateResultSelection(): void {
    const rows = this.resultsEl.querySelectorAll(".ogs-result-item");
    rows.forEach((el, idx) => {
      el.classList.toggle("is-selected", idx === this.resultIndex);
      if (idx === this.resultIndex) {
        (el as HTMLElement).scrollIntoView({ block: "nearest" });
      }
    });
  }

  private async openResult(idx: number, newTab: boolean): Promise<void> {
    const result = this.results[idx];
    if (!result) return;

    // Save non-empty queries only when a note is actually opened.
    const currentQuery = this.inputEl.value.trim();
    if (currentQuery && this.plugin.settings.maxHistoryItems > 0) {
      this.plugin.settings.searchHistory = addHistoryEntry(
        this.plugin.settings.searchHistory,
        currentQuery,
        this.plugin.settings.maxHistoryItems
      );
      void this.plugin.saveSettings();
    }

    const abstract = this.app.vault.getAbstractFileByPath(result.doc.path);
    if (!(abstract instanceof TFile)) return;
    const leaf = this.app.workspace.getLeaf(newTab ? "tab" : false);
    const matchLine =
      result.matchLine ??
      findFirstMatchLine(result.doc.body, result.doc.bodyLineOffset, result.highlightTerms);

    if (matchLine !== null) {
      await leaf.openFile(abstract, { eState: { line: matchLine } });
      const view = leaf.view;
      if (view instanceof MarkdownView && view.editor) {
        const lineCount = view.editor.lineCount();
        const targetLine = Math.max(0, Math.min(matchLine, lineCount - 1));
        view.editor.setCursor({ line: targetLine, ch: 0 });
        view.editor.scrollIntoView(
          {
            from: { line: targetLine, ch: 0 },
            to: { line: targetLine, ch: 0 },
          },
          true
        );
      }
    } else {
      await leaf.openFile(abstract);
    }

    this.close();
  }

  private handleKeydown(evt: KeyboardEvent): void {
    if (evt.isComposing) return;

    // Alt+Up / Alt+Down cycles through search history without conflicting with result navigation.
    if (evt.altKey && !evt.ctrlKey && !evt.metaKey && (evt.key === "ArrowUp" || evt.key === "ArrowDown")) {
      if (this.plugin.settings.maxHistoryItems > 0 && this.plugin.settings.searchHistory.length > 0) {
        evt.preventDefault();
        const next = stepHistory(
          this.plugin.settings.searchHistory,
          this.historyIndex,
          this.historyDraft,
          this.inputEl.value,
          evt.key === "ArrowUp" ? "older" : "newer"
        );
        this.historyIndex = next.index;
        this.historyDraft = next.draft;
        this.inputEl.value = next.query;
        this.plugin.lastQuery = next.query;
        this.autocompleteDismissedForQuery = next.query;
        this.inputEl.setSelectionRange(next.query.length, next.query.length);
        this.hideAutocomplete();
        this.updateClearButton();
        this.runSearch();
      }
      return;
    }

    if (this.isAutocompleteVisible()) {
      if (evt.key === "ArrowDown") {
        evt.preventDefault();
        this.autocompleteIndex = (this.autocompleteIndex + 1) % this.autocompleteItems.length;
        this.updateAutocompleteSelection();
        return;
      }
      if (evt.key === "ArrowUp") {
        evt.preventDefault();
        this.autocompleteIndex =
          (this.autocompleteIndex - 1 + this.autocompleteItems.length) %
          this.autocompleteItems.length;
        this.updateAutocompleteSelection();
        return;
      }
      if (evt.key === "Tab" || evt.key === "Enter") {
        evt.preventDefault();
        this.acceptAutocompleteItem(this.autocompleteIndex);
        return;
      }
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        this.autocompleteDismissedForQuery = this.inputEl.value;
        this.hideAutocomplete();
        return;
      }
      return;
    }

    if (evt.key === "ArrowDown") {
      if (this.results.length > 0) {
        evt.preventDefault();
        this.resultIndex = (this.resultIndex + 1) % this.results.length;
        this.updateResultSelection();
      }
      return;
    }
    if (evt.key === "ArrowUp") {
      if (this.results.length > 0) {
        evt.preventDefault();
        this.resultIndex = (this.resultIndex - 1 + this.results.length) % this.results.length;
        this.updateResultSelection();
      }
      return;
    }
    if (evt.key === "Enter") {
      if (this.results.length > 0) {
        evt.preventDefault();
        const newTab = evt.ctrlKey || evt.metaKey;
        void this.openResult(this.resultIndex, newTab);
      }
    }
  }
}
