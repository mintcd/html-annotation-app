import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  createReadAloudHighlighter,
  createSentenceRange,
  extractDocumentSentences,
  findSentenceIndexAtPoint,
  READ_ALOUD_FALLBACK_ATTR,
  READ_ALOUD_HIGHLIGHT_NAME,
  READ_ALOUD_STYLE_ID,
} from "../src/plugins/read-aloud/dom.ts";
import { createWebAudioStreamPlayer } from "../src/plugins/read-aloud/audioStream.ts";
import {
  buildTtsEndpointUrl,
  clampTtsPauseMs,
  computeProtectedCacheIndices,
  computeRemainingTransitionPauseMs,
  computeTransitionPauseMs,
  computeWebAudioPauseOffsetSec,
  createMediaSessionAnchorWavBytes,
  createSilentWavBytes,
  decideTtsTransitionLoading,
  formatTtsVoiceLabel,
  formatTtsVoiceName,
  getTtsRetryDelayMs,
  isLocalTtsBaseUrl,
  isRetryableTtsError,
  MAX_TTS_INPUT_CHARS,
  MAX_TTS_PAUSE_MS,
  normalizeCustomTtsBaseUrl,
  normalizeTtsVoices,
  planTtsPrefetchIndices,
  resolveVoiceSelection,
  selectAudioCacheEvictionKeys,
  splitTextIntoSentences,
  TTS_CONTINUOUS_LOADING_GRACE_MS,
  TTS_FETCH_RETRY_DELAYS_MS,
  TTS_MAX_AUDIO_CACHE_ENTRIES,
  TTS_MEDIA_SESSION_ANCHOR_MS,
  TTS_SILENT_WAV_SAMPLE_RATE,
  validateTtsSpeechRequest,
} from "../src/plugins/read-aloud/tts.ts";
import { resolveTtsServerTarget, TtsConfigError } from "../src/server/tts.ts";

test("splitTextIntoSentences splits sentences with exact offsets and preserves abbreviations", () => {
  const text = 'Dr. Smith measured pi as 3.14 in Fig. 2. "Is that exact?" she asked! Yes, e.g. for J. K. Rowling.';
  const spans = splitTextIntoSentences(text, { locale: "en-US" });

  assert.deepEqual(
    spans.map((span) => span.text),
    [
      "Dr. Smith measured pi as 3.14 in Fig. 2.",
      '"Is that exact?" she asked!',
      "Yes, e.g. for J. K. Rowling.",
    ],
  );

  for (const span of spans) {
    assert.equal(text.slice(span.start, span.end), span.text);
  }
});

test("splitTextIntoSentences subdivides overly long sentences at clause boundaries and skips punctuation-only input", () => {
  assert.deepEqual(splitTextIntoSentences("   ... --- !!!  "), []);

  const longSentence =
    "First we establish the foundational axioms of classical mechanics, "
    + "second we derive the conservation laws from symmetry principles, "
    + "third we examine how boundary conditions shape the resulting trajectories, "
    + "and finally we verify that every approximation converges smoothly.";
  const spans = splitTextIntoSentences(longSentence, { locale: "en-US", maxLength: 120 });

  assert.ok(spans.length >= 3);
  for (const span of spans) {
    assert.ok(span.text.length <= 120, `Chunk too long: ${span.text.length}`);
    assert.equal(longSentence.slice(span.start, span.end), span.text);
  }
});

test("normalizes custom OpenAI-compatible TTS base URLs and classifies local hosts", () => {
  assert.deepEqual(normalizeCustomTtsBaseUrl("https://tts.mintcd.dev/"), {
    ok: true,
    value: "https://tts.mintcd.dev",
  });
  assert.deepEqual(normalizeCustomTtsBaseUrl("https://api.openai.com/v1/audio/speech"), {
    ok: true,
    value: "https://api.openai.com",
  });
  assert.deepEqual(normalizeCustomTtsBaseUrl("tts.mintcd.dev/v1/voices"), {
    ok: true,
    value: "https://tts.mintcd.dev",
  });
  assert.deepEqual(normalizeCustomTtsBaseUrl("http://localhost:8880/v1"), {
    ok: true,
    value: "http://localhost:8880",
  });

  assert.equal(
    buildTtsEndpointUrl("https://example.com/tts/v1", "speech"),
    "https://example.com/tts/v1/audio/speech",
  );
  assert.equal(
    buildTtsEndpointUrl("https://example.com/tts/", "voices"),
    "https://example.com/tts/v1/voices",
  );

  assert.equal(normalizeCustomTtsBaseUrl("https://user:pass@tts.mintcd.dev").ok, false);
  assert.equal(normalizeCustomTtsBaseUrl("ftp://tts.mintcd.dev").ok, false);
  assert.equal(normalizeCustomTtsBaseUrl("   ").ok, false);

  assert.equal(isLocalTtsBaseUrl("http://localhost:8880"), true);
  assert.equal(isLocalTtsBaseUrl("http://127.0.0.1:8000"), true);
  assert.equal(isLocalTtsBaseUrl("http://192.168.1.25:5000"), true);
  assert.equal(isLocalTtsBaseUrl("https://tts.mintcd.dev"), false);
  assert.equal(isLocalTtsBaseUrl("https://api.openai.com"), false);
});

