# Obsidian Global Search

Fast, diacritic-insensitive full-text search plugin for Obsidian with live `#tag` and `@property` autocomplete.

## Features

- **Diacritic-insensitive full-text search** across note filenames, paths, titles, aliases, frontmatter properties, tags, and body content.
- **Live `#tag` autocomplete & substring filtering** (`#topanky` or `#topánky` matches `#oblecenie/topanky` anywhere in the tag).
- **Live `@property` autocomplete & value filtering** (`@farba:` lists values such as `black` and `Čierna`; matches diacritic/case variants like `datum`/`dátum` and `mam`/`Mám`).
- **Highlighted snippets** preserving original accented characters.
- **Keyboard-first workflow** with arrow keys, `Tab`/`Enter`, `Ctrl+Enter` (new tab), and `Escape`.

## Development

```bash
npm install
npm run build
npm test
```

See [AGENTS.md](AGENTS.md) for development workflow and repository conventions.
