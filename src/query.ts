import { normalizeText } from "./normalize";

export interface TextToken {
  type: "text";
  raw: string;
  value: string;
  normValue: string;
  quoted: boolean;
  negated: boolean;
  start: number;
  end: number;
}

export interface TagToken {
  type: "tag";
  raw: string;
  value: string;
  normValue: string;
  negated: boolean;
  start: number;
  end: number;
}

export interface PropertyToken {
  type: "property";
  raw: string;
  key: string;
  normKey: string;
  hasValueSeparator: boolean;
  separatorIndex: number;
  value: string;
  normValue: string;
  quotedValue: boolean;
  negated: boolean;
  start: number;
  end: number;
}

export type QueryToken = TextToken | TagToken | PropertyToken;

export type ActiveAutocompleteKind = "tag" | "property-key" | "property-value" | "text";

export interface ActiveTokenInfo {
  kind: ActiveAutocompleteKind;
  token: QueryToken;
  query: string;
  propertyKey?: string;
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function readQuotedSegment(input: string, startQuoteIdx: number): { value: string; end: number } {
  let value = "";
  let i = startQuoteIdx + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "\\" && i + 1 < input.length) {
      value += input[i + 1];
      i += 2;
      continue;
    }
    if (ch === '"') {
      return { value, end: i + 1 };
    }
    value += ch;
    i++;
  }
  // Unclosed quote extends to end so live typing still filters & autocompletes.
  return { value, end: input.length };
}

/**
 * Parse a search query into typed tokens while preserving exact character spans.
 * Supported syntax:
 *   - plain word or "quoted phrase"
 *   - #tag or #parent/child
 *   - @property, @property:value, @property:"multi word", @property=value
 *   - leading '-' negates any token: -word, -"phrase", -#tag, -@property, -@property:value
 */
export function parseQuery(input: string): QueryToken[] {
  const tokens: QueryToken[] = [];
  let i = 0;

  while (i < input.length) {
    while (i < input.length && isWhitespace(input[i])) i++;
    if (i >= input.length) break;

    const start = i;
    let negated = false;
    if (input[i] === "-" && i + 1 < input.length && !isWhitespace(input[i + 1])) {
      negated = true;
      i++;
    }
    const ch = input[i];

    // Tag token: #... or -#...
    if (ch === "#") {
      i++;
      while (i < input.length && !isWhitespace(input[i])) i++;
      const raw = input.slice(start, i);
      const value = input.slice(start + (negated ? 2 : 1), i);
      tokens.push({
        type: "tag",
        raw,
        value,
        normValue: normalizeText(value),
        negated,
        start,
        end: i,
      });
      continue;
    }

    // Property token: @key, @key:value, @key:"quoted value", @key=value (or negated with '-')
    if (ch === "@") {
      i++;
      const keyStart = i;
      while (i < input.length && !isWhitespace(input[i]) && input[i] !== ":" && input[i] !== "=") {
        i++;
      }
      const key = input.slice(keyStart, i);

      if (i < input.length && (input[i] === ":" || input[i] === "=")) {
        const separatorIndex = i;
        i++;
        let value = "";
        let quotedValue = false;
        if (i < input.length && input[i] === '"') {
          quotedValue = true;
          const quoted = readQuotedSegment(input, i);
          value = quoted.value;
          i = quoted.end;
        } else {
          const valStart = i;
          while (i < input.length && !isWhitespace(input[i])) i++;
          value = input.slice(valStart, i);
        }
        const raw = input.slice(start, i);
        tokens.push({
          type: "property",
          raw,
          key,
          normKey: normalizeText(key),
          hasValueSeparator: true,
          separatorIndex,
          value,
          normValue: normalizeText(value),
          quotedValue,
          negated,
          start,
          end: i,
        });
      } else {
        const raw = input.slice(start, i);
        tokens.push({
          type: "property",
          raw,
          key,
          normKey: normalizeText(key),
          hasValueSeparator: false,
          separatorIndex: -1,
          value: "",
          normValue: "",
          quotedValue: false,
          negated,
          start,
          end: i,
        });
      }
      continue;
    }

    // Quoted phrase: "..." or -"..."
    if (ch === '"') {
      const quoted = readQuotedSegment(input, i);
      i = quoted.end;
      const raw = input.slice(start, i);
      tokens.push({
        type: "text",
        raw,
        value: quoted.value,
        normValue: normalizeText(quoted.value),
        quoted: true,
        negated,
        start,
        end: i,
      });
      continue;
    }

    // Plain word or -word
    const wordStart = i;
    while (i < input.length && !isWhitespace(input[i])) i++;
    const raw = input.slice(start, i);
    const value = input.slice(wordStart, i);
    tokens.push({
      type: "text",
      raw,
      value,
      normValue: normalizeText(value),
      quoted: false,
      negated,
      start,
      end: i,
    });
  }

  return tokens;
}

/**
 * Determine which token the cursor is currently inside for autocomplete purposes.
 */
export function getActiveToken(input: string, cursorPos: number): ActiveTokenInfo | null {
  const clamped = Math.max(0, Math.min(cursorPos, input.length));
  const tokens = parseQuery(input);

  for (const token of tokens) {
    if (clamped >= token.start && clamped <= token.end) {
      if (token.type === "tag") {
        return { kind: "tag", token, query: token.value };
      }
      if (token.type === "property") {
        if (token.hasValueSeparator && clamped > token.separatorIndex) {
          return {
            kind: "property-value",
            token,
            query: token.value,
            propertyKey: token.key,
          };
        }
        return {
          kind: "property-key",
          token,
          query: token.key,
        };
      }
      return { kind: "text", token, query: token.value };
    }
  }

  return null;
}

/**
 * Replace a token span in the raw query with `replacement` and return the new query and cursor.
 */
export function applyTokenReplacement(
  input: string,
  token: QueryToken,
  replacement: string,
  appendSpace: boolean
): { query: string; cursor: number } {
  const before = input.slice(0, token.start);
  const after = input.slice(token.end);
  const needsSpace = appendSpace && (after.length === 0 || !isWhitespace(after[0]));
  const inserted = needsSpace ? `${replacement} ` : replacement;
  const query = `${before}${inserted}${after}`;
  const cursor = before.length + inserted.length;
  return { query, cursor };
}

/**
 * Format a property value for insertion into a query token, quoting when needed.
 */
export function formatPropertyValueToken(key: string, value: string, negated = false): string {
  const prefix = negated ? "-" : "";
  const needsQuotes = /\s|["\\]/.test(value);
  if (!needsQuotes) {
    return `${prefix}@${key}:${value}`;
  }
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `${prefix}@${key}:"${escaped}"`;
}