test("normalizes TTS voices across OpenAI-compatible payload shapes and resolves selection", () => {
  const voices = normalizeTtsVoices({
    voices: [
      { id: "en_US-ljspeech-medium", locale: "en-US", gender: "Female", model: "piper" },
      { id: "Bella", locale: "en-US", gender: "Female", model: "kittentts" },
      { id: "bf_emma", locale: "en-GB", gender: "Female", model: "kokoro" },
      { id: "af_heart", locale: "en-US", gender: "Female", model: "kokoro" },
      { id: "af_heart", locale: "en-US", gender: "Female", model: "kokoro" },
    ],
  });

  assert.deepEqual(
    voices.map((v) => `${v.model}:${v.id}`),
    [
      "kokoro:af_heart",
      "kokoro:bf_emma",
      "kittentts:Bella",
      "piper:en_US-ljspeech-medium",
    ],
  );
  assert.equal(formatTtsVoiceName(voices[0]), "Heart");
  assert.equal(formatTtsVoiceLabel(voices[0]), "Heart (en-US · Female)");
  assert.equal(formatTtsVoiceName(voices[3]), "Ljspeech");

  assert.deepEqual(resolveVoiceSelection(voices, "Bella"), {
    voiceId: "Bella",
    model: "kittentts",
  });
  assert.deepEqual(resolveVoiceSelection(voices, "missing-voice"), {
    voiceId: "af_heart",
    model: "kokoro",
  });

  // Also handles plain string arrays (e.g. Kokoro-FastAPI).
  const stringVoices = normalizeTtsVoices({ voices: ["af_bella", "am_adam"] }, "kokoro");
  assert.deepEqual(
    stringVoices.map((v) => ({ id: v.id, model: v.model })),
    [
      { id: "af_bella", model: "kokoro" },
      { id: "am_adam", model: "kokoro" },
    ],
  );
});

test("validates speech payloads and enforces stateless proxy URL validation", () => {
  const valid = validateTtsSpeechRequest({
    input: "  Hello   world.  ",
    voice: "af_heart",
    model: "kokoro",
    speed: 3.5,
    server: { baseUrl: "https://tts.mintcd.dev/v1", apiKey: "sk-test" },
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.input, "Hello world.");
    assert.equal(valid.value.speed, 2);
    assert.deepEqual(valid.value.server, {
      baseUrl: "https://tts.mintcd.dev",
      apiKey: "sk-test",
    });
  }

  // Missing server, empty text, and oversized text are rejected.
  assert.equal(validateTtsSpeechRequest({ input: "Hello" }).ok, false);
  assert.equal(
    validateTtsSpeechRequest({ input: "   ", server: { baseUrl: "https://tts.mintcd.dev" } }).ok,
    false,
  );
  assert.equal(
    validateTtsSpeechRequest({
      input: "x".repeat(MAX_TTS_INPUT_CHARS + 1),
      server: { baseUrl: "https://tts.mintcd.dev" },
    }).ok,
    false,
  );

  // Valid public target passes through with optional API key.
  assert.deepEqual(resolveTtsServerTarget({ baseUrl: "https://tts.mintcd.dev/v1" }), {
    baseUrl: "https://tts.mintcd.dev",
    apiKey: "",
  });
  assert.deepEqual(
    resolveTtsServerTarget({ baseUrl: "https://tts.mintcd.dev", apiKey: "  user-key  " }),
    {
      baseUrl: "https://tts.mintcd.dev",
      apiKey: "user-key",
    },
  );

  // Missing server or private/local SSRF targets are rejected cleanly on the Worker proxy.
  assert.throws(
    () => resolveTtsServerTarget(undefined),
    (err) => err instanceof TtsConfigError && err.status === 400,
  );
  assert.throws(
    () => resolveTtsServerTarget({ baseUrl: "http://127.0.0.1:8880" }),
    (err) => err instanceof TtsConfigError && err.status === 400,
  );
  assert.throws(
    () => resolveTtsServerTarget({ baseUrl: "http://169.254.169.254" }),
    (err) => err instanceof TtsConfigError && err.status === 400,
  );
});

