import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boundedDamerauLevenshtein,
  extractFuzzyWords,
  findBestFuzzyMatch,
  maxFuzzyDistance,
} from "../src/fuzzy";
import { addHistoryEntry, removeHistoryEntry, stepHistory } from "../src/history";
import { findHighlightRanges, normalizeText } from "../src/normalize";
import {
  applyTokenReplacement,
  formatPropertyValueToken,
  getActiveToken,
  parseQuery,
} from "../src/query";
import {
  buildPropertyStats,
  buildTagStats,
  cleanImageReference,
  createIndexedDocument,
  extractFirstBodyImage,
  extractSnippet,
  findFirstMatchLine,
  resolveThumbnailRef,
  searchDocuments,
  searchLinesInFile,
  splitFrontmatter,
  stripFrontmatter,
  stripMarkdownForSnippet,
  suggestPropertyKeys,
  suggestPropertyValues,
  suggestTags,
} from "../src/search";

const SAMPLE_DOCS = [
  createIndexedDocument({
    path: "Gear/Salomon XT-6.md",
    basename: "Salomon XT-6",
    folder: "Gear",
    title: "Salomon XT-6",
    aliases: ["Trailová obuv"],
    tags: ["#oblecenie/topanky", "#vlastnost/waterproof"],
    properties: [
      { key: "farba", values: ["Matte Black-White"] },
      { key: "mam", values: ["true"] },
      { key: "datum", values: ["2025-11-10"] },
    ],
    body: "Pohodlné bežecké topánky do dažďa a blata. Čierna podrážka drží výborne.",
    mtime: 3000,
  }),
  createIndexedDocument({
    path: "Gear/Winter Jacket.md",
    basename: "Winter Jacket",
    folder: "Gear",
    title: "Zimná bunda",
    aliases: [],
    tags: ["#oblecenie/bunda", "#sezona/zima"],
    properties: [
      { key: "farba", values: ["Čierna"] },
      { key: "Mám", values: ["true"] },
      { key: "dátum", values: ["2026-01-05"] },
    ],
    body: "Teplá nepremokavá bunda na turistiku vo Vysokých Tatrách.",
    mtime: 2000,
  }),
  createIndexedDocument({
    path: "Travel/Barcelona.md",
    basename: "Barcelona",
    folder: "Travel",
    title: "Barcelona výlet",
    aliases: [],
    tags: ["#cestovanie", "#spanielsko/barcelona"],
    properties: [
      { key: "farba", values: ["Rock Blue"] },
      { key: "miesto", values: ["Španielsko"] },
    ],
    body: "Prechádzka po starom meste, dobrá káva a rýchle bicyklovanie popri mori.",
    mtime: 1000,
  }),
];

test("normalizeText strips Slovak diacritics and folds case", () => {
  assert.equal(normalizeText("Čierna bunda — topánky"), "cierna bunda — topanky");
  assert.equal(normalizeText("ľščťžýáíéúäôňďŕ"), "lsctzyaieuaondr");
  assert.equal(normalizeText("ĽŠČŤŽÝÁÍÉÚÄÔŇĎŔ"), "lsctzyaieuaondr");
});

test("findHighlightRanges preserves original NFC and NFD accented spans", () => {
  const nfc = "Čierna obuv a topánky";
  const ranges = findHighlightRanges(nfc, ["cierna", "topanky"]);
  assert.deepEqual(
    ranges.map((r) => nfc.slice(r.start, r.end)),
    ["Čierna", "topánky"]
  );

  const nfd = "topa\u0301nky";
  const nfdRanges = findHighlightRanges(nfd, ["topanky"]);
  assert.deepEqual(nfdRanges, [{ start: 0, end: nfd.length }]);
});

