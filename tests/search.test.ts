import assert from "node:assert/strict";
import { test } from "node:test";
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
  createIndexedDocument,
  extractSnippet,
  searchDocuments,
  stripFrontmatter,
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
