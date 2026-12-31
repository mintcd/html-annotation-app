export const TEXT_ANCHOR_CONTEXT_LENGTH = 48; // Maximum number of characters to store in prefix/suffix for context verification
export const INVISIBLE_TEXT_RE = /[\u00ad\u200b\u200c\u2060\ufeff]/gu;

const CONTEXT_WINDOW_SLACK = 8;
const MIN_FUZZY_QUOTE_LENGTH = 24;
const MAX_FUZZY_EDIT_RATIO = 0.12;
const MAX_FUZZY_EDITS_CAP = 32;
const MIN_FUZZY_SIMILARITY = 0.88;
const MAX_SEED_HITS = 200;

export type TextAnchorMatch = {
  readonly start: number;
  readonly end: number;
  readonly matchType: 'exact' | 'fuzzy';
};

export function normalizeAnchorText(value: string): string {
  return value
    .normalize('NFC')
    .replace(INVISIBLE_TEXT_RE, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function normalizeAnchorContext(value: string): string {
  return value
    .normalize('NFC')
    .replace(INVISIBLE_TEXT_RE, '')
    .replace(/\s+/gu, ' ');
}

export function createTextAnchorModel(text: string, start: number, end: number): TextAnchor {
  return {
    version: 1,
    start,
    end,
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - TEXT_ANCHOR_CONTEXT_LENGTH), start),
    suffix: text.slice(end, end + TEXT_ANCHOR_CONTEXT_LENGTH),
  };
}

/**
 * Boundary-anchored alignment score between `expected` (length <= 48) and a
 * `candidate` window extracted next to a quote occurrence.
 *
 * Uses match = +1, mismatch = -1, gap = -1 anchored at the quote boundary and
 * returns `max_{i, j} dp[i][j]`. This gives:
 * - Exact contiguous agreement: full score `expected.length`.
 * - A 1-3 character edit/footnote near the boundary: preserves almost the
 *   entire remaining context window instead of collapsing to 0.
 * - Unrelated text: strong negative drift keeps noise near 0.
 */