test("parseQuery and getActiveToken handle tags, properties, and quoted values", () => {
  const q = '#topanky @farba:"Rock Blue" salomon';
  const tokens = parseQuery(q);
  assert.equal(tokens.length, 3);
  assert.equal(tokens[0].type, "tag");
  assert.equal(tokens[1].type, "property");
  if (tokens[1].type === "property") {
    assert.equal(tokens[1].key, "farba");
    assert.equal(tokens[1].value, "Rock Blue");
    assert.equal(tokens[1].quotedValue, true);
  }
  assert.equal(tokens[2].type, "text");

  assert.equal(getActiveToken("#top", 4)?.kind, "tag");
  assert.equal(getActiveToken("@far", 4)?.kind, "property-key");
  assert.equal(getActiveToken("@farba:", 7)?.kind, "property-value");
  assert.equal(getActiveToken("@farba:bl", 9)?.kind, "property-value");
  assert.equal(getActiveToken('@farba:"rock b', 14)?.kind, "property-value");
  assert.equal(getActiveToken("topanky ", 8), null);
});

test("applyTokenReplacement and formatPropertyValueToken preserve surrounding query", () => {
  const tokens = parseQuery("salomon #top @farba:black");
  const updated = applyTokenReplacement(
    "salomon #top @farba:black",
    tokens[1],
    "#oblecenie/topanky",
    true
  );
  assert.equal(updated.query, "salomon #oblecenie/topanky @farba:black");
  assert.equal(formatPropertyValueToken("farba", "black"), "@farba:black");
  assert.equal(formatPropertyValueToken("farba", "Rock Blue"), '@farba:"Rock Blue"');
});

test("stripFrontmatter removes only YAML header", () => {
  const md = "---\ntitle: Test\nfarba: black\n---\n\n# Heading\nBody text";
  assert.equal(stripFrontmatter(md).trim(), "# Heading\nBody text");
  assert.equal(stripFrontmatter("Plain body\n---\nAfter"), "Plain body\n---\nAfter");
});

test("suggestTags matches anywhere inside tag ignoring diacritics", () => {
  const stats = buildTagStats(SAMPLE_DOCS);
  const byPlain = suggestTags(stats, "topanky", 10);
  const byAccented = suggestTags(stats, "topánky", 10);
  assert.deepEqual(
    byPlain.map((t) => t.tag),
    ["oblecenie/topanky"]
  );
  assert.deepEqual(
    byAccented.map((t) => t.tag),
    ["oblecenie/topanky"]
  );

  const bySegment = suggestTags(stats, "barc", 10);
  assert.deepEqual(
    bySegment.map((t) => t.tag),
    ["spanielsko/barcelona"]
  );
});

test("buildPropertyStats groups diacritic/case variants and filters values", () => {
  const stats = buildPropertyStats(SAMPLE_DOCS);
  const mam = stats.find((p) => p.normKey === "mam");
  assert.ok(mam);
  assert.equal(mam.count, 2);

  const datum = stats.find((p) => p.normKey === "datum");
  assert.ok(datum);
  assert.equal(datum.count, 2);

  const keys = suggestPropertyKeys(stats, "farb", 10);
  assert.equal(keys[0]?.key, "farba");

  const blackVals = suggestPropertyValues(stats, "farba", "black", 10);
  assert.deepEqual(
    blackVals.map((v) => v.value),
    ["Matte Black-White"]
  );

  const ciernaVals = suggestPropertyValues(stats, "farba", "cierna", 10);
  assert.deepEqual(
    ciernaVals.map((v) => v.value),
    ["Čierna"]
  );
});

