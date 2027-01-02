import { normalizeText } from "./normalize";

/**
 * Add a query to search history (newest first), deduplicating diacritic- and
 * case-insensitively and capping at `maxItems`.
 */
export function addHistoryEntry(
  history: string[],
  rawQuery: string,
  maxItems: number
): string[] {
  const trimmed = rawQuery.trim();
  if (!trimmed || maxItems <= 0) {
    return maxItems <= 0 ? [] : [...history];
  }
  const norm = normalizeText(trimmed);
  const filtered = history.filter((item) => normalizeText(item.trim()) !== norm);
  return [trimmed, ...filtered].slice(0, maxItems);
}

/**
 * Remove a specific entry from search history (case- and diacritic-insensitive).
 */
export function removeHistoryEntry(history: string[], target: string): string[] {
  const norm = normalizeText(target.trim());
  return history.filter((item) => normalizeText(item.trim()) !== norm);
}

export interface HistoryStepState {
  index: number; // -1 means draft mode (not browsing history)
  draft: string;
  query: string;
}

/**
 * Cycle through search history using Alt+Up ("older") / Alt+Down ("newer").
 * Preserves the user's in-progress draft when stepping out and back in.
 */
export function stepHistory(
  history: string[],
  currentIndex: number,
  currentDraft: string,
  currentInput: string,
  direction: "older" | "newer"
): HistoryStepState {
  if (history.length === 0) {
    return { index: -1, draft: currentDraft, query: currentInput };
  }

  if (direction === "older") {
    if (currentIndex === -1) {
      return { index: 0, draft: currentInput, query: history[0] };
    }
    const nextIdx = Math.min(currentIndex + 1, history.length - 1);
    return { index: nextIdx, draft: currentDraft, query: history[nextIdx] };
  }

  // direction === "newer"
  if (currentIndex === -1) {
    return { index: -1, draft: currentDraft, query: currentInput };
  }
  if (currentIndex === 0) {
    return { index: -1, draft: "", query: currentDraft };
  }
  const nextIdx = currentIndex - 1;
  return { index: nextIdx, draft: currentDraft, query: history[nextIdx] };
}