test("extractDocumentSentences preserves block boundaries, keeps inline spans, and highlights cleanly", () => {
  const dom = new JSDOM(`<!doctype html><html lang="en-US"><body>
    <nav><a href="/">Home</a><a href="/about">About</a></nav>
    <article>
      <h1>Axioms <span class="mw-editsection">[edit]</span></h1>
      <p>First <span class="highlighted-text" data-highlight-id="h1">highlighted</span> sentence. Second <em>emphasized</em> sentence!</p>
      <p style="display: none">Hidden paragraph should be skipped.</p>
      <p>Line one.<br />Line two.</p>
    </article>
    <footer>Copyright notice</footer>
    <script>console.log("ignore me");</script>
  </body></html>`);
  const doc = dom.window.document;

  const sentences = extractDocumentSentences(doc, doc.body);
  assert.deepEqual(
    sentences.map((sentence) => ({
      text: sentence.text,
      paragraphIndex: sentence.paragraphIndex,
    })),
    [
      { text: "Axioms", paragraphIndex: 0 },
      { text: "First highlighted sentence.", paragraphIndex: 1 },
      { text: "Second emphasized sentence!", paragraphIndex: 1 },
      { text: "Line one.", paragraphIndex: 2 },
      { text: "Line two.", paragraphIndex: 3 },
    ],
  );

  // Double-click sentence lookup resolves exact sentence via caretPositionFromPoint and node fallback.
  const secondSentence = sentences[2];
  (doc as unknown as Record<string, unknown>).caretPositionFromPoint = () => ({
    offsetNode: secondSentence.startNode,
    offset: secondSentence.startOffset + 2,
  });
  assert.equal(findSentenceIndexAtPoint(doc, sentences, 120, 64, secondSentence.anchorElement), 2);
  delete (doc as unknown as Record<string, unknown>).caretPositionFromPoint;
  assert.equal(findSentenceIndexAtPoint(doc, sentences, 0, 0, doc.querySelector("h1")), 0);

  // Pause timing distinguishes same-paragraph sentence transitions from cross-paragraph transitions.
  assert.equal(clampTtsPauseMs(-50, 150), 0);
  assert.equal(clampTtsPauseMs(9999, 150), 5000);
  assert.equal(clampTtsPauseMs(225.4, 150), 225);
  assert.equal(
    computeTransitionPauseMs(sentences[1].paragraphIndex, sentences[2].paragraphIndex, 180, 500),
    180,
  );
  assert.equal(
    computeTransitionPauseMs(sentences[2].paragraphIndex, sentences[3].paragraphIndex, 180, 500),
    500,
  );

  const firstBodySentenceRange = createSentenceRange(doc, sentences[1]);
  assert.ok(firstBodySentenceRange);
  assert.equal(firstBodySentenceRange.toString(), "First highlighted sentence.");

  const highlighter = createReadAloudHighlighter(doc);
  highlighter.highlight(sentences[1]);
  assert.ok(doc.getElementById(READ_ALOUD_STYLE_ID));
  assert.equal(
    sentences[1].anchorElement?.getAttribute(READ_ALOUD_FALLBACK_ATTR),
    "true",
  );

  highlighter.highlight(sentences[3]);
  assert.equal(sentences[1].anchorElement?.hasAttribute(READ_ALOUD_FALLBACK_ATTR), false);
  assert.equal(
    sentences[3].anchorElement?.getAttribute(READ_ALOUD_FALLBACK_ATTR),
    "true",
  );

  highlighter.dispose();
  assert.equal(sentences[3].anchorElement?.hasAttribute(READ_ALOUD_FALLBACK_ATTR), false);
  assert.equal(doc.getElementById(READ_ALOUD_STYLE_ID), null);

  const registered = new Map<string, unknown>();
  class FakeHighlight {
    ranges: unknown[];
    constructor(...ranges: unknown[]) {
      this.ranges = ranges;
    }
  }
  const win = dom.window as unknown as Record<string, unknown>;
  win.CSS = {
    highlights: {
      set: (name: string, value: unknown) => registered.set(name, value),
      delete: (name: string) => registered.delete(name),
    },
  };
  win.Highlight = FakeHighlight;

  const customHighlighter = createReadAloudHighlighter(doc);
  customHighlighter.highlight(sentences[1]);
  assert.equal(registered.has(READ_ALOUD_HIGHLIGHT_NAME), true);
  assert.equal(sentences[1].anchorElement?.hasAttribute(READ_ALOUD_FALLBACK_ATTR), false);
  customHighlighter.dispose();
  assert.equal(registered.has(READ_ALOUD_HIGHLIGHT_NAME), false);
});

