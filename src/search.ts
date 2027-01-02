import { FuzzyTolerance, extractFuzzyWords, findBestFuzzyMatch, maxFuzzyDistance } from "./fuzzy";
import { TextRange, buildNormalizedWithMap, findHighlightRanges, normalizeText } from "./normalize";
import { PropertyToken, QueryToken, TagToken, TextToken, parseQuery } from "./query";

export interface IndexedProperty {
  key: string;
  normKey: string;
  values: string[];
  normValues: string[];
}

export type ThumbnailSource = "both" | "frontmatter" | "body";

export interface FrontmatterImageEntry {
  key: string;
  normKey: string;
  ref: string;
}

export interface IndexedDocument {
  path: string;
  basename: string;
  folder: string;
  title: string;
  aliases: string[];
  tags: string[]; // stored without leading '#'
  properties: IndexedProperty[];
  body: string;
  bodyLineOffset: number;
  mtime: number;
  frontmatterImages: FrontmatterImageEntry[];
  bodyImage: string | null;

  // Precomputed normalized fields
  normPath: string;
  normBasename: string;
  normTitle: string;
  normAliases: string[];
  normHeadings1: string[];
  normHeadings2: string[];
  normHeadings3: string[];
  normTags: string[];
  normBody: string;
  normAllPropsText: string;
  fuzzyWords: string[];
  fuzzyByLength: Map<number, string[]>;
}

export interface TagStat {
  tag: string; // canonical display spelling (without '#')
  normTag: string;
  count: number;
}

export interface PropertyValueStat {
  value: string;
  normValue: string;
  count: number;
}

export interface PropertyKeyStat {
  key: string; // canonical display spelling (most frequent variant)
  normKey: string;
  variants: string[]; // other casing/diacritic spellings seen in the vault
  count: number; // number of notes containing this property
  values: PropertyValueStat[];
}

export interface MatchedProperty {
  key: string;
  value: string;
}

export interface SearchResult {
  doc: IndexedDocument;
  score: number;
  snippet: string;
  snippetRanges: TextRange[];
  titleRanges: TextRange[];
  matchedTags: string[];
  matchedProperties: MatchedProperty[];
  matchLine: number | null;
  highlightTerms: string[];
  isFuzzy: boolean;
}

export interface SearchOptions {
  limit: number;
  searchFrontmatter: boolean;
  fuzzySearch?: boolean;
  fuzzyTolerance?: FuzzyTolerance;
  knownNormPropertyKeys?: Set<string>;
}

export interface InFileSearchResult {
  line: number; // 0-based line number in file
  text: string;
  ranges: TextRange[];
  score: number;
  isHeading: boolean;
  headingLevel: number;
  isFuzzy: boolean;
}

export interface InFileSearchOptions {
  limit?: number;
  fuzzySearch?: boolean;
  fuzzyTolerance?: FuzzyTolerance;
}

export interface InFileSearchOutput {
  results: InFileSearchResult[];
  total: number;
  isOutline: boolean;
}

export interface SearchOutput {
  results: SearchResult[];
  total: number;
  tokens: QueryToken[];
  textTerms: string[];
}

export interface RawDocumentInput {
  path: string;
  basename: string;
  folder: string;
  title: string;
  aliases: string[];
  tags: string[];
  properties: Array<{ key: string; values: string[] }>;
  body: string;
  bodyLineOffset?: number;
  headings1?: string[];
  headings2?: string[];
  headings3?: string[];
  mtime: number;
}

/**
 * Strip leading '#' and deduplicate tags case-/diacritic-insensitively.
 */
export function cleanTags(rawTags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags) {
    const cleaned = raw.trim().replace(/^#+/, "");
    if (!cleaned) continue;
    const norm = normalizeText(cleaned);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(cleaned);
  }
  return out;
}

/**
 * Split YAML frontmatter from raw markdown content and return the body along
 * with the 0-based line offset where the body begins in the original file.
 */
export function splitFrontmatter(markdown: string): { body: string; bodyLineOffset: number } {
  const source = markdown.startsWith("\uFEFF") ? markdown.slice(1) : markdown;
  if (!source.startsWith("---")) return { body: source, bodyLineOffset: 0 };
  const afterOpening = source.slice(3);
  if (!afterOpening.startsWith("\n") && !afterOpening.startsWith("\r\n")) {
    return { body: source, bodyLineOffset: 0 };
  }
  const endMatch = /\r?\n---(?:\r?\n|$)/.exec(afterOpening);
  if (!endMatch) return { body: source, bodyLineOffset: 0 };
  const cutIndex = 3 + endMatch.index + endMatch[0].length;
  const headerPart = source.slice(0, cutIndex);
  const bodyLineOffset = headerPart.split(/\r?\n/).length - 1;
  return {
    body: source.slice(cutIndex),
    bodyLineOffset,
  };
}

/**
 * Remove YAML frontmatter block from raw markdown content so body snippets
 * only show actual note prose.
 */
export function stripFrontmatter(markdown: string): string {
  return splitFrontmatter(markdown).body;
}

/**
 * Strip common Markdown syntax so snippets read cleanly while keeping words
 * intact for diacritic-insensitive highlighting.
 */
