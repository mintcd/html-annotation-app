export const DEFAULT_TTS_VOICE_ID = "af_heart";
export const DEFAULT_TTS_MODEL = "kokoro";
export const DEFAULT_TTS_SPEED = 1;
export const MIN_TTS_SPEED = 0.5;
export const MAX_TTS_SPEED = 2;
export const DEFAULT_SENTENCE_PAUSE_MS = 150;
export const DEFAULT_PARAGRAPH_PAUSE_MS = 450;
export const MIN_TTS_PAUSE_MS = 0;
export const MAX_TTS_PAUSE_MS = 5000;
export const MAX_TTS_INPUT_CHARS = 4096;
export const MAX_SENTENCE_CHARS = 420;
export const TTS_PREFETCH_MAX_SENTENCES = 5;
export const TTS_PREFETCH_MIN_SENTENCES = 2;
export const TTS_PREFETCH_MAX_CHARS = 16384;
export const TTS_HISTORY_CACHE_SENTENCES = 5;
export const TTS_MAX_AUDIO_CACHE_ENTRIES = 12;
export const TTS_CONTINUOUS_LOADING_GRACE_MS = 220;
export const TTS_FETCH_RETRY_DELAYS_MS = [500, 1500, 3000] as const;
export const TTS_SILENCE_KEEPALIVE_MS = 1000;
export const TTS_SILENT_WAV_SAMPLE_RATE = 8000;
export const TTS_MEDIA_SESSION_ANCHOR_MS = 10_000;

export const TTS_SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export type TtsServerConfig = {
  readonly baseUrl: string;
  readonly apiKey?: string;
};

export type TtsVoice = {
  readonly id: string;
  readonly locale: string;
  readonly gender?: string;
  readonly model: string;
};

export type TextSentenceSpan = {
  readonly text: string;
  readonly start: number;
  readonly end: number;
};

export type ValidatedTtsSpeechRequest = {
  readonly input: string;
  readonly voice: string;
  readonly model: string;
  readonly speed: number;
  readonly response_format: "mp3";
  readonly server: TtsServerConfig;
};

export type TtsSpeechValidationResult =
  | { readonly ok: true; readonly value: ValidatedTtsSpeechRequest }
  | { readonly ok: false; readonly error: string };

export type TtsBaseUrlResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly error: string };