export function scoreBoundaryContext(
  candidate: string,
  expected: string,
  fromEnd: boolean,
): number {
  const m = expected.length;
  const n = candidate.length;
  if (m === 0 || n === 0) return 0;

  if (fromEnd) {
    if (n >= m && candidate.endsWith(expected)) return m;
  } else if (n >= m && candidate.startsWith(expected)) {
    return m;
  }

  const maxN = Math.min(n, m + CONTEXT_WINDOW_SLACK);
  let prev = new Int16Array(maxN + 1);
  let curr = new Int16Array(maxN + 1);
  for (let j = 0; j <= maxN; j++) prev[j] = -j;

  let best = 0;
  for (let i = 1; i <= m; i++) {
    const expCode = fromEnd
      ? expected.charCodeAt(m - i)
      : expected.charCodeAt(i - 1);
    curr[0] = -i;
    for (let j = 1; j <= maxN; j++) {
      const candCode = fromEnd
        ? candidate.charCodeAt(n - j)
        : candidate.charCodeAt(j - 1);
      const diag = prev[j - 1] + (expCode === candCode ? 1 : -1);
      const up = prev[j] - 1;
      const left = curr[j - 1] - 1;
      const value = diag >= up ? (diag >= left ? diag : left) : (up >= left ? up : left);
      curr[j] = value;
      if (value > best) best = value;
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return best;
}

export function findOccurrences(text: string, exact: string): number[] {
  const starts: number[] = [];
  for (let start = text.indexOf(exact); start !== -1; start = text.indexOf(exact, start + 1)) {
    starts.push(start);
  }
  return starts;
}

function hasReliablePositionHint(anchor: TextAnchor | undefined, normalizedPrefix: string): boolean {
  if (!anchor || anchor.transientOffsets) return false;
  if (!Number.isInteger(anchor.start) || anchor.start < 0) return false;
  if (anchor.start === 0 && normalizedPrefix.length > 0) return false;
  return true;
}

function boundedEditDistance(left: string, right: string, maxEdits: number): number {
  const m = left.length;
  const n = right.length;
  if (Math.abs(m - n) > maxEdits) return maxEdits + 1;
  if (left === right) return 0;

  const inf = maxEdits + 1;
  let prev = new Int16Array(n + 1);
  let curr = new Int16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j <= maxEdits ? j : inf;

  for (let i = 1; i <= m; i++) {
    const lo = Math.max(1, i - maxEdits);
    const hi = Math.min(n, i + maxEdits);
    curr[0] = i <= maxEdits ? i : inf;
    if (lo > 1) curr[lo - 1] = inf;
    if (hi < n) curr[hi + 1] = inf;

    let rowMin = curr[0];
    const leftCode = left.charCodeAt(i - 1);
    for (let j = lo; j <= hi; j++) {
      const cost = leftCode === right.charCodeAt(j - 1) ? 0 : 1;
      const diag = prev[j - 1] + cost;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const value = diag <= del ? (diag <= ins ? diag : ins) : (del <= ins ? del : ins);
      curr[j] = value;
      if (value < rowMin) rowMin = value;
    }

    if (rowMin > maxEdits) return inf;
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[n];
}

function refineStartBoundary(
  text: string,
  approxStart: number,
  exactHead: string,
  prefix: string,
  slack: number,
): number {
  const minStart = Math.max(0, approxStart - slack);
  const maxStart = Math.min(text.length, approxStart + slack);

  const exactHit = text.indexOf(exactHead, minStart);
  if (exactHit !== -1 && exactHit <= maxStart) return exactHit;

  const prefixTail = prefix.slice(-Math.min(16, prefix.length));
  if (prefixTail.length >= 6) {
    const prefixHit = text.indexOf(prefixTail, Math.max(0, minStart - prefixTail.length));
    if (prefixHit !== -1) {
      const candidate = prefixHit + prefixTail.length;
      if (candidate >= minStart && candidate <= maxStart) return candidate;
    }
  }

  let bestPos = Math.max(0, Math.min(text.length, approxStart));
  let bestScore = -Infinity;
  for (let pos = minStart; pos <= maxStart; pos++) {
    const headScore = scoreBoundaryContext(
      text.slice(pos, pos + exactHead.length + 4),
      exactHead,
      false,
    );
    const prefixScore = prefixTail
      ? scoreBoundaryContext(text.slice(Math.max(0, pos - prefixTail.length - 4), pos), prefixTail, true)
      : 0;
    const score = headScore + prefixScore;
    if (score > bestScore) {
      bestScore = score;
      bestPos = pos;
    }
  }
  return bestPos;
}

function refineEndBoundary(
  text: string,
  approxEnd: number,
  minEnd: number,
  exactTail: string,
  suffix: string,
  slack: number,
): number {
  const lo = Math.max(minEnd, approxEnd - slack);
  const hi = Math.min(text.length, approxEnd + slack);

  const searchFrom = Math.max(0, lo - exactTail.length);
  const exactHit = text.indexOf(exactTail, searchFrom);
  if (exactHit !== -1) {
    const candidate = exactHit + exactTail.length;
    if (candidate >= lo && candidate <= hi) return candidate;
  }

  const suffixHead = suffix.slice(0, Math.min(16, suffix.length));
  if (suffixHead.length >= 6) {
    const suffixHit = text.indexOf(suffixHead, lo);
    if (suffixHit !== -1 && suffixHit <= hi) return suffixHit;
  }

  let bestPos = Math.max(minEnd, Math.min(text.length, approxEnd));
  let bestScore = -Infinity;
  for (let pos = lo; pos <= hi; pos++) {
    const tailScore = scoreBoundaryContext(
      text.slice(Math.max(0, pos - exactTail.length - 4), pos),
      exactTail,
      true,
    );
    const suffixScore = suffixHead
      ? scoreBoundaryContext(text.slice(pos, pos + suffixHead.length + 4), suffixHead, false)
      : 0;
    const score = tailScore + suffixScore;
    if (score > bestScore) {
      bestScore = score;
      bestPos = pos;
    }
  }
  return bestPos;
}

function findFuzzyAnchorRange(
  text: string,
  exact: string,
  prefix: string,
  suffix: string,
  anchor: TextAnchor | undefined,
  hasPositionHint: boolean,
): TextAnchorMatch | null {
  if (exact.length < MIN_FUZZY_QUOTE_LENGTH) return null;

  const maxEdits = Math.min(
    MAX_FUZZY_EDITS_CAP,
    Math.max(2, Math.floor(exact.length * MAX_FUZZY_EDIT_RATIO)),
  );
  const seedLen = Math.min(20, Math.max(8, Math.floor(exact.length / 4)));
  const seeds: Array<{ needle: string; offset: number }> = [
    { needle: exact.slice(0, seedLen), offset: 0 },
    { needle: exact.slice(exact.length - seedLen), offset: exact.length - seedLen },
  ];
  if (exact.length >= seedLen * 3) {
    const mid1 = Math.floor(exact.length / 3);
    const mid2 = Math.floor((exact.length * 2) / 3) - Math.floor(seedLen / 2);
    seeds.push({ needle: exact.slice(mid1, mid1 + seedLen), offset: mid1 });
    if (mid2 > mid1 + seedLen / 2 && mid2 + seedLen < exact.length) {
      seeds.push({ needle: exact.slice(mid2, mid2 + seedLen), offset: mid2 });
    }
  }

  const rawStarts: number[] = [];
  for (const { needle, offset } of seeds) {
    if (!needle) continue;
    let count = 0;
    for (let pos = text.indexOf(needle); pos !== -1; pos = text.indexOf(needle, pos + 1)) {
      count++;
      if (count > MAX_SEED_HITS) break;
      rawStarts.push(Math.max(0, pos - offset));
    }
  }
  if (rawStarts.length === 0) return null;

  rawStarts.sort((a, b) => a - b);
  const candidateStarts: number[] = [];
  for (const start of rawStarts) {
    const prev = candidateStarts[candidateStarts.length - 1];
    if (prev === undefined || start - prev > maxEdits) {
      candidateStarts.push(start);
    }
  }

  const edgeLen = Math.min(20, Math.max(8, Math.floor(exact.length / 4)));
  const exactHead = exact.slice(0, edgeLen);
  const exactTail = exact.slice(exact.length - edgeLen);
  const requiredContext = Math.min(8, prefix.length + suffix.length);

  type FuzzyCandidate = {
    start: number;
    end: number;
    edits: number;
    similarity: number;
    context: number;
    distance: number;
  };
  const candidates: FuzzyCandidate[] = [];

  for (const approxStart of candidateStarts) {
    const start = refineStartBoundary(text, approxStart, exactHead, prefix, maxEdits);
    const end = refineEndBoundary(text, start + exact.length, start + 1, exactTail, suffix, maxEdits);
    if (end <= start) continue;

    const slice = text.slice(start, end);
    const edits = boundedEditDistance(exact, slice, maxEdits);
    if (edits > maxEdits) continue;

    const similarity = 1 - edits / Math.max(exact.length, slice.length);
    if (similarity < MIN_FUZZY_SIMILARITY) continue;

    const candPrefix = text.slice(Math.max(0, start - prefix.length - CONTEXT_WINDOW_SLACK), start);
    const candSuffix = text.slice(end, end + suffix.length + CONTEXT_WINDOW_SLACK);
    const context = scoreBoundaryContext(candPrefix, prefix, true)
      + scoreBoundaryContext(candSuffix, suffix, false);

    if (requiredContext > 0 && context < requiredContext && !(exact.length >= 60 && similarity >= 0.92)) {
      continue;
    }

    candidates.push({
      start,
      end,
      edits,
      similarity,
      context,
      distance: hasPositionHint && anchor ? Math.abs(start - anchor.start) : 0,
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((left, right) =>
    right.context - left.context
    || left.edits - right.edits
    || left.distance - right.distance
    || left.start - right.start,
  );

  const best = candidates[0];
  const second = candidates[1];
  if (
    second
    && best.context === second.context
    && best.edits === second.edits
    && (!hasPositionHint || best.distance === second.distance)
  ) {
    return null;
  }

  return { start: best.start, end: best.end, matchType: 'fuzzy' };
}

export function findTextAnchorRange(
  text: string,
  exact: string,
  anchor?: TextAnchor,
): TextAnchorMatch | null {
  if (!exact) return null;

  const prefix = anchor ? normalizeAnchorContext(anchor.prefix) : '';
  const suffix = anchor ? normalizeAnchorContext(anchor.suffix) : '';
  const hasPositionHint = hasReliablePositionHint(anchor, prefix);

  // Tier 1: Context-verified runtime position fast path.
  if (
    hasPositionHint
    && anchor
    && text.slice(anchor.start, anchor.start + exact.length) === exact
  ) {
    const end = anchor.start + exact.length;
    const prefixMatches = prefix.length === 0
      || text.slice(Math.max(0, anchor.start - prefix.length), anchor.start) === prefix;
    const suffixMatches = suffix.length === 0
      || text.slice(end, end + suffix.length) === suffix;
    if (prefixMatches && suffixMatches) {
      return { start: anchor.start, end, matchType: 'exact' };
    }
  }

  const starts = findOccurrences(text, exact);

  // Tier 2: Unique exact occurrence.
  if (starts.length === 1) {
    return { start: starts[0], end: starts[0] + exact.length, matchType: 'exact' };
  }

  // Tier 3: Approximate boundary-context disambiguation for repeated quotes.
  if (starts.length > 1) {
    if (!anchor) return null;

    const ranked = starts.map((start) => {
      const candPrefix = text.slice(
        Math.max(0, start - prefix.length - CONTEXT_WINDOW_SLACK),
        start,
      );
      const candSuffix = text.slice(
        start + exact.length,
        start + exact.length + suffix.length + CONTEXT_WINDOW_SLACK,
      );
      return {
        start,
        context: scoreBoundaryContext(candPrefix, prefix, true)
          + scoreBoundaryContext(candSuffix, suffix, false),
        distance: hasPositionHint ? Math.abs(start - anchor.start) : 0,
      };
    }).sort((left, right) =>
      right.context - left.context
      || left.distance - right.distance
      || left.start - right.start,
    );

    const best = ranked[0];
    const second = ranked[1];
    const requiredContext = Math.min(8, prefix.length + suffix.length);
    if (requiredContext === 0 || best.context < requiredContext) return null;
    if (
      second
      && best.context === second.context
      && (!hasPositionHint || best.distance === second.distance)
    ) {
      return null;
    }
    return { start: best.start, end: best.start + exact.length, matchType: 'exact' };
  }

  // Tier 4: Bounded high-similarity fuzzy fallback when exact quote has 0 matches.
  return findFuzzyAnchorRange(text, exact, prefix, suffix, anchor, hasPositionHint);
}

export function findTextAnchorMatch(text: string, exact: string, anchor?: TextAnchor): number | null {
  return findTextAnchorRange(text, exact, anchor)?.start ?? null;
}

export function durableTextAnchorsEqual(left: TextAnchor, right: TextAnchor): boolean {
  return left.exact === right.exact
    && left.prefix === right.prefix
    && left.suffix === right.suffix;
}

export function textAnchorsEqual(left: TextAnchor, right: TextAnchor): boolean {
  return left.start === right.start
    && left.end === right.end
    && durableTextAnchorsEqual(left, right);
}

export function isTextAnchor(position: unknown): position is TextAnchor {
  return Boolean(
    position
    && typeof position === 'object'
    && 'version' in position
    && position.version === 1,
  );
}
