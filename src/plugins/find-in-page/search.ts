export const MAX_FIND_MATCHES = 2000;

export type FindInPageOptions = {
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
};

export type FindMatchSpan = {
  readonly start: number;
  readonly end: number;
};

export type FindTextResult = {
  readonly matches: readonly FindMatchSpan[];
  readonly truncated: boolean;
};

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;
const REGEXP_SPECIAL_RE = /[.*+?^${}()|[\]\\]/g;

function escapeRegExp(value: string): string {
  return value.replace(REGEXP_SPECIAL_RE, "\\$&");
}

function codePointAtIndex(text: string, index: number): string {
  if (index < 0 || index >= text.length) return "";
  const cp = text.codePointAt(index);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

function codePointBeforeIndex(text: string, index: number): string {
  if (index <= 0 || index > text.length) return "";
  const lastUnit = text.charCodeAt(index - 1);
  if (lastUnit >= 0xdc00 && lastUnit <= 0xdfff && index >= 2) {
    const leadUnit = text.charCodeAt(index - 2);
    if (leadUnit >= 0xd800 && leadUnit <= 0xdbff) {
      return text.slice(index - 2, index);
    }
  }
  return text[index - 1];
}

function isWordCharacter(char: string): boolean {
  return Boolean(char) && WORD_CHAR_RE.test(char);
}

function satisfiesWholeWordBoundaries(text: string, start: number, end: number): boolean {
  const firstChar = codePointAtIndex(text, start);
  const lastChar = codePointBeforeIndex(text, end);

  if (isWordCharacter(firstChar)) {
    const previousChar = codePointBeforeIndex(text, start);
    if (isWordCharacter(previousChar)) return false;
  }

  if (isWordCharacter(lastChar)) {
    const nextChar = codePointAtIndex(text, end);
    if (isWordCharacter(nextChar)) return false;
  }

  return true;
}

/**
 * Normalizes a find query to align with `createTextIndex()` whitespace folding
 * and NFC normalization while ignoring whitespace-only queries.
 */
export function normalizeFindQuery(query: string): string {
  if (!query) return "";
  const normalized = query.normalize("NFC").replace(/\s+/g, " ");
  return normalized.trim() ? normalized : "";
}

/**
 * Finds non-overlapping occurrences of `query` inside `text`, supporting
 * case-sensitive matching (`matchCase`) and Unicode-aware whole-word matching
 * (`wholeWord`).
 */
export function findTextMatches(
  text: string,
  query: string,
  options: FindInPageOptions,
  maxMatches = MAX_FIND_MATCHES,
): FindTextResult {
  const normalizedQuery = normalizeFindQuery(query);
  if (!text || !normalizedQuery || maxMatches <= 0) {
    return { matches: [], truncated: false };
  }

  const flags = options.matchCase ? "gu" : "giu";
  const pattern = new RegExp(escapeRegExp(normalizedQuery), flags);
  const matches: FindMatchSpan[] = [];
  let truncated = false;

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const length = match[0].length;
    if (length === 0) {
      pattern.lastIndex += 1;
      continue;
    }

    const start = match.index;
    const end = start + length;

    if (options.wholeWord && !satisfiesWholeWordBoundaries(text, start, end)) {
      continue;
    }

    if (matches.length >= maxMatches) {
      truncated = true;
      break;
    }

    matches.push({ start, end });
  }

  return { matches, truncated };
}
