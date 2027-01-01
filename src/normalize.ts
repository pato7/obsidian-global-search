export interface TextRange {
  start: number;
  end: number;
}

export interface NormalizedMap {
  normalized: string;
  starts: number[];
  ends: number[];
}

const DIACRITIC_REGEX = /\p{Diacritic}/gu;

/**
 * Strip diacritics and fold case for locale-independent matching.
 * e.g. "Čierna bunda — topánky" -> "cierna bunda — topanky"
 */
export function normalizeText(input: string): string {
  return input.normalize("NFD").replace(DIACRITIC_REGEX, "").toLowerCase();
}

/**
 * Normalize text while keeping a mapping from each normalized code unit back to
 * its original UTF-16 span so highlights never drift on accented characters
 * (NFC or NFD) or multi-character case-folding.
 */
export function buildNormalizedWithMap(input: string): NormalizedMap {
  let normalized = "";
  const starts: number[] = [];
  const ends: number[] = [];

  for (let i = 0; i < input.length; ) {
    const codePoint = input.codePointAt(i);
    if (codePoint === undefined) break;
    const charLen = codePoint > 0xffff ? 2 : 1;
    const start = i;
    const end = i + charLen;
    const rawChar = input.slice(start, end);
    const normChar = normalizeText(rawChar);

    if (normChar.length === 0) {
      // Standalone combining mark (NFD input): attach it to the previous glyph span.
      if (ends.length > 0 && ends[ends.length - 1] === start) {
        const prevEnd = ends[ends.length - 1];
        for (let k = ends.length - 1; k >= 0 && ends[k] === prevEnd; k--) {
          ends[k] = end;
        }
      }
    } else {
      normalized += normChar;
      for (let j = 0; j < normChar.length; j++) {
        starts.push(start);
        ends.push(end);
      }
    }

    i = end;
  }

  return { normalized, starts, ends };
}

/**
 * Find all non-overlapping merged ranges in `original` matching any of the
 * normalized query terms (diacritic- and case-insensitive).
 */
export function findHighlightRanges(original: string, normalizedTerms: string[]): TextRange[] {
  const uniqueTerms = Array.from(
    new Set(normalizedTerms.map((t) => normalizeText(t)).filter((t) => t.length > 0))
  );
  if (!original || uniqueTerms.length === 0) {
    return [];
  }

  const { normalized, starts, ends } = buildNormalizedWithMap(original);
  const rawRanges: TextRange[] = [];

  for (const term of uniqueTerms) {
    let fromIndex = 0;
    while (fromIndex < normalized.length) {
      const idx = normalized.indexOf(term, fromIndex);
      if (idx === -1) break;
      const rangeStart = starts[idx];
      const rangeEnd = ends[idx + term.length - 1];
      if (rangeStart !== undefined && rangeEnd !== undefined && rangeEnd > rangeStart) {
        rawRanges.push({ start: rangeStart, end: rangeEnd });
      }
      fromIndex = idx + term.length;
    }
  }

  if (rawRanges.length === 0) return [];

  rawRanges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: TextRange[] = [rawRanges[0]];
  for (let i = 1; i < rawRanges.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = rawRanges[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }

  return merged;
}
