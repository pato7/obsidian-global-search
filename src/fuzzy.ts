export type FuzzyTolerance = "off" | "strict" | "balanced" | "loose";

const WORD_TOKEN_REGEX = /[\p{L}\p{N}]+/gu;
const URL_REGEX = /\b(?:https?:\/\/|www\.)[^\s<>()"'\]]+/gi;

/**
 * Maximum allowed edit distance for typo-tolerant matching based on the
 * selected tolerance preset.
 * - "off": disabled
 * - "strict" (default): <=4 -> 0, 5..8 -> 1, 9+ -> 2 (avoids nike <-> bike)
 * - "balanced": <=4 -> 0, 5..6 -> 1, 7+ -> 2
 * - "loose": <=3 -> 0, 4..6 -> 1, 7+ -> 2
 */
export function maxFuzzyDistance(
  termLength: number,
  tolerance: FuzzyTolerance = "strict"
): number {
  if (tolerance === "off") return 0;
  if (tolerance === "loose") {
    if (termLength < 4) return 0;
    if (termLength <= 6) return 1;
    return 2;
  }
  if (tolerance === "balanced") {
    if (termLength <= 4) return 0;
    if (termLength <= 6) return 1;
    return 2;
  }
  // strict
  if (termLength <= 4) return 0;
  if (termLength <= 8) return 1;
  return 2;
}

/**
 * Extract unique normalized word tokens (length >= 3) for fuzzy lookup,
 * ignoring URLs so link path fragments never trigger false fuzzy hits.
 */
export function extractFuzzyWords(normalizedText: string): string[] {
  if (!normalizedText) return [];
  const withoutUrls = normalizedText.replace(URL_REGEX, " ");
  const words = new Set<string>();
  const matches = withoutUrls.match(WORD_TOKEN_REGEX);
  if (!matches) return [];
  for (const w of matches) {
    if (w.length >= 3) {
      words.add(w);
    }
  }
  return Array.from(words);
}

/**
 * Bounded Optimal String Alignment (Damerau-Levenshtein) distance with
 * length-difference and row-minimum early exits.
 * Returns `maxDist + 1` if distance exceeds `maxDist`.
 */
export function boundedDamerauLevenshtein(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (maxDist <= 0) return maxDist + 1;

  // Keep three rolling rows for transposition checks without 2D allocation.
  let prevPrev = new Array<number>(lenB + 1).fill(0);
  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);

  for (let j = 0; j <= lenB; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = i;
    const chA = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j++) {
      const chB = b.charCodeAt(j - 1);
      const cost = chA === chB ? 0 : 1;

      let best = prev[j] + 1; // deletion
      const ins = curr[j - 1] + 1; // insertion
      if (ins < best) best = ins;
      const sub = prev[j - 1] + cost; // substitution
      if (sub < best) best = sub;

      // Adjacent transposition
      if (
        i > 1 &&
        j > 1 &&
        chA === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === chB
      ) {
        const trans = prevPrev[j - 2] + 1;
        if (trans < best) best = trans;
      }

      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }

    if (rowMin > maxDist) return maxDist + 1;

    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lenB];
}

export interface FuzzyMatchResult {
  word: string;
  distance: number;
}

/**
 * Find the closest fuzzy word match in `candidates` within `maxFuzzyDistance(normTerm.length)`.
 * Returns null if no candidate matches within the allowed edit distance.
 */
export function findBestFuzzyMatch(
  normTerm: string,
  candidates: string[],
  tolerance: FuzzyTolerance = "strict"
): FuzzyMatchResult | null {
  const maxDist = maxFuzzyDistance(normTerm.length, tolerance);
  if (maxDist === 0 || candidates.length === 0) return null;

  let bestWord: string | null = null;
  let bestDist = maxDist + 1;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (Math.abs(candidate.length - normTerm.length) > maxDist) continue;
    // Skip exact matches; callers handle exact/substring matching first.
    if (candidate === normTerm) {
      return { word: candidate, distance: 0 };
    }
    // Tighter bound once we already found a candidate.
    const limit = bestDist - 1;
    if (limit <= 0) break;
    const dist = boundedDamerauLevenshtein(normTerm, candidate, limit);
    if (dist < bestDist) {
      bestDist = dist;
      bestWord = candidate;
      if (bestDist === 1) {
        // Keep scanning only? Distance 1 is already minimal non-exact match.
        return { word: bestWord, distance: 1 };
      }
    }
  }

  return bestWord ? { word: bestWord, distance: bestDist } : null;
}