test("plans sequential TTS lookahead queue with count/char caps and protects skip-back history from eviction", () => {
  const shortSentences = Array.from({ length: 10 }, (_, i) => ({
    text: `Sentence ${i}.`,
  }));

  // Buffers up to 5 upcoming short sentences in strict playback order.
  assert.deepEqual(planTtsPrefetchIndices(shortSentences, 1), [2, 3, 4, 5, 6]);
  // Truncates cleanly near the end of the document.
  assert.deepEqual(planTtsPrefetchIndices(shortSentences, 7), [8, 9]);
  assert.deepEqual(planTtsPrefetchIndices(shortSentences, 9), []);

  // Explicit char budget stops once cumulative chars exceed maxChars after minSentences.
  const mixed = [
    { text: "Yes." },
    { text: "A".repeat(420) },
    { text: "B".repeat(380) },
    { text: "C".repeat(350) },
    { text: "D".repeat(300) },
    { text: "E".repeat(100) },
  ];
  // 420 + 380 + 350 = 1150 <= 1200 (3 sentences), adding 300 -> 1450 > 1200 stops.
  assert.deepEqual(planTtsPrefetchIndices(mixed, 0, { maxChars: 1200 }), [1, 2, 3]);

  // Very long sentences still guarantee at least minSentences (2) even if exceeding maxChars.
  const veryLong = Array.from({ length: 6 }, () => ({ text: "L".repeat(700) }));
  assert.deepEqual(planTtsPrefetchIndices(veryLong, 0, { maxChars: 1200 }), [1, 2]);

  // Protected window keeps last 5 previous sentences + current + lookahead.
  const lookahead = planTtsPrefetchIndices(shortSentences, 6); // [7, 8, 9]
  assert.deepEqual(
    computeProtectedCacheIndices(shortSentences.length, 6, lookahead),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.deepEqual(
    computeProtectedCacheIndices(shortSentences.length, 1, [2, 3, 4, 5, 6]),
    [0, 1, 2, 3, 4, 5, 6],
  );

  // LRU eviction skips protected keys (active/history/lookahead) and drops oldest unprotected keys.
  assert.equal(TTS_MAX_AUDIO_CACHE_ENTRIES, 12);
  const lruKeys = Array.from({ length: 15 }, (_, i) => `k${i}`);
  const protectedKeys = new Set(["k0", "k1", "k6", "k7", "k8", "k9", "k10", "k11", "k12", "k13", "k14"]);
  assert.deepEqual(
    selectAudioCacheEvictionKeys(lruKeys, 12, protectedKeys),
    ["k2", "k3", "k4"],
  );
});

test("decideTtsTransitionLoading keeps continuous and cached transitions flicker-free", () => {
  // Cached audio never flashes loading, even from idle or paused.
  assert.deepEqual(
    decideTtsTransitionLoading({ previousStatus: "idle", hasCachedAudio: true }),
    { immediateStatus: "playing", deferLoadingMs: null },
  );
  assert.deepEqual(
    decideTtsTransitionLoading({ previousStatus: "playing", hasCachedAudio: true, continuousAdvance: true }),
    { immediateStatus: "playing", deferLoadingMs: null },
  );

  // Continuous advance on uncached audio holds "playing" for the grace window before showing loading.
  assert.deepEqual(
    decideTtsTransitionLoading({ previousStatus: "playing", hasCachedAudio: false, continuousAdvance: true }),
    { immediateStatus: "playing", deferLoadingMs: TTS_CONTINUOUS_LOADING_GRACE_MS },
  );
  assert.deepEqual(
    decideTtsTransitionLoading({ previousStatus: "playing", hasCachedAudio: false }),
    { immediateStatus: "playing", deferLoadingMs: TTS_CONTINUOUS_LOADING_GRACE_MS },
  );

  // Cold start on uncached audio shows loading immediately for tap feedback.
  assert.deepEqual(
    decideTtsTransitionLoading({ previousStatus: "idle", hasCachedAudio: false }),
    { immediateStatus: "loading", deferLoadingMs: null },
  );
  assert.deepEqual(
    decideTtsTransitionLoading({ previousStatus: "paused", hasCachedAudio: false }),
    { immediateStatus: "loading", deferLoadingMs: null },
  );
});

test("createSilentWavBytes generates a valid mono 8-bit PCM silent WAV with clamping", () => {
  const wav = createSilentWavBytes(150);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const readAscii = (offset: number, length: number) =>
    String.fromCharCode(...wav.slice(offset, offset + length));

  const expectedSamples = Math.round((TTS_SILENT_WAV_SAMPLE_RATE * 150) / 1000);
  assert.equal(expectedSamples, 1200);
  assert.equal(wav.byteLength, 44 + expectedSamples);
  assert.equal(readAscii(0, 4), "RIFF");
  assert.equal(view.getUint32(4, true), 36 + expectedSamples);
  assert.equal(readAscii(8, 4), "WAVE");
  assert.equal(readAscii(12, 4), "fmt ");
  assert.equal(view.getUint32(16, true), 16);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), TTS_SILENT_WAV_SAMPLE_RATE);
  assert.equal(view.getUint32(28, true), TTS_SILENT_WAV_SAMPLE_RATE);
  assert.equal(view.getUint16(32, true), 1);
  assert.equal(view.getUint16(34, true), 8);
  assert.equal(readAscii(36, 4), "data");
  assert.equal(view.getUint32(40, true), expectedSamples);
  assert.equal(wav.slice(44).every((byte) => byte === 0x80), true);

  const clampedLow = createSilentWavBytes(0);
  assert.equal(clampedLow.byteLength, 44 + Math.round((TTS_SILENT_WAV_SAMPLE_RATE * 20) / 1000));

  const clampedHigh = createSilentWavBytes(99999);
  assert.equal(
    clampedHigh.byteLength,
    44 + Math.round((TTS_SILENT_WAV_SAMPLE_RATE * MAX_TTS_PAUSE_MS) / 1000),
  );
});

