# AGENTS.md — Obsidian Global Search

Central instructions for AI agents working on the **Global Search** Obsidian plugin (`obsidian-global-search`).

## Project Settings

| Variable | Value |
|---|---|
| `PLUGIN_ID` | `obsidian-global-search` |
| `SOURCE_DIR` | `src/` |
| `BUILD_CMD` | `npm run build` (`tsc --noEmit -skipLibCheck && node esbuild.config.mjs production`) |
| `TEST_CMD` | `npm test` (esbuild test bundle + `node --test dist-test/search.test.cjs`) |
| `VERSION_SOURCE` | `manifest.json` and `package.json` (`version`, must match) |
| `RELEASE_ASSETS` | `main.js`, `manifest.json`, `styles.css` |

## Architecture and Project Rules

- **Source code:** TypeScript in `src/`, bundled via `esbuild.config.mjs` into `main.js`.
- **Styles:** `styles.css` using Obsidian CSS variables only (compatible with Light/Dark and Minimal themes).
- **Zero runtime dependencies:** Uses only the Obsidian API (`obsidian`) and self-contained TypeScript modules.
- **UI language:** All commands, descriptions, settings, notices, and placeholders are in **English** (ready for Obsidian Community Plugins).
- **Diacritic-insensitive search:** All text, tag, property key, and property value comparisons use `normalizeText()` (`NFD` + strip combining diacritical marks + `toLowerCase()`). Highlight ranges preserve the original accented characters (both NFC and NFD).
- **Tags (`#`):** Substring match anywhere inside the tag name (e.g. `#topanky` / `#topánky` matches `#oblecenie/topanky`). When typing plain text without `#`/`@`, matching clickable tag chips can be shown above the results (toggleable in settings).
- **Properties (`@`):** Groups keys case- and diacritic-insensitively (e.g. `datum`/`dátum`, `mam`/`Mám`). Selecting `@key:` switches autocomplete directly to values for that property with diacritic-insensitive substring matching and quote support for multi-word values (`@color:"Rock Blue"`).
- **Markdown notes only:** Indexing PDFs, images (OCR), and Office documents is intentionally excluded to keep the plugin fast and lightweight (user decision, 2027-01-01).
- **Local vault deployment:** After building (`npm run build`), copy `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/obsidian-global-search/`. Do not edit `community-plugins.json` while Obsidian is running.
- **Versioning:** Bump `version` in both `manifest.json` and `package.json` once per code PR, and add a `## [X.Y.Z] - YYYY-MM-DD` section to `CHANGELOG.md` (no `[Unreleased]` section). Create git tags/GitHub Releases only when explicitly requested, using bare SemVer tags without a `v` prefix (e.g. `0.1.0`) for Obsidian/BRAT compatibility.

## Workflow Summary

1. Before starting work: check `git status --short`, `git fetch --prune`, `git pull --ff-only`, and open PRs/issues (`gh pr list --state open --author @me`).
2. Never commit directly to `main` (except the initial scaffold commit when creating the repository).
3. Work on a feature/fix branch (`feat/...`, `fix/...`, `docs/...`, `chore/...`) and open a PR with `gh pr create`. At most one open PR per contributor.
4. Both `npm run build` and `npm test` must pass before opening or updating a PR.
5. Keep the local checkout on the PR branch after pushing. The repository owner merges PRs on GitHub.
6. Use English Conventional Commits (`type(scope): description`).

## Code Areas

| File | Responsibility |
|---|---|
| `src/normalize.ts` | Diacritic normalization and original-string span mapping for accurate highlighting |
| `src/fuzzy.ts` | Bounded Damerau-Levenshtein fuzzy matcher with tolerance presets and URL stripping |
| `src/query.ts` | Query tokenizer/parser (quotes, `#tag`, `@property`, `-exclude`) and cursor token detection |
| `src/history.ts` | Pure search history helpers (deduplication, cap, removal, `Alt+Up`/`Alt+Down` draft-preserving cycling) |
| `src/search.ts` | Vault search, scoring (including H1/H2/H3 weights), snippet cleaning, in-file search, tag/property suggestions |
| `src/index-store.ts` | Lazy in-memory Obsidian vault index with incremental updates |
| `src/modal.ts` | `GlobalSearchModal` (input, autocomplete dropdown, tag chips, results, keyboard shortcuts) |
| `src/in-file-modal.ts` | `InFileSearchModal` (line-by-line search and heading outline inside the active note) |
| `src/settings.ts` | Plugin settings schema and `GlobalSearchSettingTab` |
| `src/main.ts` | Plugin entry point, command registration, ribbon icon |
| `tests/search.test.ts` | Unit tests for the search core (`node:test`) |