export function stripMarkdownForSnippet(input: string): string {
  return input
    // Image embeds: ![[img.png]] and ![alt](url)
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    // Wikilinks: [[Target|Alias]] -> Alias, [[Target#Heading]] -> Target, [[Target]] -> Target
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]|#]+)(?:#[^\]]*)?\]\]/g, "$1")
    // Markdown links: [text](url) -> text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    // Fenced code block markers
    .replace(/^[ \t]*```[^\r\n]*$/gm, " ")
    // Headings, blockquotes, checkboxes, list bullets, horizontal rules
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
    .replace(/^[ \t]*(?:---|\*\*\*|___)[ \t]*$/gm, " ")
    // Inline formatting markers
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$|[.,!?;:])/g, "$1")
    // Collapse whitespace
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Find the 0-based line number in the original file for the first body match.
 */
export function findFirstMatchLine(
  body: string,
  bodyLineOffset: number,
  normTerms: string[]
): number | null {
  const validTerms = normTerms.filter((t) => t.length > 0);
  if (!body || validTerms.length === 0) return null;

  const lines = body.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const normLine = normalizeText(lines[i]);
    if (validTerms.some((term) => normLine.includes(term))) {
      return bodyLineOffset + i;
    }
  }
  return null;
}

const IMAGE_EXT_PATTERN = "png|jpe?g|webp|gif|avif|svg|bmp";
const BODY_IMAGE_REGEX = new RegExp(
  `!\\[\\[([^\\]|#]+\\.(?:${IMAGE_EXT_PATTERN}))(?:[#|][^\\]]*)?\\]\\]|!\\[[^\\]]*\\]\\(([^)\\s]+)(?:\\s+"[^"]*")?\\)`,
  "i"
);
const IMAGE_URL_REGEX = /^https?:\/\//i;
const IMAGE_EXT_ONLY_REGEX = new RegExp(`\\.(?:${IMAGE_EXT_PATTERN})(?:[?#].*)?$`, "i");

/**
 * Clean a raw frontmatter or markdown image reference into either an external
 * URL or a vault-relative link target (stripping `[[...]]`, aliases, fragments,
 * surrounding quotes, and angle brackets).
 */
export function cleanImageReference(raw: string): string | null {
  let value = raw.trim();
  if (!value) return null;

  // Strip surrounding matching quotes or angle brackets.
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith("<") && value.endsWith(">"))
  ) {
    value = value.slice(1, -1).trim();
  }

  // Strip Obsidian embed/wikilink wrapper: ![[target|alias]] or [[target#frag|alias]]
  const wikiMatch = /^!?\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(value);
  if (wikiMatch) {
    value = wikiMatch[1].trim();
  }

  if (!value) return null;
  if (IMAGE_URL_REGEX.test(value)) {
    return value;
  }
  if (!IMAGE_EXT_ONLY_REGEX.test(value)) {
    return null;
  }
  try {
    // Decode URL-encoded spaces in markdown links like `my%20image.png`.
    if (value.includes("%")) {
      value = decodeURIComponent(value);
    }
  } catch {
    // Keep original string if malformed percent-encoding.
  }
  return value;
}

/**
 * Find the first image embed (`![[file.webp]]` or `![alt](url_or_path)`) inside
 * a Markdown note body, ignoring non-image embeds such as notes or PDFs.
 */
export function extractFirstBodyImage(body: string): string | null {
  if (!body) return null;
  const match = BODY_IMAGE_REGEX.exec(body);
  if (!match) return null;
  const raw = match[1] ?? match[2];
  return raw ? cleanImageReference(raw) : null;
}

/**
 * Pick the thumbnail reference for a document based on user preferences.
 */
export function resolveThumbnailRef(
  doc: IndexedDocument,
  source: ThumbnailSource,
  propertyOrder: string[],
  allowExternal: boolean
): string | null {
  const isAllowed = (ref: string | null): ref is string => {
    if (!ref) return false;
    if (IMAGE_URL_REGEX.test(ref)) return allowExternal;
    return true;
  };

  if (source === "both" || source === "frontmatter") {
    for (const rawKey of propertyOrder) {
      const normKey = normalizeText(rawKey);
      if (!normKey) continue;
      for (const entry of doc.frontmatterImages) {
        if (entry.normKey === normKey && isAllowed(entry.ref)) {
          return entry.ref;
        }
      }
    }
  }

  if (source === "both" || source === "body") {
    if (isAllowed(doc.bodyImage)) {
      return doc.bodyImage;
    }
  }

  return null;
}

/**
 * Build an IndexedDocument with precomputed normalized search fields.
 */
export function createIndexedDocument(raw: RawDocumentInput): IndexedDocument {
  const tags = cleanTags(raw.tags);
  const properties: IndexedProperty[] = raw.properties
    .filter((p) => p.key.trim().length > 0 && p.key !== "position")
    .map((p) => {
      const values = p.values.map((v) => v.trim()).filter((v) => v.length > 0);
      return {
        key: p.key,
        normKey: normalizeText(p.key),
        values,
        normValues: values.map((v) => normalizeText(v)),
      };
    });

  const frontmatterImages: FrontmatterImageEntry[] = [];
  for (const prop of properties) {
    for (const val of prop.values) {
      const ref = cleanImageReference(val);
      if (ref) {
        frontmatterImages.push({ key: prop.key, normKey: prop.normKey, ref });
        break;
      }
    }
  }
  const bodyImage = extractFirstBodyImage(raw.body);

  const propParts: string[] = [];
  for (const prop of properties) {
    if (prop.values.length > 0) {
      propParts.push(`${prop.key}: ${prop.values.join(" ")}`);
    }
  }

  const normPath = normalizeText(raw.path);
  const normBasename = normalizeText(raw.basename);
  const normTitle = normalizeText(raw.title);
  const normAliases = raw.aliases.map((a) => normalizeText(a));
  const normHeadings1 = (raw.headings1 ?? []).map((h) => normalizeText(h));
  const normHeadings2 = (raw.headings2 ?? []).map((h) => normalizeText(h));
  const normHeadings3 = (raw.headings3 ?? []).map((h) => normalizeText(h));
  const normTags = tags.map((t) => normalizeText(t));
  const normBody = normalizeText(raw.body);
  const normAllPropsText = normalizeText(propParts.join("\n"));

  const fuzzyWords = extractFuzzyWords(
    [
      normBasename,
      normTitle,
      ...normAliases,
      ...normHeadings1,
      ...normHeadings2,
      ...normHeadings3,
      ...normTags,
      normBody,
      normAllPropsText,
    ].join(" ")
  );

  const fuzzyByLength = new Map<number, string[]>();
  for (const w of fuzzyWords) {
    let bucket = fuzzyByLength.get(w.length);
    if (!bucket) {
      bucket = [];
      fuzzyByLength.set(w.length, bucket);
    }
    bucket.push(w);
  }

  return {
    path: raw.path,
    basename: raw.basename,
    folder: raw.folder,
    title: raw.title,
    aliases: raw.aliases,
    tags,
    properties,
    body: raw.body,
    bodyLineOffset: raw.bodyLineOffset ?? 0,
    mtime: raw.mtime,
    frontmatterImages,
    bodyImage,
    normPath,
    normBasename,
    normTitle,
    normAliases,
    normHeadings1,
    normHeadings2,
    normHeadings3,
    normTags,
    normBody,
    normAllPropsText,
    fuzzyWords,
    fuzzyByLength,
  };
}

/**
 * Aggregate tag frequencies across documents, grouped diacritic-insensitively.
 */
export function buildTagStats(docs: IndexedDocument[]): TagStat[] {
  const map = new Map<string, { counts: Map<string, number>; total: number }>();

  for (const doc of docs) {
    const seenInDoc = new Set<string>();
    for (let i = 0; i < doc.tags.length; i++) {
      const tag = doc.tags[i];
      const norm = doc.normTags[i];
      if (seenInDoc.has(norm)) continue;
      seenInDoc.add(norm);

      let entry = map.get(norm);
      if (!entry) {
        entry = { counts: new Map(), total: 0 };
        map.set(norm, entry);
      }
      entry.total++;
      entry.counts.set(tag, (entry.counts.get(tag) ?? 0) + 1);
    }
  }

  const stats: TagStat[] = [];
  for (const [normTag, entry] of map.entries()) {
    let bestTag = normTag;
    let bestCount = -1;
    for (const [spelling, cnt] of entry.counts.entries()) {
      if (cnt > bestCount) {
        bestTag = spelling;
        bestCount = cnt;
      }
    }
    stats.push({ tag: bestTag, normTag, count: entry.total });
  }

  stats.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  return stats;
}

/**
 * Aggregate frontmatter property keys & values, grouping diacritic/case variants
 * (e.g. `datum` + `dátum`, `mam` + `Mám`).
 */
export function buildPropertyStats(docs: IndexedDocument[]): PropertyKeyStat[] {
  const map = new Map<
    string,
    {
      keyCounts: Map<string, number>;
      docCount: number;
      valueGroups: Map<string, { counts: Map<string, number>; total: number }>;
    }
  >();

  for (const doc of docs) {
    const seenKeysInDoc = new Set<string>();
    const seenValuesInDoc = new Map<string, Set<string>>();

    for (const prop of doc.properties) {
      let entry = map.get(prop.normKey);
      if (!entry) {
        entry = { keyCounts: new Map(), docCount: 0, valueGroups: new Map() };
        map.set(prop.normKey, entry);
      }

      if (!seenKeysInDoc.has(prop.normKey)) {
        seenKeysInDoc.add(prop.normKey);
        entry.docCount++;
      }
      entry.keyCounts.set(prop.key, (entry.keyCounts.get(prop.key) ?? 0) + 1);

      let docValSet = seenValuesInDoc.get(prop.normKey);
      if (!docValSet) {
        docValSet = new Set();
        seenValuesInDoc.set(prop.normKey, docValSet);
      }

      for (let i = 0; i < prop.values.length; i++) {
        const val = prop.values[i];
        const normVal = prop.normValues[i];
        if (!normVal) continue;
        let vGroup = entry.valueGroups.get(normVal);
        if (!vGroup) {
          vGroup = { counts: new Map(), total: 0 };
          entry.valueGroups.set(normVal, vGroup);
        }
        vGroup.counts.set(val, (vGroup.counts.get(val) ?? 0) + 1);
        if (!docValSet.has(normVal)) {
          docValSet.add(normVal);
          vGroup.total++;
        }
      }
    }
  }

  const stats: PropertyKeyStat[] = [];
  for (const [normKey, entry] of map.entries()) {
    const sortedSpellings = Array.from(entry.keyCounts.entries()).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
    const canonical = sortedSpellings[0][0];
    const variants = sortedSpellings.slice(1).map(([k]) => k);

    const values: PropertyValueStat[] = [];
    for (const [normValue, vGroup] of entry.valueGroups.entries()) {
      let bestVal = normValue;
      let bestCount = -1;
      for (const [spelling, cnt] of vGroup.counts.entries()) {
        if (cnt > bestCount) {
          bestVal = spelling;
          bestCount = cnt;
        }
      }
      values.push({ value: bestVal, normValue, count: vGroup.total });
    }
    values.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));

    stats.push({
      key: canonical,
      normKey,
      variants,
      count: entry.docCount,
      values,
    });
  }

  stats.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return stats;
}