test("isRetryableTtsError and getTtsRetryDelayMs classify transient errors and backoff bounds", () => {
  assert.equal(isRetryableTtsError(new TypeError("Failed to fetch")), true);

  for (const status of [408, 429, 500, 502, 503, 504]) {
    assert.equal(isRetryableTtsError(new Error("HTTP error"), status), true);
    assert.equal(isRetryableTtsError(Object.assign(new Error("HTTP error"), { status })), true);
  }

  const abortError = new Error("Aborted");
  abortError.name = "AbortError";
  assert.equal(isRetryableTtsError(abortError), false);
  assert.equal(isRetryableTtsError(abortError, 503), false);

  for (const status of [400, 401, 403, 404, 422]) {
    assert.equal(isRetryableTtsError(new Error("Client error"), status), false);
    assert.equal(isRetryableTtsError(Object.assign(new Error("Client error"), { status })), false);
  }

  assert.equal(isRetryableTtsError(new Error("Unknown error")), false);

  assert.deepEqual(Array.from(TTS_FETCH_RETRY_DELAYS_MS), [500, 1500, 3000]);
  assert.equal(getTtsRetryDelayMs(0), 500);
  assert.equal(getTtsRetryDelayMs(1), 1500);
  assert.equal(getTtsRetryDelayMs(2), 3000);
  assert.equal(getTtsRetryDelayMs(3), null);
  assert.equal(getTtsRetryDelayMs(-1), null);
  assert.equal(getTtsRetryDelayMs(1.5), null);
  assert.equal(getTtsRetryDelayMs(Number.NaN), null);
});

test("computeRemainingTransitionPauseMs and computeWebAudioPauseOffsetSec handle gaps and clamping", () => {
  assert.equal(computeRemainingTransitionPauseMs(450, 120), 330);
  assert.equal(computeRemainingTransitionPauseMs(150, 400), 0);
  assert.equal(computeRemainingTransitionPauseMs(Number.NaN, 100), 0);
  assert.equal(computeRemainingTransitionPauseMs(200, Number.NaN), 200);

  // Paused during scheduled silence gap before sentence starts -> offset stays 0.
  assert.equal(
    computeWebAudioPauseOffsetSec({
      baseOffsetSec: 0,
      scheduledStartSec: 10.45,
      currentTimeSec: 10.1,
      durationSec: 4.0,
    }),
    0,
  );

  // Paused mid-sentence -> exact elapsed offset.
  assert.equal(
    computeWebAudioPauseOffsetSec({
      baseOffsetSec: 1.0,
      scheduledStartSec: 10.0,
      currentTimeSec: 11.75,
      durationSec: 4.0,
    }),
    2.75,
  );

  // Clamped at duration end.
  assert.equal(
    computeWebAudioPauseOffsetSec({
      baseOffsetSec: 0,
      scheduledStartSec: 10.0,
      currentTimeSec: 20.0,
      durationSec: 4.0,
    }),
    4.0,
  );
  assert.equal(
    computeWebAudioPauseOffsetSec({
      baseOffsetSec: 0,
      scheduledStartSec: 10.0,
      currentTimeSec: 12.0,
      durationSec: 0,
    }),
    0,
  );
});

