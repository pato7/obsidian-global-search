# AGENTS.md — Obsidian Global Search

Tento súbor slúži ako centrálny zdroj inštrukcií pre AI agentov pracujúcich na plugine **Global Search** (`obsidian-global-search`).
Všeobecné pravidlá pre git, PR, verzie a backlog sa riadia podľa spoločného dokumentu `pato7/agent-instructions` (`AGENTS-workflow.md`).

## Nastavenia projektu

| Premenná | Hodnota |
|---|---|
| `{PROD_URL}` | lokálny Obsidian plugin (`.obsidian/plugins/obsidian-global-search/`) |
| `{SSH_HOST}` | `—` (lokálny Obsidian vault) |
| `{SERVER_HOSTNAME}` | `—` |
| `{PROJECT_PATH}` | `/home/pato/projects/obsidian-global-search` |
| `{LOCAL_URL}` | `—` |
| `{LOCAL_EXEC}` | `bash` |
| `{TEST_CMD}` | `npm test` |
| `{LINT_CMD}` | `npm run build` |
| `{VERSION_SOURCE}` | `manifest.json` a `package.json` (`version`, musia byť zhodné) |
| `{PROD_VERSION_CMD}` | `cat "/mnt/c/Users/pato/My Drive/Obsidian/.obsidian/plugins/obsidian-global-search/manifest.json"` |
| `{WEB_LOCAL_ON_SERVER}` | `—` |

## Architektúra a pravidlá projektu

- **Plugin ID:** `obsidian-global-search`
- **Zdrojový kód:** `src/` (TypeScript), bundlovaný cez `esbuild.config.mjs` do `main.js`.
- **Štýly:** `styles.css` (výhradne Obsidian CSS premenné pre kompatibilitu s Light/Dark a Minimal témou).
- **Bez runtime závislostí:** Výhradne Obsidian API (`obsidian`) a vlastná čistá TS logika.
- **Texty v UI pluginu:** Všetky príkazy, popisy, nastavenia a placeholder texty sú v **angličtine** (pripravené pre Obsidian Community Plugins).
- **Vyhľadávanie bez diakritiky:** Každé porovnanie textu, tagov, názvov properties aj hodnôt properties používa `normalizeText()` (`NFD` + odstránenie diakritiky + `toLowerCase()`). Zvýraznenie zhody v snippetoch však zachováva pôvodnú diakritiku.
- **Tagy (`#`):** Substring zhoda kdekoľvek v tagu (`#topanky` / `#topánky` → `#oblecenie/topanky`). Pri bežnom texte bez `#`/`@` sa môžu zobraziť klikateľné návrhy zodpovedajúcich tagov (nastaviteľné).
- **Properties (`@`):** Zoskupovanie kľúčov bez ohľadu na veľkosť písmen a diakritiku (`datum`/`dátum`, `mam`/`Mám`). Výber `@key:` prepne autocomplete priamo na hodnoty danej property s podporou substring vyhľadávania a úvodzoviek pre viacslovné hodnoty (`@farba:"Rock Blue"`).
- **Len Markdown poznámky:** Indexovanie PDF, obrázkov (OCR) a Office dokumentov sa zámerne neimplementuje kvôli rýchlosti a pamäťovej náročnosti (rozhodnutie používateľa 1. 1. 2027).
- **Inštalácia do lokálneho trezoru:** Po merge (alebo na lokálne otestovanie po `npm run build`) sa kopírujú `main.js`, `manifest.json` a `styles.css` do `/mnt/c/Users/pato/My Drive/Obsidian/.obsidian/plugins/obsidian-global-search/`. Súbor `community-plugins.json` agent neprepisuje, kým beží Obsidian.
- **Interné verzionovanie:** Každý PR meniaci kód zvýši verziu v `manifest.json` aj `package.json` a pridá sekciu `## [X.Y.Z] - YYYY-MM-DD` do `CHANGELOG.md` (bez `[Unreleased]`). Žiadne git tagy ani GitHub Releases bez výslovnej požiadavky.

## Workflow (skrátený súhrn)

1. Pred začatím práce: `git status --short`, `git fetch --prune`, `git pull --ff-only`, kontrola `gh pr list --state open --author @me` a `gh issue list --state open`.
2. Nikdy necommitovať priamo na `main` (okrem úvodného scaffold commitu pri založení repozitára).
3. Pracovať vo vetve (`feat/...`, `fix/...`, `docs/...`, `chore/...`) a vytvoriť PR cez `gh pr create`. Najviac jeden otvorený PR na človeka.
4. Pred PR musia prejsť `npm run build` (`tsc --noEmit` + esbuild) a `npm test`.
5. Po pushi nechať lokálny checkout na vetve PR. Merge robí používateľ na GitHube.
6. Komunikácia s používateľom po slovensky; commity a názvy vetiev po anglicky (`type(scope): description`).

## Oblasti kódu

| Súbor | Zodpovednosť |
|---|---|
| `src/normalize.ts` | Normalizácia diakritiky, mapovanie pozícií na pôvodný text pre zvýrazňovanie |
| `src/fuzzy.ts` | Bounded Damerau-Levenshtein fuzzy vyhľadávanie pre toleranciu preklepov |
| `src/query.ts` | Tokenizer a parser vyhľadávacieho dopytu, detekcia aktívneho `#`/`@` tokenu pod kurzorom |
| `src/search.ts` | Matchovanie, skórovanie, snippet extrakcia, in-file search, návrhy pre tagy a properties |
| `src/index-store.ts` | Lenivý in-memory index Obsidian trezoru s inkrementálnou aktualizáciou |
| `src/modal.ts` | `GlobalSearchModal` (input, autocomplete dropdown, tag chips, výsledky, klávesnica) |
| `src/in-file-modal.ts` | `InFileSearchModal` (vyhľadávanie po riadkoch a outline v otvorenej poznámke) |
| `src/settings.ts` | Nastavenia pluginu a `GlobalSearchSettingTab` |
| `src/main.ts` | Vstupný bod pluginu, príkazy, ikona v ribbon |
| `tests/search.test.ts` | Jednotkové testy jadra vyhľadávania (`node:test`) |