function rankSubstringMatch(candidate: string, query: string, segmentChar = "/"): number {
  if (!query) return 10;
  if (candidate === query) return 100;
  if (candidate.startsWith(query)) return 80;
  if (candidate.includes(`${segmentChar}${query}`)) return 70;
  if (candidate.includes(` ${query}`) || candidate.includes(`-${query}`) || candidate.includes(`_${query}`)) {
    return 60;
  }
  if (candidate.includes(query)) return 40;
  return 0;
}

/**
 * Suggest tags matching `rawQuery` anywhere inside the tag name (diacritic-insensitive).
 * Example: "topanky" or "topánky" matches "oblecenie/topanky".
 */
export function suggestTags(tagStats: TagStat[], rawQuery: string, limit: number): TagStat[] {
  const normQuery = normalizeText(rawQuery.replace(/^#+/, "").trim());
  const ranked: Array<{ stat: TagStat; rank: number }> = [];

  for (const stat of tagStats) {
    const rank = rankSubstringMatch(stat.normTag, normQuery, "/");
    if (rank > 0) {
      ranked.push({ stat, rank });
    }
  }

  ranked.sort(
    (a, b) =>
      b.rank - a.rank ||
      b.stat.count - a.stat.count ||
      a.stat.tag.length - b.stat.tag.length ||
      a.stat.tag.localeCompare(b.stat.tag)
  );
  return ranked.slice(0, limit).map((r) => r.stat);
}

/**
 * Suggest frontmatter property keys matching `rawQuery` (diacritic-insensitive substring).
 */
export function suggestPropertyKeys(
  propStats: PropertyKeyStat[],
  rawQuery: string,
  limit: number
): PropertyKeyStat[] {
  const normQuery = normalizeText(rawQuery.trim());
  const ranked: Array<{ stat: PropertyKeyStat; rank: number }> = [];

  for (const stat of propStats) {
    const rank = rankSubstringMatch(stat.normKey, normQuery, "_");
    if (rank > 0) {
      ranked.push({ stat, rank });
    }
  }

  ranked.sort(
    (a, b) =>
      b.rank - a.rank ||
      b.stat.count - a.stat.count ||
      a.stat.key.localeCompare(b.stat.key)
  );
  return ranked.slice(0, limit).map((r) => r.stat);
}

/**
 * Suggest values for a property key (matching diacritic/case variants of the key),
 * filtered by diacritic-insensitive substring anywhere inside the value.
 */
export function suggestPropertyValues(
  propStats: PropertyKeyStat[],
  rawKey: string,
  rawValueQuery: string,
  limit: number
): PropertyValueStat[] {
  const normKey = normalizeText(rawKey.trim());
  if (!normKey) return [];

  const stat = propStats.find((p) => p.normKey === normKey);
  if (!stat) return [];

  const normQuery = normalizeText(rawValueQuery.trim());
  const ranked: Array<{ stat: PropertyValueStat; rank: number }> = [];

  for (const val of stat.values) {
    const rank = rankSubstringMatch(val.normValue, normQuery, " ");
    if (rank > 0) {
      ranked.push({ stat: val, rank });
    }
  }

  ranked.sort(
    (a, b) =>
      b.rank - a.rank ||
      b.stat.count - a.stat.count ||
      a.stat.value.length - b.stat.value.length ||
      a.stat.value.localeCompare(b.stat.value)
  );
  return ranked.slice(0, limit).map((r) => r.stat);
}

function countOccurrences(haystack: string, needle: string, maxCount = 10): number {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while (count < maxCount) {
    const found = haystack.indexOf(needle, idx);
    if (found === -1) break;
    count++;
    idx = found + needle.length;
  }
  return count;
}

/**
 * Build a readable single-line excerpt around the first match in `body`, preserving
 * original accents while returning accurate highlight ranges within the excerpt.
 *
 * When `precomputedNormBody` is supplied, finds the match offset on the precomputed
 * normalized string first and only strips Markdown / maps offsets inside a small raw
 * window around that match — avoiding full-document regex & NFD scans on large notes.
 */
export function extractSnippet(
  body: string,
  normTerms: string[],
  maxLength = 150,
  precomputedNormBody?: string
): { snippet: string; ranges: TextRange[] } {
  if (!body) {
    return { snippet: "", ranges: [] };
  }

  const validTerms = normTerms.filter((t) => t.length > 0);
  if (validTerms.length === 0) {
    const head = stripMarkdownForSnippet(body.slice(0, 420));
    if (!head) return { snippet: "", ranges: [] };
    const snippet = head.length > maxLength ? `${head.slice(0, maxLength).trimEnd()}…` : head;
    return { snippet, ranges: [] };
  }

  // Fast path: locate first match in precomputed normalized body and strip only a local window.
  if (precomputedNormBody && body.length > 600) {
    let firstNormIdx = -1;
    for (const term of validTerms) {
      const idx = precomputedNormBody.indexOf(term);
      if (idx !== -1 && (firstNormIdx === -1 || idx < firstNormIdx)) {
        firstNormIdx = idx;
      }
    }

    if (firstNormIdx === -1) {
      const head = stripMarkdownForSnippet(body.slice(0, 420));
      if (!head) return { snippet: "", ranges: [] };
      const snippet = head.length > maxLength ? `${head.slice(0, maxLength).trimEnd()}…` : head;
      return { snippet, ranges: [] };
    }

    // Approximate raw offset proportionally (NFC diff is tiny; wide window absorbs drift).
    const ratio = body.length / Math.max(1, precomputedNormBody.length);
    const approxOrig = Math.floor(firstNormIdx * ratio);
    const winStart = Math.max(0, approxOrig - 240);
    const winEnd = Math.min(body.length, approxOrig + 420);
    const compactWindow = stripMarkdownForSnippet(body.slice(winStart, winEnd));
    if (compactWindow) {
      const result = formatSnippetWindow(compactWindow, validTerms, maxLength, winStart > 0);
      if (result.ranges.length > 0) {
        return result;
      }
    }
    // Fall through to full scan only if rare NFD/markdown drift shifted match outside window.
  }

  const compact = stripMarkdownForSnippet(body);
  if (!compact) {
    return { snippet: "", ranges: [] };
  }
  return formatSnippetWindow(compact, validTerms, maxLength, false);
}

function formatSnippetWindow(
  compact: string,
  validTerms: string[],
  maxLength: number,
  windowHadPrefix: boolean
): { snippet: string; ranges: TextRange[] } {
  const { normalized, starts } = buildNormalizedWithMap(compact);
  let firstMatchIdx = -1;
  for (const term of validTerms) {
    const idx = normalized.indexOf(term);
    if (idx !== -1 && (firstMatchIdx === -1 || idx < firstMatchIdx)) {
      firstMatchIdx = idx;
    }
  }

  if (firstMatchIdx === -1) {
    const prefix = windowHadPrefix ? "…" : "";
    const snippet =
      compact.length > maxLength ? `${prefix}${compact.slice(0, maxLength).trimEnd()}…` : `${prefix}${compact}`;
    return { snippet, ranges: [] };
  }

  const origCenter = starts[firstMatchIdx] ?? 0;
  const lead = 48;
  let sliceStart = Math.max(0, origCenter - lead);
  if (sliceStart > 0) {
    const prevSpace = compact.indexOf(" ", sliceStart);
    if (prevSpace !== -1 && prevSpace - sliceStart < 18) {
      sliceStart = prevSpace + 1;
    }
  }

  let sliceEnd = Math.min(compact.length, sliceStart + maxLength);
  if (sliceEnd < compact.length) {
    const nextSpace = compact.lastIndexOf(" ", sliceEnd);
    if (nextSpace > sliceStart + 60) {
      sliceEnd = nextSpace;
    }
  }

  const prefix = windowHadPrefix || sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < compact.length ? "…" : "";
  const snippet = `${prefix}${compact.slice(sliceStart, sliceEnd).trim()}${suffix}`;
  const ranges = findHighlightRanges(snippet, validTerms);
  return { snippet, ranges };
}

function docMatchesPropertyToken(
  doc: IndexedDocument,
  propTok: PropertyToken,
  useExactKey: boolean
): { matched: MatchedProperty; score: number } | null {
  let matchedProp: MatchedProperty | null = null;
  let propScore = 0;
  const wantValue =
    propTok.hasValueSeparator && propTok.normValue.length > 0 && propTok.normValue !== "*";

  for (const prop of doc.properties) {
    const keyMatches = useExactKey
      ? prop.normKey === propTok.normKey
      : prop.normKey.includes(propTok.normKey);
    if (!keyMatches) continue;

    if (!wantValue) {
      if (prop.values.length > 0) {
        return {
          matched: { key: prop.key, value: prop.values.join(", ") },
          score: useExactKey ? 45 : 30,
        };
      }
      continue;
    }

    for (let i = 0; i < prop.normValues.length; i++) {
      const nv = prop.normValues[i];
      if (nv === propTok.normValue) {
        return { matched: { key: prop.key, value: prop.values[i] }, score: 65 };
      }
      if (nv.includes(propTok.normValue) && 50 > propScore) {
        matchedProp = { key: prop.key, value: prop.values[i] };
        propScore = 50;
      }
    }
  }

  return matchedProp ? { matched: matchedProp, score: propScore } : null;
}

/**
 * Execute a full diacritic-insensitive search across all indexed documents.
 */
export function searchDocuments(
  docs: IndexedDocument[],
  rawQuery: string,
  options: SearchOptions
): SearchOutput {
  const tokens = parseQuery(rawQuery);
  const tagTokens = tokens.filter(
    (t): t is TagToken => t.type === "tag" && t.normValue.length > 0
  );
  const propTokens = tokens.filter(
    (t): t is PropertyToken => t.type === "property" && t.normKey.length > 0
  );
  const textTokens = tokens.filter(
    (t): t is TextToken => t.type === "text" && t.normValue.length > 0
  );

  const posTagTokens = tagTokens.filter((t) => !t.negated);
  const negTagTokens = tagTokens.filter((t) => t.negated);
  const posPropTokens = propTokens.filter((t) => !t.negated);
  const negPropTokens = propTokens.filter((t) => t.negated);
  const posTextTokens = textTokens.filter((t) => !t.negated);
  const negTextTokens = textTokens.filter((t) => t.negated);

  const textTerms = posTextTokens.map((t) => t.normValue);

  const hasAnyFilter =
    tagTokens.length > 0 || propTokens.length > 0 || textTokens.length > 0;

  if (!hasAnyFilter) {
    const recent = [...docs]
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, options.limit)
      .map((doc) => ({
        doc,
        score: 0,
        snippet: extractSnippet(doc.body, [], 130, doc.normBody).snippet,
        snippetRanges: [],
        titleRanges: [],
        matchedTags: [],
        matchedProperties: [],
        matchLine: null,
        highlightTerms: [],
        isFuzzy: false,
      }));
    return { results: recent, total: docs.length, tokens, textTerms };
  }

  const knownKeys =
    options.knownNormPropertyKeys ??
    new Set(docs.flatMap((d) => d.properties.map((p) => p.normKey)));

  interface ScoredCandidate {
    doc: IndexedDocument;
    score: number;
    matchedTags: string[];
    matchedProperties: MatchedProperty[];
    highlightTerms: string[];
    isFuzzy: boolean;
  }

  const candidates: ScoredCandidate[] = [];
  const fuzzyTolerance: FuzzyTolerance =
    options.fuzzyTolerance ?? (options.fuzzySearch === false ? "off" : "strict");

  for (const doc of docs) {
    let score = 0;
    let ok = true;
    let isFuzzy = false;
    const matchedTags: string[] = [];
    const matchedProperties: MatchedProperty[] = [];
    const highlightTerms: string[] = [...textTerms];

    // 1. Positive tag filters (diacritic-insensitive substring anywhere in tag)
    for (const tagTok of posTagTokens) {
      let bestTagScore = 0;
      let matchedTag: string | null = null;

      for (let i = 0; i < doc.normTags.length; i++) {
        const nt = doc.normTags[i];
        if (nt === tagTok.normValue) {
          if (60 > bestTagScore) {
            bestTagScore = 60;
            matchedTag = doc.tags[i];
          }
        } else if (nt.startsWith(`${tagTok.normValue}/`)) {
          if (50 > bestTagScore) {
            bestTagScore = 50;
            matchedTag = doc.tags[i];
          }
        } else if (nt.includes(tagTok.normValue)) {
          if (35 > bestTagScore) {
            bestTagScore = 35;
            matchedTag = doc.tags[i];
          }
        }
      }

      if (bestTagScore === 0) {
        ok = false;
        break;
      }
      score += bestTagScore;
      if (matchedTag && !matchedTags.includes(matchedTag)) {
        matchedTags.push(matchedTag);
      }
    }
    if (!ok) continue;

    // 1b. Excluded tag filters (-#tag)
    for (const tagTok of negTagTokens) {
      if (doc.normTags.some((nt) => nt.includes(tagTok.normValue))) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    // 2. Positive property filters (@key, @key:, @key:value)
    for (const propTok of posPropTokens) {
      const useExactKey = knownKeys.has(propTok.normKey);
      const hit = docMatchesPropertyToken(doc, propTok, useExactKey);
      if (!hit) {
        ok = false;
        break;
      }
      score += hit.score;
      matchedProperties.push(hit.matched);
    }
    if (!ok) continue;

    // 2b. Excluded property filters (-@key, -@key:value)
    for (const propTok of negPropTokens) {
      const useExactKey = knownKeys.has(propTok.normKey);
      if (docMatchesPropertyToken(doc, propTok, useExactKey)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    // 3. Excluded text filters (-word, -"phrase")
    for (const negTok of negTextTokens) {
      const term = negTok.normValue;
      const hit =
        doc.normBasename.includes(term) ||
        doc.normTitle.includes(term) ||
        doc.normAliases.some((a) => a.includes(term)) ||
        doc.normPath.includes(term) ||
        doc.normTags.some((t) => t.includes(term)) ||
        doc.normBody.includes(term) ||
        (options.searchFrontmatter && doc.normAllPropsText.includes(term));
      if (hit) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    // 4. Positive full-text filters (diacritic-insensitive across title, headings, aliases, tags, props, body)
    //    with optional bounded fuzzy fallback for single-word typos.
    for (const posTok of posTextTokens) {
      const term = posTok.normValue;
      let termScore = 0;

      if (doc.normBasename === term || doc.normTitle === term) {
        termScore += 120;
      } else if (doc.normBasename.startsWith(term) || doc.normTitle.startsWith(term)) {
        termScore += 80;
      } else if (doc.normBasename.includes(term) || doc.normTitle.includes(term)) {
        termScore += 55;
      }

      if (doc.normAliases.some((a) => a.includes(term))) {
        termScore += 45;
      }

      if (doc.normHeadings1.some((h) => h.includes(term))) {
        termScore += 35;
      } else if (doc.normHeadings2.some((h) => h.includes(term))) {
        termScore += 22;
      } else if (doc.normHeadings3.some((h) => h.includes(term))) {
        termScore += 14;
      }

      if (doc.normPath.includes(term)) {
        termScore += 15;
      }

      const matchedTextTagIdx = doc.normTags.findIndex((t) => t.includes(term));
      if (matchedTextTagIdx !== -1) {
        termScore += 25;
        const tag = doc.tags[matchedTextTagIdx];
        if (!matchedTags.includes(tag)) matchedTags.push(tag);
      }

      if (options.searchFrontmatter && doc.normAllPropsText.includes(term)) {
        termScore += 20;
        for (const prop of doc.properties) {
          if (matchedProperties.length >= 3) break;
          const hitIdx = prop.normValues.findIndex((v) => v.includes(term));
          if (hitIdx !== -1) {
            const val = prop.values[hitIdx];
            if (!matchedProperties.some((mp) => mp.key === prop.key && mp.value === val)) {
              matchedProperties.push({ key: prop.key, value: val });
            }
          }
        }
      }

      const bodyHits = countOccurrences(doc.normBody, term, 12);
      if (bodyHits > 0) {
        termScore += 10 + Math.min(bodyHits, 10) * 3;
      }

      // Fuzzy fallback only for unquoted single-word terms with no exact hit.
      if (termScore === 0 && fuzzyTolerance !== "off" && !posTok.quoted && !term.includes(" ")) {
        const maxDist = maxFuzzyDistance(term.length, fuzzyTolerance);
        let fuzzyCandidates: string[] = [];
        if (maxDist > 0) {
          for (let len = term.length - maxDist; len <= term.length + maxDist; len++) {
            const bucket = doc.fuzzyByLength.get(len);
            if (bucket) {
              for (let bi = 0; bi < bucket.length; bi++) fuzzyCandidates.push(bucket[bi]);
            }
          }
        }
        const fuzzyHit =
          fuzzyCandidates.length > 0
            ? findBestFuzzyMatch(term, fuzzyCandidates, fuzzyTolerance)
            : null;
        if (fuzzyHit) {
          isFuzzy = true;
          const fw = fuzzyHit.word;
          const distPenalty = fuzzyHit.distance === 1 ? 0.65 : 0.45;
          if (doc.normBasename.includes(fw) || doc.normTitle.includes(fw)) {
            termScore += Math.round(50 * distPenalty);
          } else if (doc.normAliases.some((a) => a.includes(fw))) {
            termScore += Math.round(35 * distPenalty);
          } else if (doc.normHeadings1.some((h) => h.includes(fw))) {
            termScore += Math.round(28 * distPenalty);
          } else if (doc.normHeadings2.some((h) => h.includes(fw))) {
            termScore += Math.round(20 * distPenalty);
          } else if (doc.normHeadings3.some((h) => h.includes(fw))) {
            termScore += Math.round(14 * distPenalty);
          } else if (doc.normTags.some((t) => t.includes(fw))) {
            const idx = doc.normTags.findIndex((t) => t.includes(fw));
            if (idx !== -1 && !matchedTags.includes(doc.tags[idx])) {
              matchedTags.push(doc.tags[idx]);
            }
            termScore += Math.round(20 * distPenalty);
          } else if (options.searchFrontmatter && doc.normAllPropsText.includes(fw)) {
            for (const prop of doc.properties) {
              if (matchedProperties.length >= 3) break;
              const hitIdx = prop.normValues.findIndex((v) => v.includes(fw));
              if (hitIdx !== -1) {
                const val = prop.values[hitIdx];
                if (!matchedProperties.some((mp) => mp.key === prop.key && mp.value === val)) {
                  matchedProperties.push({ key: prop.key, value: val });
                }
              }
            }
            termScore += Math.round(16 * distPenalty);
          } else {
            termScore += Math.round(12 * distPenalty);
          }
          if (!highlightTerms.includes(fw)) {
            highlightTerms.push(fw);
          }
        }
      }

      if (termScore === 0) {
        ok = false;
        break;
      }
      score += termScore;
    }
    if (!ok) continue;

    // Slight recency tie-breaker (bounded so relevance dominates)
    const recencyBoost = Math.max(0, Math.min(5, doc.mtime / 1e13));
    score += recencyBoost;

    candidates.push({
      doc,
      score,
      matchedTags,
      matchedProperties,
      highlightTerms,
      isFuzzy,
    });
  }

  // Sort and slice FIRST so snippets & highlight ranges are computed only for visible results.
  candidates.sort((a, b) => b.score - a.score || b.doc.mtime - a.doc.mtime);
  const topCandidates = candidates.slice(0, options.limit);

  const results: SearchResult[] = topCandidates.map((c) => {
    const displayTitle = c.doc.title || c.doc.basename;
    const titleRanges = findHighlightRanges(displayTitle, c.highlightTerms);
    const { snippet, ranges: snippetRanges } = extractSnippet(
      c.doc.body,
      c.highlightTerms,
      150,
      c.doc.normBody
    );
    return {
      doc: c.doc,
      score: c.score,
      snippet,
      snippetRanges,
      titleRanges,
      matchedTags: c.matchedTags,
      matchedProperties: c.matchedProperties,
      matchLine: null, // Computed lazily when opening the note
      highlightTerms: c.highlightTerms,
      isFuzzy: c.isFuzzy,
    };
  });

  return {
    results,
    total: candidates.length,
    tokens,
    textTerms,
  };
}

/**
 * Search inside a single note line by line (diacritic-insensitive, supports
 * quoted phrases, `-exclude`, and optional fuzzy fallback).
 * When the query is empty, returns the note's headings as a quick outline.
 */
export function searchLinesInFile(
  content: string,
  rawQuery: string,
  options: InFileSearchOptions = {}
): InFileSearchOutput {
  const limit = options.limit ?? 150;
  const fuzzyTolerance: FuzzyTolerance =
    options.fuzzyTolerance ?? (options.fuzzySearch === false ? "off" : "strict");
  const lines = content.split(/\r?\n/);

  const tokens = parseQuery(rawQuery);
  const textTokens = tokens.filter(
    (t): t is TextToken => t.type === "text" && t.normValue.length > 0
  );
  const posTokens = textTokens.filter((t) => !t.negated);
  const negTokens = textTokens.filter((t) => t.negated);

  if (posTokens.length === 0 && negTokens.length === 0) {
    const headings: InFileSearchResult[] = [];
    for (let i = 0; i < lines.length; i++) {
      const m = /^(#{1,6})\s+(.+)$/.exec(lines[i]);
      if (m) {
        headings.push({
          line: i,
          text: m[2].trim(),
          ranges: [],
          score: 100 - m[1].length,
          isHeading: true,
          headingLevel: m[1].length,
          isFuzzy: false,
        });
      }
    }
    if (headings.length > 0) {
      return {
        results: headings.slice(0, limit),
        total: headings.length,
        isOutline: true,
      };
    }

    const preview: InFileSearchResult[] = [];
    for (let i = 0; i < lines.length && preview.length < limit; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      preview.push({
        line: i,
        text: trimmed,
        ranges: [],
        score: 0,
        isHeading: false,
        headingLevel: 0,
        isFuzzy: false,
      });
    }
    return { results: preview, total: preview.length, isOutline: true };
  }

  const exactResults: InFileSearchResult[] = [];
  const fuzzyResults: InFileSearchResult[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine.trim()) continue;
    const normLine = normalizeText(rawLine);

    if (negTokens.some((t) => normLine.includes(t.normValue))) {
      continue;
    }

    const headingMatch = /^(#{1,6})\s+/.exec(rawLine);
    const headingLevel = headingMatch ? headingMatch[1].length : 0;
    const isHeading = headingLevel > 0;

    if (posTokens.length === 0) {
      exactResults.push({
        line: i,
        text: rawLine.trim(),
        ranges: [],
        score: isHeading ? 10 : 1,
        isHeading,
        headingLevel,
        isFuzzy: false,
      });
      continue;
    }

    let allExact = true;
    const matchedTerms: string[] = [];
    let isFuzzyLine = false;
    let fuzzyWordsForLine: string[] | null = null;
    let score = 0;

    for (const tok of posTokens) {
      if (normLine.includes(tok.normValue)) {
        matchedTerms.push(tok.normValue);
        score += 40 + (isHeading ? Math.max(5, 25 - headingLevel * 4) : 0);
        continue;
      }

      allExact = false;
      if (fuzzyTolerance === "off" || tok.quoted || tok.normValue.includes(" ")) {
        score = -1;
        break;
      }

      if (!fuzzyWordsForLine) {
        fuzzyWordsForLine = extractFuzzyWords(normLine);
      }
      const fuzzyHit = findBestFuzzyMatch(tok.normValue, fuzzyWordsForLine, fuzzyTolerance);
      if (!fuzzyHit) {
        score = -1;
        break;
      }
      isFuzzyLine = true;
      matchedTerms.push(fuzzyHit.word);
      score += fuzzyHit.distance === 1 ? 20 : 12;
      if (isHeading) score += 6;
    }

    if (score < 0) continue;

    const trimmed = rawLine.trim();
    const result: InFileSearchResult = {
      line: i,
      text: trimmed,
      ranges: findHighlightRanges(trimmed, matchedTerms),
      score,
      isHeading,
      headingLevel,
      isFuzzy: isFuzzyLine,
    };

    if (allExact) {
      exactResults.push(result);
    } else {
      fuzzyResults.push(result);
    }
  }

  // Keep exact matches in document order, followed by fuzzy matches ordered by score.
  fuzzyResults.sort((a, b) => b.score - a.score || a.line - b.line);
  const combined = [...exactResults, ...fuzzyResults];
  return {
    results: combined.slice(0, limit),
    total: combined.length,
    isOutline: false,
  };
}
