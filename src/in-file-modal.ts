import { App, MarkdownView, Modal, TFile, setIcon } from "obsidian";
import { InFileSearchResult, searchLinesInFile } from "./search";
import { appendHighlightedText } from "./modal";
import type GlobalSearchPlugin from "./main";

export class InFileSearchModal extends Modal {
  private plugin: GlobalSearchPlugin;
  private file: TFile;
  private content: string;

  private inputEl!: HTMLInputElement;
  private clearBtnEl!: HTMLButtonElement;
  private statusEl!: HTMLElement;
  private resultsEl!: HTMLElement;

  private results: InFileSearchResult[] = [];
  private selectedIndex = 0;
  private lastPointerX = -1;
  private lastPointerY = -1;

  constructor(app: App, plugin: GlobalSearchPlugin, file: TFile, content: string) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.content = content;
  }

  onOpen(): void {
    const { modalEl, contentEl } = this;
    modalEl.addClass("ogs-modal");
    contentEl.empty();
    contentEl.addClass("ogs-container");

    const inputRow = contentEl.createDiv({ cls: "ogs-input-row" });
    const iconEl = inputRow.createDiv({ cls: "ogs-search-icon" });
    setIcon(iconEl, "file-search");

    this.inputEl = inputRow.createEl("input", {
      type: "text",
      cls: "ogs-input",
      attr: {
        placeholder: `Search in ${this.file.basename}… (- exclude)`,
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
      this.inputEl.focus();
      this.runSearch();
    });

    this.statusEl = contentEl.createDiv({ cls: "ogs-status" });
    this.resultsEl = contentEl.createDiv({ cls: "ogs-results ogs-infile-results" });

    const footerEl = contentEl.createDiv({ cls: "ogs-footer" });
    const hints: Array<[string, string]> = [
      ["↑↓", "Navigate"],
      ["↵", "Jump"],
      ["-term", "Exclude"],
      ["Esc", "Close"],
    ];
    for (const [key, label] of hints) {
      const hint = footerEl.createSpan({ cls: "ogs-hint" });
      hint.createEl("kbd", { text: key });
      hint.appendText(label);
    }

    this.inputEl.addEventListener("input", () => this.runSearch());
    this.inputEl.addEventListener("keydown", (evt) => this.handleKeydown(evt));

    this.runSearch();
    window.setTimeout(() => this.inputEl.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private runSearch(): void {
    const rawQuery = this.inputEl.value;
    this.clearBtnEl.toggleClass("ogs-hidden", rawQuery.length === 0);

    const output = searchLinesInFile(this.content, rawQuery, {
      limit: 200,
      fuzzyTolerance: this.plugin.settings.fuzzyTolerance,
    });

    this.results = output.results;
    this.selectedIndex = 0;

    if (output.isOutline) {
      this.statusEl.setText(
        output.total > 0
          ? `${this.file.basename} — outline (${output.total})`
          : `${this.file.basename} — empty note`
      );
    } else if (output.total > output.results.length) {
      this.statusEl.setText(
        `Showing ${output.results.length} of ${output.total} lines in ${this.file.basename}`
      );
    } else {
      this.statusEl.setText(
        `${output.total} ${output.total === 1 ? "line" : "lines"} in ${this.file.basename}`
      );
    }

    this.renderResults(output.results, output.isOutline);
  }

  private renderResults(results: InFileSearchResult[], isOutline: boolean): void {
    this.resultsEl.empty();

    if (results.length === 0) {
      this.resultsEl.createDiv({ cls: "ogs-empty", text: "No matching lines found." });
      return;
    }

    results.forEach((item, idx) => {
      const row = this.resultsEl.createDiv({ cls: "ogs-infile-item" });
      if (idx === this.selectedIndex) {
        row.addClass("is-selected");
      }

      row.createSpan({
        cls: "ogs-line-number",
        text: String(item.line + 1),
      });

      const textEl = row.createSpan({ cls: "ogs-line-text" });
      if (isOutline && item.isHeading && item.headingLevel > 1) {
        textEl.style.paddingLeft = `${(item.headingLevel - 1) * 12}px`;
      }
      appendHighlightedText(textEl, item.text, item.ranges);

      if (item.isFuzzy) {
        row.createSpan({ cls: "ogs-badge ogs-badge-fuzzy", text: "fuzzy" });
      }

      row.addEventListener("mousemove", (evt) => {
        if (evt.clientX === this.lastPointerX && evt.clientY === this.lastPointerY) return;
        this.lastPointerX = evt.clientX;
        this.lastPointerY = evt.clientY;
        if (this.selectedIndex !== idx) {
          this.selectedIndex = idx;
          this.updateSelection();
        }
      });
      row.addEventListener("click", () => {
        void this.jumpToResult(idx);
      });
    });
  }

  private updateSelection(): void {
    const rows = this.resultsEl.querySelectorAll(".ogs-infile-item");
    rows.forEach((el, idx) => {
      el.classList.toggle("is-selected", idx === this.selectedIndex);
      if (idx === this.selectedIndex) {
        (el as HTMLElement).scrollIntoView({ block: "nearest" });
      }
    });
  }

  private async jumpToResult(idx: number): Promise<void> {
    const item = this.results[idx];
    if (!item) return;

    let view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || view.file?.path !== this.file.path) {
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(this.file, { eState: { line: item.line } });
      view = leaf.view instanceof MarkdownView ? leaf.view : null;
    }

    if (view && view.editor) {
      const maxLine = Math.max(0, view.editor.lineCount() - 1);
      const targetLine = Math.max(0, Math.min(item.line, maxLine));
      const rawLine = view.editor.getLine(targetLine);
      const leadingSpaces = rawLine.length - rawLine.trimStart().length;

      if (item.ranges.length > 0) {
        const first = item.ranges[0];
        const fromCh = Math.min(rawLine.length, leadingSpaces + first.start);
        const toCh = Math.min(rawLine.length, leadingSpaces + first.end);
        view.editor.setSelection(
          { line: targetLine, ch: fromCh },
          { line: targetLine, ch: toCh }
        );
      } else {
        view.editor.setCursor({ line: targetLine, ch: 0 });
      }
      view.editor.scrollIntoView(
        {
          from: { line: targetLine, ch: 0 },
          to: { line: targetLine, ch: 0 },
        },
        true
      );
    }

    this.close();
  }

  private handleKeydown(evt: KeyboardEvent): void {
    if (evt.isComposing) return;

    if (evt.key === "ArrowDown") {
      if (this.results.length > 0) {
        evt.preventDefault();
        this.selectedIndex = (this.selectedIndex + 1) % this.results.length;
        this.updateSelection();
      }
      return;
    }
    if (evt.key === "ArrowUp") {
      if (this.results.length > 0) {
        evt.preventDefault();
        this.selectedIndex = (this.selectedIndex - 1 + this.results.length) % this.results.length;
        this.updateSelection();
      }
      return;
    }
    if (evt.key === "Enter") {
      if (this.results.length > 0) {
        evt.preventDefault();
        void this.jumpToResult(this.selectedIndex);
      }
    }
  }
}