test("createMediaSessionAnchorWavBytes generates a valid 16-bit mono near-silent WAV >= 6s", () => {
  const wav = createMediaSessionAnchorWavBytes(TTS_MEDIA_SESSION_ANCHOR_MS);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const readAscii = (offset: number, length: number) =>
    String.fromCharCode(...wav.slice(offset, offset + length));

  const expectedSamples = Math.round((TTS_SILENT_WAV_SAMPLE_RATE * 10_000) / 1000);
  const expectedDataSize = expectedSamples * 2;
  assert.equal(expectedSamples, 80_000);
  assert.equal(wav.byteLength, 44 + expectedDataSize);
  assert.equal(readAscii(0, 4), "RIFF");
  assert.equal(view.getUint32(4, true), 36 + expectedDataSize);
  assert.equal(readAscii(8, 4), "WAVE");
  assert.equal(readAscii(12, 4), "fmt ");
  assert.equal(view.getUint32(16, true), 16);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), TTS_SILENT_WAV_SAMPLE_RATE);
  assert.equal(view.getUint32(28, true), TTS_SILENT_WAV_SAMPLE_RATE * 2);
  assert.equal(view.getUint16(32, true), 2);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(readAscii(36, 4), "data");
  assert.equal(view.getUint32(40, true), expectedDataSize);

  // Samples alternate +1 / -1 LSB (strictly non-zero, zero DC offset).
  let sum = 0;
  for (let i = 0; i < expectedSamples; i++) {
    const sample = view.getInt16(44 + i * 2, true);
    assert.equal(sample, i % 2 === 0 ? 1 : -1);
    sum += sample;
  }
  assert.equal(sum, 0);

  // Clamps below 6s (keeps Chrome Android >= 5s requirement) and above 30s.
  const clampedLow = createMediaSessionAnchorWavBytes(1000);
  assert.equal(
    clampedLow.byteLength,
    44 + Math.round((TTS_SILENT_WAV_SAMPLE_RATE * 6_000) / 1000) * 2,
  );
  const clampedHigh = createMediaSessionAnchorWavBytes(99_999);
  assert.equal(
    clampedHigh.byteLength,
    44 + Math.round((TTS_SILENT_WAV_SAMPLE_RATE * 30_000) / 1000) * 2,
  );
});