const NON_TERMINAL_ABBREVIATION_RE =
  /(?:^|[\s([{"'])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|figs|eq|eqs|ch|sec|vol|no|nos|pp|p|al|cf|approx|est|inc|ltd|corp|dept|univ|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|e\.g|i\.e)\.$/i;

const SINGLE_INITIAL_RE = /(?:^|[\s([{"'])[A-Z]\.$/;
const CONTINUATION_TOKEN_RE = /^(?:[A-Z]\.|[A-Z][a-z]|[a-z0-9])/;
const CLOSING_QUOTE_END_RE = /[?!.]["'\u201d\u2019)\]]+$/;
const LOWERCASE_START_RE = /^[\p{Ll}]/u;
const SPEAKABLE_CHAR_RE = /[\p{L}\p{N}]/u;
const FALLBACK_SENTENCE_BREAK_RE =
  /[^.!?\u3002\uff01\uff1f\u2026\n]+(?:[.!?\u3002\uff01\uff1f\u2026]+["')\]}\u201d\u2019]*|\n+|$)/g;

const MODEL_PRIORITY: Record<string, number> = {
  kokoro: 0,
  kittentts: 1,
  piper: 2,
};

const LOCALE_PRIORITY: Record<string, number> = {
  "en-us": 0,
  "en-gb": 1,
};

const LOCAL_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".lan",
  ".home",
  ".internal",
  ".intranet",
  ".corp",
];

function trimSpan(text: string, rawStart: number, rawEnd: number): TextSentenceSpan | null {
  let start = rawStart;
  let end = rawEnd;
  while (start < end && /\s/u.test(text[start])) start++;
  while (end > start && /\s/u.test(text[end - 1])) end--;
  if (start >= end) return null;

  const slice = text.slice(start, end);
  if (!SPEAKABLE_CHAR_RE.test(slice)) return null;

  return { text: slice, start, end };
}

function segmentRawSentences(
  text: string,
  locale?: string,
): Array<{ start: number; end: number }> {
  const segments: Array<{ start: number; end: number }> = [];

  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      const segmenter = new Intl.Segmenter(locale || undefined, { granularity: "sentence" });
      for (const part of segmenter.segment(text)) {
        segments.push({
          start: part.index,
          end: part.index + part.segment.length,
        });
      }
      if (segments.length > 0) return segments;
    } catch {
      // Fall back to deterministic regex segmentation if locale is unsupported.
    }
  }

  FALLBACK_SENTENCE_BREAK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FALLBACK_SENTENCE_BREAK_RE.exec(text)) !== null) {
    if (match[0].length === 0) break;
    segments.push({
      start: match.index,
      end: match.index + match[0].length,
    });
  }

  return segments.length > 0 ? segments : [{ start: 0, end: text.length }];
}

function shouldMergeWithNext(
  text: string,
  currentEnd: number,
  currentSlice: string,
  nextStart: number,
  nextSlice: string,
): boolean {
  const between = text.slice(currentEnd, nextStart);
  if (between.includes("\n")) return false;

  if (NON_TERMINAL_ABBREVIATION_RE.test(currentSlice)) {
    return true;
  }

  if (SINGLE_INITIAL_RE.test(currentSlice) && CONTINUATION_TOKEN_RE.test(nextSlice)) {
    return true;
  }

  if (CLOSING_QUOTE_END_RE.test(currentSlice) && LOWERCASE_START_RE.test(nextSlice)) {
    return true;
  }

  return false;
}

function findClauseSplitOffset(slice: string, maxLength: number): number {
  const minSplit = Math.max(40, Math.floor(maxLength * 0.45));
  const candidate = slice.slice(0, maxLength);

  // Prefer natural pauses: semicolon, colon, comma, dash, then whitespace.
  const delimiterPatterns = [
    /[;:]\s+/g,
    /,\s+/g,
    /\s-\s+/g,
    /\s+/g,
  ];

  for (const pattern of delimiterPatterns) {
    let best = -1;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(candidate)) !== null) {
      const endOfMatch = match.index + match[0].length;
      if (endOfMatch >= minSplit && endOfMatch <= maxLength) {
        best = endOfMatch;
      }
    }
    if (best !== -1) return best;
  }

  return maxLength;
}

function splitLongSpan(
  text: string,
  span: TextSentenceSpan,
  maxLength: number,
): TextSentenceSpan[] {
  if (span.text.length <= maxLength) return [span];

  const parts: TextSentenceSpan[] = [];
  let cursor = span.start;

  while (cursor < span.end) {
    while (cursor < span.end && /\s/u.test(text[cursor])) cursor++;
    if (cursor >= span.end) break;

    const remaining = span.end - cursor;
    if (remaining <= maxLength) {
      const tail = trimSpan(text, cursor, span.end);
      if (tail) parts.push(tail);
      break;
    }

    const slice = text.slice(cursor, span.end);
    const splitOffset = findClauseSplitOffset(slice, maxLength);
    const chunkEnd = Math.min(span.end, cursor + Math.max(1, splitOffset));
    const chunk = trimSpan(text, cursor, chunkEnd);
    if (chunk) parts.push(chunk);
    cursor = chunkEnd;
  }

  return parts;
}

/**
 * Splits a block of text into speakable sentence spans with exact `[start, end)`
 * offsets into the input string. Merges common non-terminal abbreviations and
 * subdivides overly long run-on sentences at clause boundaries so each TTS
 * synthesis request stays responsive.
 */
export function splitTextIntoSentences(
  text: string,
  options: {
    readonly locale?: string;
    readonly maxLength?: number;
  } = {},
): TextSentenceSpan[] {
  if (!text || !SPEAKABLE_CHAR_RE.test(text)) return [];

  const maxLength = Math.max(80, options.maxLength ?? MAX_SENTENCE_CHARS);
  const rawSegments = segmentRawSentences(text, options.locale);
  const merged: Array<{ start: number; end: number }> = [];

  for (const segment of rawSegments) {
    const trimmed = trimSpan(text, segment.start, segment.end);
    if (!trimmed) continue;

    const previous = merged[merged.length - 1];
    if (previous) {
      const previousSlice = text.slice(previous.start, previous.end);
      if (shouldMergeWithNext(text, previous.end, previousSlice, trimmed.start, trimmed.text)) {
        previous.end = trimmed.end;
        continue;
      }
    }

    merged.push({ start: trimmed.start, end: trimmed.end });
  }

  const results: TextSentenceSpan[] = [];
  for (const segment of merged) {
    const span = trimSpan(text, segment.start, segment.end);
    if (!span) continue;
    results.push(...splitLongSpan(text, span, maxLength));
  }

  return results;
}

/**
 * Normalizes a user-supplied OpenAI-compatible TTS base URL, stripping trailing
 * slashes and any pasted `/v1`, `/v1/voices`, or `/v1/audio/speech` suffixes.
 */
export function normalizeCustomTtsBaseUrl(raw?: string | null): TtsBaseUrlResult {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a TTS server URL." };
  }

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: "Enter a valid HTTP or HTTPS server URL." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "TTS server URL must use http:// or https://." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Put credentials in the API key field instead of the URL." };
  }

  if (!parsed.hostname) {
    return { ok: false, error: "TTS server URL must include a hostname." };
  }

  const cleanPath = parsed.pathname
    .replace(/\/+$/, "")
    .replace(/\/v1(?:\/(?:audio\/speech|voices))?$/i, "");

  return {
    ok: true,
    value: `${parsed.origin}${cleanPath}`,
  };
}

export function buildTtsEndpointUrl(
  baseUrl: string,
  endpoint: "voices" | "speech",
): string {
  const parsed = normalizeCustomTtsBaseUrl(baseUrl);
  const normalized = parsed.ok ? parsed.value : baseUrl.replace(/\/+$/, "");
  return endpoint === "voices"
    ? `${normalized}/v1/voices`
    : `${normalized}/v1/audio/speech`;
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map((part) => Number(part));
  if (
    parts.length !== 4
    || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }

  const [first, second] = parts;
  return (
    first === 0
    || first === 10
    || first === 127
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
  );
}

/**
 * Returns true when a TTS base URL targets localhost or a local/private network
 * host that only the user's browser (not a remote Worker) can reach.
 */
export function isLocalTtsBaseUrl(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host) return false;
    if (host === "localhost" || host === "::1" || host === "::") return true;
    if (LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
    if (!host.includes(".") && !host.includes(":")) return true;
    return isPrivateIpv4(host);
  } catch {
    return false;
  }
}

export function normalizeTtsVoices(
  payload: unknown,
  defaultModel = DEFAULT_TTS_MODEL,
): TtsVoice[] {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? Array.isArray((payload as { voices?: unknown }).voices)
        ? (payload as { voices: unknown[] }).voices
        : Array.isArray((payload as { data?: unknown }).data)
          ? (payload as { data: unknown[] }).data
          : []
      : [];

  const seen = new Set<string>();
  const voices: TtsVoice[] = [];

  for (const item of rawList) {
    if (typeof item === "string") {
      const id = item.trim();
      if (!id) continue;
      const key = `${defaultModel}::${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      voices.push({
        id,
        locale: "en-US",
        model: defaultModel,
      });
      continue;
    }

    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const rawId = typeof record.id === "string"
      ? record.id
      : typeof record.voice_id === "string"
        ? record.voice_id
        : typeof record.name === "string"
          ? record.name
          : "";
    const id = rawId.trim();
    if (!id) continue;

    const modelRaw = typeof record.model === "string" ? record.model.trim() : "";
    const model = modelRaw || defaultModel;
    const localeRaw = typeof record.locale === "string"
      ? record.locale.trim()
      : typeof record.language === "string"
        ? record.language.trim()
        : "";
    const locale = localeRaw || "en-US";
    const genderRaw = typeof record.gender === "string" ? record.gender.trim() : "";

    const key = `${model}::${id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    voices.push({
      id,
      locale,
      ...(genderRaw ? { gender: genderRaw } : {}),
      model,
    });
  }

  voices.sort((left, right) => {
    const modelDiff = (MODEL_PRIORITY[left.model.toLowerCase()] ?? 99)
      - (MODEL_PRIORITY[right.model.toLowerCase()] ?? 99);
    if (modelDiff !== 0) return modelDiff;

    const localeDiff = (LOCALE_PRIORITY[left.locale.toLowerCase()] ?? 99)
      - (LOCALE_PRIORITY[right.locale.toLowerCase()] ?? 99);
    if (localeDiff !== 0) return localeDiff;

    const localeAlpha = left.locale.localeCompare(right.locale);
    if (localeAlpha !== 0) return localeAlpha;

    return left.id.localeCompare(right.id);
  });

  return voices;
}

export function formatTtsVoiceName(voice: Pick<TtsVoice, "id" | "model">): string {
  const id = voice.id.trim();
  if (!id) return "Voice";

  // Piper voice ids look like `en_US-ljspeech-medium` or `fr_FR-siwis-medium`.
  const piperMatch = /^[a-z]{2}_[A-Z]{2}-(.+?)(?:-(?:x_low|low|medium|high))?$/.exec(id);
  // Kokoro voice ids look like `af_heart`, `bm_george`, `ff_siwis`.
  const kokoroMatch = !piperMatch ? /^[a-z]{2}_([a-z][a-z0-9_]*)$/.exec(id) : null;
  const rawName = piperMatch
    ? piperMatch[1]
    : kokoroMatch
      ? kokoroMatch[1]
      : id;

  return rawName
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatTtsVoiceLabel(voice: TtsVoice): string {
  const name = formatTtsVoiceName(voice);
  const meta = [voice.locale, voice.gender].filter(Boolean).join(" · ");
  return meta ? `${name} (${meta})` : name;
}

export function resolveVoiceSelection(
  voices: readonly TtsVoice[],
  preferredVoiceId?: string | null,
  preferredModel?: string | null,
): { readonly voiceId: string; readonly model: string } {
  const normalizedVoice = (preferredVoiceId ?? "").trim();
  const normalizedModel = (preferredModel ?? "").trim();

  if (voices.length === 0) {
    return {
      voiceId: normalizedVoice || DEFAULT_TTS_VOICE_ID,
      model: normalizedModel || DEFAULT_TTS_MODEL,
    };
  }

  if (normalizedVoice && normalizedModel) {
    const exact = voices.find(
      (voice) => voice.id === normalizedVoice && voice.model === normalizedModel,
    );
    if (exact) return { voiceId: exact.id, model: exact.model };
  }

  if (normalizedVoice) {
    const byId = voices.find((voice) => voice.id === normalizedVoice);
    if (byId) return { voiceId: byId.id, model: byId.model };
  }

  const defaultVoice = voices.find(
    (voice) => voice.id === DEFAULT_TTS_VOICE_ID && voice.model === DEFAULT_TTS_MODEL,
  ) ?? voices[0];

  return { voiceId: defaultVoice.id, model: defaultVoice.model };
}

export function clampTtsSpeed(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_TTS_SPEED;
  const clamped = Math.min(MAX_TTS_SPEED, Math.max(MIN_TTS_SPEED, parsed));
  return Math.round(clamped * 100) / 100;
}

export function clampTtsPauseMs(
  value: unknown,
  fallback = DEFAULT_SENTENCE_PAUSE_MS,
): number {
  if (value === "" || value === null || value === undefined) return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.round(Math.min(MAX_TTS_PAUSE_MS, Math.max(MIN_TTS_PAUSE_MS, parsed)));
}

export function computeTransitionPauseMs(
  currentParagraphIndex: number,
  nextParagraphIndex: number,
  sentencePauseMs: number,
  paragraphPauseMs: number,
): number {
  return nextParagraphIndex !== currentParagraphIndex
    ? clampTtsPauseMs(paragraphPauseMs, DEFAULT_PARAGRAPH_PAUSE_MS)
    : clampTtsPauseMs(sentencePauseMs, DEFAULT_SENTENCE_PAUSE_MS);
}

export type TtsPrefetchPlanOptions = {
  readonly maxSentences?: number;
  readonly minSentences?: number;
  readonly maxChars?: number;
};

/**
 * Plan the ordered lookahead sentence indices to synthesize sequentially after
 * `currentIndex`. Always buffers at least `minSentences` upcoming sentences (if
 * available) and continues up to `maxSentences` while cumulative upcoming text
 * stays within `maxChars`.
 */
export function planTtsPrefetchIndices(
  sentences: readonly { readonly text: string }[],
  currentIndex: number,
  options: TtsPrefetchPlanOptions = {},
): number[] {
  if (sentences.length === 0 || currentIndex < 0 || currentIndex >= sentences.length - 1) {
    return [];
  }

  const maxSentences = Math.max(0, Math.floor(options.maxSentences ?? TTS_PREFETCH_MAX_SENTENCES));
  const minSentences = Math.min(
    maxSentences,
    Math.max(0, Math.floor(options.minSentences ?? TTS_PREFETCH_MIN_SENTENCES)),
  );
  const maxChars = Math.max(0, Math.floor(options.maxChars ?? TTS_PREFETCH_MAX_CHARS));
  if (maxSentences === 0) return [];

  const indices: number[] = [];
  let totalChars = 0;

  for (
    let idx = currentIndex + 1;
    idx < sentences.length && indices.length < maxSentences;
    idx++
  ) {
    const len = sentences[idx].text.length;
    if (indices.length >= minSentences && totalChars + len > maxChars) {
      break;
    }
    indices.push(idx);
    totalChars += len;
  }

  return indices;
}

/**
 * Compute all sentence indices whose synthesized audio should be protected from
 * LRU eviction: recent skip-back history `[current - historyCount .. current]`
 * plus the planned upcoming lookahead indices.
 */
export function computeProtectedCacheIndices(
  sentenceCount: number,
  currentIndex: number,
  lookaheadIndices: readonly number[],
  historyCount = TTS_HISTORY_CACHE_SENTENCES,
): number[] {
  if (sentenceCount <= 0) return [];

  const clampedCurrent = Math.min(Math.max(0, currentIndex), sentenceCount - 1);
  const startHistory = Math.max(0, clampedCurrent - Math.max(0, Math.floor(historyCount)));
  const protectedSet = new Set<number>();

  for (let idx = startHistory; idx <= clampedCurrent; idx++) {
    protectedSet.add(idx);
  }
  for (const idx of lookaheadIndices) {
    if (idx >= 0 && idx < sentenceCount) {
      protectedSet.add(idx);
    }
  }

  return Array.from(protectedSet).sort((a, b) => a - b);
}

/**
 * Choose oldest LRU cache keys to evict so the cache stays within `maxEntries`
 * without ever dropping keys in `protectedKeys`.
 */
export function selectAudioCacheEvictionKeys(
  lruKeysOldestFirst: readonly string[],
  maxEntries: number,
  protectedKeys: ReadonlySet<string>,
): string[] {
  const limit = Math.max(0, Math.floor(maxEntries));
  let remaining = lruKeysOldestFirst.length;
  if (remaining <= limit) return [];

  const toEvict: string[] = [];
  for (const key of lruKeysOldestFirst) {
    if (remaining <= limit) break;
    if (protectedKeys.has(key)) continue;
    toEvict.push(key);
    remaining -= 1;
  }
  return toEvict;
}

export type TtsTransitionLoadingDecision = {
  readonly immediateStatus: "playing" | "loading";
  readonly deferLoadingMs: number | null;
};

/**
 * Decide whether starting or advancing playback should show `"playing"`
 * seamlessly or flip to `"loading"`.
 *
 * - Cached audio never flashes a spinner (`immediateStatus: "playing"`).
 * - Continuous transitions from active playback hold `"playing"` for a short
 *   grace window (`TTS_CONTINUOUS_LOADING_GRACE_MS`) so near-ready prefetches
 *   transition without button flicker while genuine stalls still show loading.
 * - Cold starts on uncached audio enter `"loading"` immediately for instant feedback.
 */
export function decideTtsTransitionLoading(options: {
  readonly previousStatus: "idle" | "loading" | "playing" | "paused" | "error";
  readonly hasCachedAudio: boolean;
  readonly continuousAdvance?: boolean;
  readonly graceMs?: number;
}): TtsTransitionLoadingDecision {
  if (options.hasCachedAudio) {
    return { immediateStatus: "playing", deferLoadingMs: null };
  }

  if (options.continuousAdvance || options.previousStatus === "playing") {
    const graceMs = Math.max(0, Math.floor(options.graceMs ?? TTS_CONTINUOUS_LOADING_GRACE_MS));
    return graceMs > 0
      ? { immediateStatus: "playing", deferLoadingMs: graceMs }
      : { immediateStatus: "loading", deferLoadingMs: null };
  }

  return { immediateStatus: "loading", deferLoadingMs: null };
}

/**
 * Generates an in-memory mono 8-bit unsigned PCM silent WAV buffer.
 * Playing this on the existing gesture-unlocked `<audio>` element bridges
 * inter-sentence gaps and slow background fetches without dropping OS audio focus.
 */
export function createSilentWavBytes(
  durationMs: number,
  sampleRate = TTS_SILENT_WAV_SAMPLE_RATE,
): Uint8Array<ArrayBuffer> {
  const clampedMs = Number.isFinite(durationMs)
    ? Math.min(MAX_TTS_PAUSE_MS, Math.max(20, Math.round(durationMs)))
    : DEFAULT_SENTENCE_PAUSE_MS;
  const rate = Number.isFinite(sampleRate)
    ? Math.min(48000, Math.max(8000, Math.round(sampleRate)))
    : TTS_SILENT_WAV_SAMPLE_RATE;

  const numSamples = Math.max(1, Math.round((rate * clampedMs) / 1000));
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      bytes[offset + i] = value.charCodeAt(i);
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + numSamples, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true); // byteRate = sampleRate * 1 * (8 / 8)
  view.setUint16(32, 1, true); // blockAlign
  view.setUint16(34, 8, true); // bitsPerSample
  writeAscii(36, "data");
  view.setUint32(40, numSamples, true);
  bytes.fill(0x80, 44); // unsigned 8-bit PCM zero-amplitude silence

  return bytes;
}

/**
 * Generates an in-memory mono 16-bit signed PCM near-silent WAV buffer
 * (alternating +1 / -1 LSB, ~-90.3 dBFS with zero DC offset) used as a
 * persistent looping `<audio src>` MediaSession anchor (`>= 5 s` duration so
 * Chrome for Android keeps the OS media controller pinned without flickering).
 */
export function createMediaSessionAnchorWavBytes(
  durationMs = TTS_MEDIA_SESSION_ANCHOR_MS,
  sampleRate = TTS_SILENT_WAV_SAMPLE_RATE,
): Uint8Array<ArrayBuffer> {
  const clampedMs = Number.isFinite(durationMs)
    ? Math.min(30_000, Math.max(6_000, Math.round(durationMs)))
    : TTS_MEDIA_SESSION_ANCHOR_MS;
  const rate = Number.isFinite(sampleRate)
    ? Math.min(48_000, Math.max(8_000, Math.round(sampleRate)))
    : TTS_SILENT_WAV_SAMPLE_RATE;

  const numSamples = Math.max(1, Math.round((rate * clampedMs) / 1000));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const writeAscii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      bytes[offset + i] = value.charCodeAt(i);
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byteRate = sampleRate * 1 * (16 / 8)
  view.setUint16(32, 2, true); // blockAlign
  view.setUint16(34, 16, true); // bitsPerSample
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < numSamples; i++) {
    view.setInt16(44 + i * 2, i % 2 === 0 ? 1 : -1, true);
  }

  return bytes;
}

/**
 * Determines whether a TTS fetch failure is transient and worth retrying.
 */
export function isRetryableTtsError(error: unknown, httpStatus?: number): boolean {
  if (error instanceof Error && error.name === "AbortError") {
    return false;
  }

  const status = typeof httpStatus === "number"
    ? httpStatus
    : error
      && typeof error === "object"
      && "status" in error
      && typeof (error as { status?: unknown }).status === "number"
      ? (error as { status: number }).status
      : undefined;

  if (status !== undefined) {
    return status === 408 || status === 429 || (status >= 500 && status <= 599);
  }

  return error instanceof TypeError;
}

/**
 * Returns the backoff delay (in ms) for a zero-based retry attempt index,
 * or `null` when retries are exhausted or the index is invalid.
 */
export function getTtsRetryDelayMs(
  attemptIndex: number,
  retryDelays: readonly number[] = TTS_FETCH_RETRY_DELAYS_MS,
): number | null {
  if (!Number.isInteger(attemptIndex) || attemptIndex < 0 || attemptIndex >= retryDelays.length) {
    return null;
  }
  return retryDelays[attemptIndex];
}

/**
 * Computes how much inter-sentence/paragraph pause remains after accounting for
 * network fetch or decode time so late uncached transitions resume promptly.
 */
export function computeRemainingTransitionPauseMs(
  targetPauseMs: number,
  elapsedFetchMs: number,
): number {
  const target = Number.isFinite(targetPauseMs) ? Math.max(0, targetPauseMs) : 0;
  const elapsed = Number.isFinite(elapsedFetchMs) ? Math.max(0, elapsedFetchMs) : 0;
  return Math.max(0, Math.round(target - elapsed));
}

/**
 * Computes the exact playback offset (in seconds) within the current
 * `AudioBuffer` when pausing a scheduled Web Audio source. Pausing during a
 * pre-sentence silence gap (`currentTimeSec < scheduledStartSec`) preserves
 * `baseOffsetSec` (typically `0`) so resume starts cleanly at sentence start.
 */
export function computeWebAudioPauseOffsetSec(options: {
  readonly baseOffsetSec: number;
  readonly scheduledStartSec: number;
  readonly currentTimeSec: number;
  readonly durationSec: number;
}): number {
  const duration = Number.isFinite(options.durationSec) ? Math.max(0, options.durationSec) : 0;
  if (duration <= 0) return 0;

  const base = Number.isFinite(options.baseOffsetSec) ? Math.max(0, options.baseOffsetSec) : 0;
  const elapsed = Number.isFinite(options.currentTimeSec) && Number.isFinite(options.scheduledStartSec)
    ? Math.max(0, options.currentTimeSec - options.scheduledStartSec)
    : 0;

  return Math.min(duration, Math.max(0, base + elapsed));
}

export function parseServerConfig(raw: unknown): {
  readonly ok: true;
  readonly value: TtsServerConfig;
} | {
  readonly ok: false;
  readonly error: string;
} {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Configure a TTS server URL in Read aloud settings first." };
  }

  const record = raw as Record<string, unknown>;
  const rawBaseUrl = typeof record.baseUrl === "string" ? record.baseUrl.trim() : "";
  const normalizedUrl = normalizeCustomTtsBaseUrl(rawBaseUrl);
  if (!normalizedUrl.ok) {
    return { ok: false, error: normalizedUrl.error };
  }

  const apiKey = typeof record.apiKey === "string" ? record.apiKey.trim() : "";
  if (apiKey.length > 512) {
    return { ok: false, error: "TTS API key is too long." };
  }

  return {
    ok: true,
    value: {
      baseUrl: normalizedUrl.value,
      ...(apiKey ? { apiKey } : {}),
    },
  };
}

export function validateTtsSpeechRequest(body: unknown): TtsSpeechValidationResult {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Invalid speech request payload." };
  }

  const record = body as Record<string, unknown>;
  const rawInput = typeof record.input === "string" ? record.input.replace(/\s+/g, " ").trim() : "";
  if (!rawInput) {
    return { ok: false, error: "Missing text to speak." };
  }
  if (rawInput.length > MAX_TTS_INPUT_CHARS) {
    return {
      ok: false,
      error: `Sentence exceeds maximum length of ${MAX_TTS_INPUT_CHARS} characters.`,
    };
  }

  const voice = typeof record.voice === "string" && record.voice.trim()
    ? record.voice.trim()
    : DEFAULT_TTS_VOICE_ID;
  if (voice.length > 120) {
    return { ok: false, error: "Invalid voice id." };
  }

  const model = typeof record.model === "string" && record.model.trim()
    ? record.model.trim()
    : DEFAULT_TTS_MODEL;
  if (model.length > 64) {
    return { ok: false, error: "Invalid model id." };
  }

  const speed = record.speed === undefined ? DEFAULT_TTS_SPEED : clampTtsSpeed(record.speed);
  const parsedServer = parseServerConfig(record.server);
  if (!parsedServer.ok) {
    return parsedServer;
  }

  return {
    ok: true,
    value: {
      input: rawInput,
      voice,
      model,
      speed,
      response_format: "mp3",
      server: parsedServer.value,
    },
  };
}
