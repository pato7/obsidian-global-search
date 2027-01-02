# Changelog

All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2027-01-02

### Added
- Optional thumbnail preview images (`56×56`, lazy-loaded) on search result rows, matching common Obsidian conventions (frontmatter image properties such as `image`, `thumbnail`, `feature`, `cover`, `banner`, falling back to the first embedded image in the note body).
- Settings for thumbnails: enable/disable toggle, source selector (`Frontmatter, then first body image` / `Frontmatter only` / `First body image only`), customizable frontmatter property list, and toggle for external `http(s)` image URLs.
- Search history (`A + B`): recent search chips shown when the input is empty (click to run, `×` to remove individual entries) and `Alt+↑` / `Alt+↓` keyboard cycling through the full history (preserving the current draft, without conflicting with `↑`/`↓` result navigation). Queries are saved only when opening a note, with settings for max history items (`0` to disable) and clearing history.

## [0.1.1] - 2027-01-01

### Fixed
- Keep search and in-file modals at a fixed height anchored near the top of the viewport so the input row no longer jumps vertically as results or autocomplete suggestions change (similar to CFR Find).
- Overlay the `#tag`/`@property` autocomplete dropdown directly beneath the input row so opening or closing suggestions does not shift the results list.
- Added full-height mobile layout without top offset.
- Eliminated keystroke freezes by deferring snippet/highlight generation until after sorting and slicing to visible results, extracting snippets from a local window around the match in `normBody`, computing `matchLine` lazily on open, bucketing fuzzy candidate words by length, and increasing search debounce to `75 ms` (keeping autocomplete instant).
- Prevented selection from jumping away from the first item when typing underneath a stationary mouse cursor (uses coordinate-checked `mousemove` instead of `mouseenter` in both autocomplete and result lists).
- Also hide Obsidian's newer `.modal-header-button` close button on desktop alongside `.modal-close-button` so the top-right `×` no longer overlaps the inline clear button.

## [0.1.0] - 2027-01-01

### Added
- Diacritic-insensitive full-text search across note titles, filenames, paths, aliases, tags, frontmatter properties, and body content.
- Live `#tag` autocomplete dropdown with diacritic-insensitive substring matching anywhere inside tag names (e.g. `#topanky` matches `#oblecenie/topanky`).
- Clickable matching tag chips shown when typing plain search words (toggleable in settings).
- Live `@property` autocomplete dropdown for frontmatter keys (grouping case and diacritic variants such as `datum`/`dátum` and `mam`/`Mám`) and property values (e.g. `@farba:black` matches `Matte Black-White`, `@farba:cierna` matches `Čierna`).
- Quote support for multi-word phrases and property values (`@farba:"Rock Blue"`).
- Exclusion operator (`-word`, `-"phrase"`, `-#tag`, `-@property`, `-@property:value`) with autocomplete preserving the `-` prefix.
- Clean Markdown snippet formatting (strips heading markers, formatting markers, image embeds, and simplifies wikilinks/links before highlighting).
- Separate relevance weighting for `H1`, `H2`, and `H3` headings.
- Configurable typo-tolerant fuzzy search fallback (`off` / `strict` / `balanced` / `loose`, default `strict`: skips 4-letter words to prevent `nike` matching `bike`), ignoring URL path fragments and flagging fuzzy results with a `fuzzy` badge.
- UTF-8 BOM (`\uFEFF`) handling in `splitFrontmatter()` so YAML frontmatter is always stripped cleanly from snippets and body search.
- **Search in current file** command (`InFileSearchModal`) with diacritic-insensitive line matching, `-exclude`, fuzzy fallback, heading outline on empty query, and direct line jump/selection.
- Jump directly to the first matching line when opening a note (including new tab via `Ctrl+Enter`).
- Keyboard shortcut footer in the search modal (hidden on mobile).
- Accurate match highlighting preserving original accented characters in titles and snippets.
- Lazy in-memory vault index with incremental updates on create, modify, delete, rename, and metadata changes.
- Plugin settings tab for max results, max suggestions, plain-text tag chips, frontmatter search, ribbon icon, excluded folders, and manual index rebuild.
- Unit test suite (`tests/search.test.ts`) using Node's built-in test runner.