test("createWebAudioStreamPlayer plays via AudioContext.destination with one looping anchor <audio src>", async () => {
  const mockDestination = { id: "audio-destination" } as unknown as AudioDestinationNode;
  const createdSources: Array<{
    buffer: AudioBuffer | null;
    connectedTo: unknown;
    startedAt: number | null;
    startedOffset: number | null;
    stopped: boolean;
    onended: (() => void) | null;
    connect: (target: unknown) => void;
    disconnect: () => void;
    start: (when?: number, offset?: number) => void;
    stop: () => void;
  }> = [];

  let mockCurrentTime = 10;
  let mockState: AudioContextState = "suspended";
  let suspendCalls = 0;
  let resumeCalls = 0;
  let closeCalls = 0;
  let srcAssignments = 0;
  let currentSrc = "";
  let audioPaused = true;
  let audioPlayCalls = 0;
  let audioPauseCalls = 0;
  let externalPauseCalls = 0;
  let revokedUrl: string | null = null;

  const mockCtx = {
    get currentTime() {
      return mockCurrentTime;
    },
    get state() {
      return mockState;
    },
    destination: mockDestination,
    createBufferSource: () => {
      const source = {
        buffer: null as AudioBuffer | null,
        connectedTo: null as unknown,
        startedAt: null as number | null,
        startedOffset: null as number | null,
        stopped: false,
        onended: null as (() => void) | null,
        connect: (target: unknown) => {
          source.connectedTo = target;
        },
        disconnect: () => {},
        start: (when = 0, offset = 0) => {
          source.startedAt = when;
          source.startedOffset = offset;
        },
        stop: () => {
          source.stopped = true;
        },
      };
      createdSources.push(source);
      return source;
    },
    resume: async () => {
      resumeCalls += 1;
      mockState = "running";
    },
    suspend: async () => {
      suspendCalls += 1;
      mockState = "suspended";
    },
    close: async () => {
      closeCalls += 1;
      mockState = "closed";
    },
    decodeAudioData: async (buf: ArrayBuffer) => ({ duration: buf.byteLength / 1000 } as AudioBuffer),
  } as unknown as AudioContext;

  const mockAudio = {
    preload: "",
    loop: false,
    muted: true,
    volume: 0,
    onplaying: null as (() => void) | null,
    onpause: null as ((event: Event) => void) | null,
    get src() {
      return currentSrc;
    },
    set src(value: string) {
      srcAssignments += 1;
      currentSrc = value;
    },
    get paused() {
      return audioPaused;
    },
    play: async () => {
      audioPlayCalls += 1;
      audioPaused = false;
    },
    pause: () => {
      audioPauseCalls += 1;
      audioPaused = true;
      mockAudio.onpause?.(new Event("pause"));
    },
  } as unknown as HTMLAudioElement;

  const player = createWebAudioStreamPlayer({
    createAudioContext: () => mockCtx,
    createAudioElement: () => mockAudio,
    createAnchorUrl: () => "blob:anchor-10s",
    revokeAnchorUrl: (url) => {
      revokedUrl = url;
    },
    onExternalPause: () => {
      externalPauseCalls += 1;
    },
  });

  // First sentence assigns anchor src once, loops, and connects speech to ctx.destination.
  let ended1 = 0;
  await player.playBuffer({ duration: 4.0 } as AudioBuffer, {
    onEnded: () => { ended1 += 1; },
  });
  assert.equal(srcAssignments, 1);
  assert.equal(currentSrc, "blob:anchor-10s");
  assert.equal(mockAudio.loop, true);
  assert.equal(mockAudio.muted, false);
  assert.equal(mockAudio.volume, 1);
  assert.equal(audioPlayCalls, 1);
  assert.equal(resumeCalls, 1);
  assert.equal(createdSources.length, 1);
  assert.equal(createdSources[0].connectedTo, mockDestination);
  assert.equal(createdSources[0].startedAt, 10);
  assert.equal(createdSources[0].startedOffset, 0);

  // Second sentence with a 450 ms pause reuses the exact same anchor without reassigning src.
  mockCurrentTime = 14;
  let ended2 = 0;
  await player.playBuffer({ duration: 5.0 } as AudioBuffer, {
    delayMs: 450,
    onEnded: () => { ended2 += 1; },
  });
  assert.equal(srcAssignments, 1);
  assert.equal(currentSrc, "blob:anchor-10s");
  assert.equal(createdSources.length, 2);
  assert.equal(createdSources[1].startedAt, 14.45);
  assert.equal(createdSources[1].startedOffset, 0);

  // Pausing during the scheduled silence gap yields offset 0 and does not trigger onExternalPause.
  mockCurrentTime = 14.2;
  const gapPause = player.pause();
  assert.equal(gapPause.hasActiveBuffer, true);
  assert.equal(gapPause.pausedAtSec, 0);
  assert.equal(ended1, 0);
  assert.equal(ended2, 0);
  assert.equal(audioPaused, true);
  assert.equal(mockState, "suspended");
  assert.equal(suspendCalls, 1);
  assert.equal(externalPauseCalls, 0);

  // Resuming starts cleanly at offset 0 and advances when finished.
  mockCurrentTime = 20;
  assert.equal(await player.resume(), true);
  assert.equal(createdSources.length, 3);
  assert.equal(createdSources[2].startedOffset, 0);
  assert.equal(audioPaused, false);

  // External OS pause (e.g., headphone unplug) notifies onExternalPause.
  mockAudio.onpause?.(new Event("pause"));
  assert.equal(externalPauseCalls, 1);

  // Mid-sentence pause records exact offset (1.75 s) and resume continues from 1.75 s.
  mockCurrentTime = 21.75;
  const midPause = player.pause();
  assert.equal(midPause.hasActiveBuffer, true);
  assert.equal(midPause.pausedAtSec, 1.75);
  assert.equal(ended2, 0);
  assert.equal(externalPauseCalls, 1);

  mockCurrentTime = 25;
  assert.equal(await player.resume(), true);
  assert.equal(createdSources.length, 4);
  assert.equal(createdSources[3].startedOffset, 1.75);
  createdSources[3].onended?.();
  assert.equal(ended2, 1);

  // holdStreamSilent stops active source without pausing anchor <audio> or changing src.
  let ended3 = 0;
  await player.playBuffer({ duration: 3.0 } as AudioBuffer, {
    onEnded: () => { ended3 += 1; },
  });
  const pauseCallsBeforeHold = audioPauseCalls;
  player.holdStreamSilent();
  assert.equal(createdSources[4].stopped, true);
  assert.equal(audioPauseCalls, pauseCallsBeforeHold);
  assert.equal(audioPaused, false);
  assert.equal(currentSrc, "blob:anchor-10s");
  createdSources[4].onended?.();
  assert.equal(ended3, 0);

  // stop pauses anchor <audio> and suspends AudioContext while retaining src.
  player.stop();
  assert.equal(audioPaused, true);
  assert.equal(mockState, "suspended");
  assert.equal(currentSrc, "blob:anchor-10s");
  assert.equal(externalPauseCalls, 1);

  // dispose closes AudioContext, revokes anchor URL, and clears src.
  player.dispose();
  assert.equal(closeCalls, 1);
  assert.equal(revokedUrl, "blob:anchor-10s");
  assert.equal(currentSrc, "");
});

