# Obsidian Global Search

Fast, diacritic-insensitive full-text search plugin for Obsidian with live `#tag` and `@property` autocomplete, configurable fuzzy matching, and in-file search.

## Features

- **Diacritic-insensitive full-text search** across filenames, folder paths, frontmatter `title`, `aliases`, headings (`H1`/`H2`/`H3` weighted), tags, properties, and note bodies.
- **Live `#tag` autocomplete & substring filtering** — type `#` to browse tags by count; matching works anywhere inside a tag ignoring accents (e.g. `#topanky` or `#topánky` matches `#oblecenie/topanky`). Plain-text queries can also show clickable matching tag chips above the results.
- **Live `@property` autocomplete & value filtering** — type `@` to browse frontmatter keys (grouped case- and diacritic-insensitively, e.g. `datum`/`dátum`, `mam`/`Mám`). Selecting `@key:` switches straight to value suggestions with substring matching and quote support (`@color:"Rock Blue"`).
- **Exclusion operator (`-`)** — exclude words, quoted phrases, tags, or properties (`-term`, `-"phrase"`, `-#tag`, `-@property:value`). Hyphenated words like `black-white` remain regular search terms.
- **Configurable fuzzy typo tolerance** — presets `Off`, `Strict` *(default: skips 4-letter words to avoid false hits like `nike` ↔ `bike`)*, `Balanced`, and `Loose`. URLs are skipped during fuzzy indexing, and fuzzy matches are labeled with a `fuzzy` badge.
- **In-file search** — command **Global Search: Search in current file** searches the active note line by line (with `-exclude`, fuzzy fallback, heading outline on empty query, and direct line jump/selection).
- **Clean snippets & highlighting** — strips Markdown markers (`#`, `**`, embeds, simplifies `[[links]]`) before highlighting while preserving original accented characters (NFC and NFD).
- **Optional thumbnail previews** — displays lazy-loaded `56×56` thumbnails from frontmatter properties (`image`, `thumbnail`, `feature`, `cover`, `banner` — customizable) and/or the first embedded image in the note body, with a toggle to disable external `http(s)` URLs.
- **Search history** — clickable recent-search chips when the input is empty (with per-chip remove `×`) plus `Alt+↑` / `Alt+↓` cycling from anywhere while preserving your draft. Saved only when you open a note.
- **Keyboard-first workflow** — `↑`/`↓` navigate, `Tab`/`Enter` accept suggestion or open note at the matching line, `Ctrl+Enter` / `Cmd+Enter` open in a new tab, `Esc` dismisses dropdown then modal.
- **Markdown only** — intentionally skips PDFs, images (OCR), and Office documents to stay fast and lightweight.

## Installation

### Manual

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub Release.
2. Copy them to `<your-vault>/.obsidian/plugins/obsidian-global-search/`.
3. In Obsidian, open **Settings → Community plugins → Reload** and enable **Global Search**.

### BRAT (Beta Reviewer's Auto-update Tool)

1. Install **BRAT** from Obsidian Community Plugins.
2. Add this repository URL in BRAT settings once the repository is public and a release is published.

## Development

```bash
npm install
npm run build
npm test
```

See [AGENTS.md](AGENTS.md) for architecture and contributor workflow, and [CHANGELOG.md](CHANGELOG.md) for release history.

## License

[MIT](LICENSE)