test("searchDocuments performs diacritic-insensitive full-text, tag, and property search", () => {
  // Full-text without diacritics hits accented Slovak body & title
  const ft = searchDocuments(SAMPLE_DOCS, "cierna podrazka", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.equal(ft.total, 1);
  assert.equal(ft.results[0].doc.basename, "Salomon XT-6");

  // Tag substring search
  const tagRes = searchDocuments(SAMPLE_DOCS, "#topánky", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.equal(tagRes.total, 1);
  assert.equal(tagRes.results[0].doc.basename, "Salomon XT-6");

  // Property filter: substring value match
  const propBlack = searchDocuments(SAMPLE_DOCS, "@farba:black", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.equal(propBlack.total, 1);
  assert.equal(propBlack.results[0].doc.basename, "Salomon XT-6");
  assert.deepEqual(propBlack.results[0].matchedProperties, [
    { key: "farba", value: "Matte Black-White" },
  ]);

  // Property filter: diacritic-insensitive value match
  const propCierna = searchDocuments(SAMPLE_DOCS, "@farba:cierna", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.equal(propCierna.total, 1);
  assert.equal(propCierna.results[0].doc.basename, "Winter Jacket");

  // Property filter: groups `mam` and `Mám`
  const propMam = searchDocuments(SAMPLE_DOCS, "@mam:true", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.equal(propMam.total, 2);

  // Combined query: tag + property + text
  const combined = searchDocuments(SAMPLE_DOCS, "#bunda @datum:2026 tatry".replace("tatry", "tatrach"), {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.equal(combined.total, 1);
  assert.equal(combined.results[0].doc.basename, "Winter Jacket");

  // Plain text matching frontmatter surfaces matched property badge
  const fmMatch = searchDocuments(SAMPLE_DOCS, "spanielsko", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.equal(fmMatch.total, 1);
  assert.deepEqual(fmMatch.results[0].matchedProperties, [
    { key: "miesto", value: "Španielsko" },
  ]);
});

test("extractSnippet preserves original accents and returns matching highlight ranges", () => {
  const { snippet, ranges } = extractSnippet(
    "Veľmi dlhý úvodný text bez hľadaného slova. Pohodlné bežecké topánky do dažďa a blata.",
    ["topanky"],
    90
  );
  assert.ok(snippet.includes("topánky"));
  assert.deepEqual(
    ranges.map((r) => snippet.slice(r.start, r.end)),
    ["topánky"]
  );
});

test("parseQuery and searchDocuments support exclusion syntax without breaking hyphenated words", () => {
  const tokens = parseQuery('black-white -bunda -#waterproof -@mam:true -"stare mesto"');
  assert.equal(tokens.length, 5);
  assert.equal(tokens[0].type, "text");
  assert.equal(tokens[0].negated, false);
  assert.equal(tokens[1].type, "text");
  assert.equal(tokens[1].negated, true);
  assert.equal(tokens[2].type, "tag");
  assert.equal(tokens[2].negated, true);
  assert.equal(tokens[3].type, "property");
  assert.equal(tokens[3].negated, true);
  assert.equal(tokens[4].type, "text");
  assert.equal(tokens[4].negated, true);

  // Negated tag excludes Salomon XT-6
  const exclTag = searchDocuments(SAMPLE_DOCS, "#oblecenie -#waterproof", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.deepEqual(
    exclTag.results.map((r) => r.doc.basename),
    ["Winter Jacket"]
  );

  // Negated property value excludes items with farba matching black
  const exclProp = searchDocuments(SAMPLE_DOCS, "@farba -@farba:black", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.deepEqual(
    exclProp.results.map((r) => r.doc.basename).sort(),
    ["Barcelona", "Winter Jacket"]
  );

  // Negated text excludes matching notes and never enters highlight textTerms
  const exclText = searchDocuments(SAMPLE_DOCS, "oblecenie -zima", {
    limit: 10,
    searchFrontmatter: true,
  });
  assert.deepEqual(exclText.textTerms, ["oblecenie"]);
  assert.deepEqual(
    exclText.results.map((r) => r.doc.basename),
    ["Salomon XT-6"]
  );

  // Negated property formatting keeps '-' prefix
  assert.equal(formatPropertyValueToken("farba", "Rock Blue", true), '-@farba:"Rock Blue"');

  // Negated autocomplete replacement preserves '-'
  const negTok = parseQuery("salomon -#top");
  const replaced = applyTokenReplacement("salomon -#top", negTok[1], "-#oblecenie/topanky", true);
  assert.equal(replaced.query, "salomon -#oblecenie/topanky ");
});

test("stripMarkdownForSnippet cleans headings, links, embeds, and formatting", () => {
  const md = [
    "# Zajo Raven M Pull",
    "## Popis produktu",
    "![[photo.png]]",
    "- [x] **Teplý** a _ľahký_ [[Merino|merino rolák]] na [web](https://example.com).",
  ].join("\n");

  const cleaned = stripMarkdownForSnippet(md);
  assert.equal(cleaned, "Zajo Raven M Pull Popis produktu Teplý a ľahký merino rolák na web.");
});

test("splitFrontmatter and findFirstMatchLine return accurate 0-based file line numbers", () => {
  const raw = [
    "---",
    "title: Test",
    "farba: black",
    "---",
    "",
    "# Nadpis",
    "Prvý riadok",
    "Druhý riadok obsahuje topánky.",
  ].join("\n");

  const { body, bodyLineOffset } = splitFrontmatter(raw);
  assert.equal(bodyLineOffset, 4);
  assert.equal(findFirstMatchLine(body, bodyLineOffset, ["topanky"]), 7);
  assert.equal(findFirstMatchLine(body, bodyLineOffset, ["neexistuje"]), null);
});

test("searchDocuments boosts matches in H1 over H2 over H3 over plain body", () => {
  const make = (name: string, h1: string[], h2: string[], h3: string[], body: string) =>
    createIndexedDocument({
      path: `${name}.md`,
      basename: name,
      folder: "",
      title: name,
      aliases: [],
      tags: [],
      properties: [],
      headings1: h1,
      headings2: h2,
      headings3: h3,
      body,
      mtime: 1000,
    });

  const docs = [
    make("BodyOnly", [], [], [], "Membrána goretex je spomenutá tu."),
    make("InH3", [], [], ["Vlastnosti goretex"], "Membrána goretex je spomenutá tu."),
    make("InH2", [], ["Test goretex"], [], "Membrána goretex je spomenutá tu."),
    make("InH1", ["Bunda goretex"], [], [], "Membrána goretex je spomenutá tu."),
  ];

  const res = searchDocuments(docs, "goretex", { limit: 10, searchFrontmatter: true });
  assert.deepEqual(
    res.results.map((r) => r.doc.basename),
    ["InH1", "InH2", "InH3", "BodyOnly"]
  );
});

test("boundedDamerauLevenshtein and findBestFuzzyMatch honor tolerance presets and skip URLs", () => {
  // Default strict preset prevents 4-letter false positives like nike <-> bike
  assert.equal(maxFuzzyDistance(4, "strict"), 0);
  assert.equal(maxFuzzyDistance(5, "strict"), 1);
  assert.equal(maxFuzzyDistance(8, "strict"), 1);
  assert.equal(maxFuzzyDistance(9, "strict"), 2);

  assert.equal(maxFuzzyDistance(4, "balanced"), 0);
  assert.equal(maxFuzzyDistance(7, "balanced"), 2);

  assert.equal(maxFuzzyDistance(4, "loose"), 1);
  assert.equal(maxFuzzyDistance(4, "off"), 0);

  assert.equal(boundedDamerauLevenshtein("salomn", "salomon", 1), 1); // deletion
  assert.equal(boundedDamerauLevenshtein("saloomn", "salomon", 2), 1); // transposition
  assert.equal(boundedDamerauLevenshtein("barcelna", "barcelona", 2), 1); // missing char
  assert.equal(boundedDamerauLevenshtein("abcdef", "zzzzzz", 2), 3); // early exit > maxDist

  const match = findBestFuzzyMatch("saloomn", ["bunda", "salomon", "barcelona"], "strict");
  assert.deepEqual(match, { word: "salomon", distance: 1 });
  assert.equal(findBestFuzzyMatch("nike", ["bike", "like", "nice"], "strict"), null);
  assert.deepEqual(findBestFuzzyMatch("nike", ["bike"], "loose"), { word: "bike", distance: 1 });

  // URL fragments are excluded from fuzzy word extraction
  const words = extractFuzzyWords(
    "northwave extreme https://www.northwave.com/en/bike/outlet-bike/shoes www.example.org/nike"
  );
  assert.ok(words.includes("northwave"));
  assert.ok(!words.includes("bike"));
  assert.ok(!words.includes("nike"));
});

test("splitFrontmatter handles UTF-8 BOM before YAML delimiter", () => {
  const bomRaw = "\uFEFF---\ntags:\n  - oblecenie/topanky\n---\n\n# Northwave\nBody";
  const { body, bodyLineOffset } = splitFrontmatter(bomRaw);
  assert.equal(bodyLineOffset, 4);
  assert.equal(body.trim(), "# Northwave\nBody");
});

test("searchDocuments falls back to fuzzy matching and flags fuzzy results", () => {
  // Typo matches Salomon XT-6 when fuzzyTolerance is strict (default)
  const typoRes = searchDocuments(SAMPLE_DOCS, "saloomn", {
    limit: 10,
    searchFrontmatter: true,
    fuzzyTolerance: "strict",
  });
  assert.equal(typoRes.total, 1);
  assert.equal(typoRes.results[0].doc.basename, "Salomon XT-6");
  assert.equal(typoRes.results[0].isFuzzy, true);
  assert.ok(typoRes.results[0].titleRanges.length > 0);

  // Exact match is not flagged fuzzy
  const exactRes = searchDocuments(SAMPLE_DOCS, "salomon", {
    limit: 10,
    searchFrontmatter: true,
    fuzzyTolerance: "strict",
  });
  assert.equal(exactRes.results[0].isFuzzy, false);

  // Disabled fuzzyTolerance returns no hits for typo
  const noFuzzy = searchDocuments(SAMPLE_DOCS, "saloomn", {
    limit: 10,
    searchFrontmatter: true,
    fuzzyTolerance: "off",
  });
  assert.equal(noFuzzy.total, 0);

  // Exact match always ranks above fuzzy match
  const exactDoc = createIndexedDocument({
    path: "Test/Salomon.md",
    basename: "Salomon",
    folder: "Test",
    title: "Salomon",
    aliases: [],
    tags: [],
    properties: [],
    body: "Exact match.",
    mtime: 1,
  });
  const fuzzyDoc = createIndexedDocument({
    path: "Test/Salamon.md",
    basename: "Salamon",
    folder: "Test",
    title: "Salamon",
    aliases: [],
    tags: [],
    properties: [],
    body: "One edit away.",
    mtime: 9999999,
  });
  const ranked = searchDocuments([fuzzyDoc, exactDoc], "salomon", {
    limit: 10,
    searchFrontmatter: true,
    fuzzySearch: true,
  });
  assert.deepEqual(
    ranked.results.map((r) => r.doc.basename),
    ["Salomon", "Salamon"]
  );

  // Quoted phrases never use fuzzy matching
  const quotedTypo = searchDocuments(SAMPLE_DOCS, '"saloomn"', {
    limit: 10,
    searchFrontmatter: true,
    fuzzySearch: true,
  });
  assert.equal(quotedTypo.total, 0);
});

test("searchLinesInFile supports outline, diacritics, exclusions, and fuzzy fallback", () => {
  const md = [
    "---",
    "title: Zajo test",
    "---",
    "# Úvod",
    "Toto je dlhý text o bundách a topánkach.",
    "## Vlastnosti",
    "Pohodlný merino rolák do chladného počasia.",
    "Merino ponožky bez zápachu.",
  ].join("\n");

  // Empty query returns headings outline
  const outline = searchLinesInFile(md, "", { fuzzySearch: true });
  assert.equal(outline.isOutline, true);
  assert.deepEqual(
    outline.results.map((r) => r.text),
    ["Úvod", "Vlastnosti"]
  );

  // Diacritic-insensitive exact match + exclusion
  const hits = searchLinesInFile(md, "merino -ponozky", { fuzzySearch: true });
  assert.equal(hits.isOutline, false);
  assert.equal(hits.total, 1);
  assert.equal(hits.results[0].line, 6);
  assert.equal(hits.results[0].isFuzzy, false);
  assert.deepEqual(
    hits.results[0].ranges.map((r) => hits.results[0].text.slice(r.start, r.end)),
    ["merino"]
  );

  // Fuzzy fallback on line typo ("topankch" -> "topánkach")
  const fuzzy = searchLinesInFile(md, "topankch", { fuzzySearch: true });
  assert.equal(fuzzy.total, 1);
  assert.equal(fuzzy.results[0].line, 4);
  assert.equal(fuzzy.results[0].isFuzzy, true);
  assert.deepEqual(
    fuzzy.results[0].ranges.map((r) => fuzzy.results[0].text.slice(r.start, r.end)),
    ["topánkach"]
  );
});

test("thumbnail helpers extract frontmatter and body images and honor source settings", () => {
  assert.equal(cleanImageReference("[[Attachments/hero.webp|300]]"), "Attachments/hero.webp");
  assert.equal(cleanImageReference("strata_volks_ki_01_hero_setup.webp"), "strata_volks_ki_01_hero_setup.webp");
  assert.equal(cleanImageReference("https://example.com/cover.jpg?w=800"), "https://example.com/cover.jpg?w=800");
  assert.equal(cleanImageReference("[[SomeNote]]"), null);
  assert.equal(cleanImageReference("doc.pdf"), null);
  assert.equal(cleanImageReference("my%20photo.png"), "my photo.png");

  // Ignores non-image embeds and picks first real image
  assert.equal(
    extractFirstBodyImage("![[OtherNote]]\n![[report.pdf]]\n![[Attachments/shoe.webp|400]]\n![](https://x.com/a.jpg)"),
    "Attachments/shoe.webp"
  );
  assert.equal(
    extractFirstBodyImage("Text only\n![Cover](https://cdn.example.com/hero.jpg)"),
    "https://cdn.example.com/hero.jpg"
  );
  assert.equal(extractFirstBodyImage("![[OtherNote]]\nNo images here"), null);

  const doc = createIndexedDocument({
    path: "Gear/Shoe.md",
    basename: "Shoe",
    folder: "Gear",
    title: "Shoe",
    aliases: [],
    tags: [],
    properties: [{ key: "image", values: ["https://cdn.example.com/fm.jpg"] }],
    body: "Intro\n![[Attachments/local.webp]]",
    mtime: 1,
  });

  // Priority: frontmatter first, then body fallback
  assert.equal(
    resolveThumbnailRef(doc, "both", ["image", "cover"], true),
    "https://cdn.example.com/fm.jpg"
  );
  // Blocking external URLs falls back to local body image when source is "both"
  assert.equal(
    resolveThumbnailRef(doc, "both", ["image", "cover"], false),
    "Attachments/local.webp"
  );
  // Frontmatter only + no external URLs returns null
  assert.equal(resolveThumbnailRef(doc, "frontmatter", ["image"], false), null);
  // Body only returns local embed
  assert.equal(resolveThumbnailRef(doc, "body", ["image"], true), "Attachments/local.webp");
});

test("search history helpers deduplicate, cap, remove, and cycle preserving draft", () => {
  let hist: string[] = [];
  hist = addHistoryEntry(hist, "  #topanky  ", 3);
  hist = addHistoryEntry(hist, "@farba:black", 3);
  hist = addHistoryEntry(hist, "topánky", 3);
  assert.deepEqual(hist, ["topánky", "@farba:black", "#topanky"]);

  // Case-/diacritic-insensitive deduplication moves entry to front
  hist = addHistoryEntry(hist, "TOPANKY", 3);
  assert.deepEqual(hist, ["TOPANKY", "@farba:black", "#topanky"]);

  // Cap enforced
  hist = addHistoryEntry(hist, "bunda", 3);
  assert.deepEqual(hist, ["bunda", "TOPANKY", "@farba:black"]);

  // Disabled when maxItems is 0
  assert.deepEqual(addHistoryEntry(hist, "anything", 0), []);

  // Remove entry
  assert.deepEqual(removeHistoryEntry(hist, "topánky"), ["bunda", "@farba:black"]);

  // Cycle older -> older -> newer -> back to draft
  const s1 = stepHistory(hist, -1, "", "draft query", "older");
  assert.deepEqual(s1, { index: 0, draft: "draft query", query: "bunda" });
  const s2 = stepHistory(hist, s1.index, s1.draft, s1.query, "older");
  assert.deepEqual(s2, { index: 1, draft: "draft query", query: "TOPANKY" });
  const s3 = stepHistory(hist, s2.index, s2.draft, s2.query, "newer");
  assert.deepEqual(s3, { index: 0, draft: "draft query", query: "bunda" });
  const s4 = stepHistory(hist, s3.index, s3.draft, s3.query, "newer");
  assert.deepEqual(s4, { index: -1, draft: "", query: "draft query" });
});