test("createWebAudioStreamPlayer cold-start holdStreamSilent + unlock succeeds without aborting pending play()", async () => {
  let mockState: AudioContextState = "suspended";
  let audioPaused = true;
  let audioPlayCalls = 0;
  let audioPauseCalls = 0;
  let pendingPlay: { resolve: () => void; reject: (reason: unknown) => void } | null = null;

  const mockCtx = {
    currentTime: 0,
    get state() {
      return mockState;
    },
    destination: {} as AudioDestinationNode,
    createBufferSource: () => ({
      buffer: null,
      onended: null,
      connect: () => {},
      disconnect: () => {},
      start: () => {},
      stop: () => {},
    }),
    resume: async () => {
      mockState = "running";
    },
    suspend: async () => {
      mockState = "suspended";
    },
    close: async () => {
      mockState = "closed";
    },
    decodeAudioData: async (buf: ArrayBuffer) => ({ duration: buf.byteLength / 1000 } as AudioBuffer),
  } as unknown as AudioContext;

  const mockAudio = {
    preload: "",
    loop: false,
    muted: false,
    volume: 1,
    src: "",
    onplaying: null,
    onpause: null,
    get paused() {
      return audioPaused;
    },
    play: () => {
      audioPlayCalls += 1;
      return new Promise<void>((resolve, reject) => {
        pendingPlay = {
          resolve: () => {
            audioPaused = false;
            pendingPlay = null;
            resolve();
          },
          reject: (reason: unknown) => {
            pendingPlay = null;
            reject(reason);
          },
        };
        queueMicrotask(() => {
          pendingPlay?.resolve();
        });
      });
    },
    pause: () => {
      audioPauseCalls += 1;
      audioPaused = true;
      if (pendingPlay) {
        const abortError = new Error("The play() request was interrupted by a call to pause().");
        abortError.name = "AbortError";
        pendingPlay.reject(abortError);
      }
    },
  } as unknown as HTMLAudioElement;

  const player = createWebAudioStreamPlayer({
    createAudioContext: () => mockCtx,
    createAudioElement: () => mockAudio,
    createAnchorUrl: () => "blob:anchor-10s",
    revokeAnchorUrl: () => {},
  });

  // Cold-start ordering: holdStreamSilent() before unlock(), deduplicating concurrent unlock() calls.
  player.holdStreamSilent();
  const p1 = player.unlock();
  const p2 = player.unlock();
  assert.equal(audioPlayCalls, 1);
  assert.equal(audioPauseCalls, 0);
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);

  // Calling stop() while a new unlock() is pending safely resolves false without throwing,
  // and a subsequent unlock() recovers cleanly.
  audioPaused = true;
  const abortedUnlock = player.unlock();
  assert.equal(audioPlayCalls, 2);
  player.stop();
  assert.equal(await abortedUnlock, false);
  assert.equal(audioPauseCalls, 1);

  assert.equal(await player.unlock(), true);
  assert.equal(audioPlayCalls, 3);
  assert.equal(audioPaused, false);

  player.dispose();
});
