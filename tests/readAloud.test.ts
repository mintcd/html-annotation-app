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
import {
  buildTtsEndpointUrl,
  clampTtsPauseMs,
  computeProtectedCacheIndices,
  computeTransitionPauseMs,
  decideTtsTransitionLoading,
  formatTtsVoiceLabel,
  formatTtsVoiceName,
  isLocalTtsBaseUrl,
  MAX_TTS_INPUT_CHARS,
  normalizeCustomTtsBaseUrl,
  normalizeTtsVoices,
  planTtsPrefetchIndices,
  resolveVoiceSelection,
  selectAudioCacheEvictionKeys,
  splitTextIntoSentences,
  TTS_CONTINUOUS_LOADING_GRACE_MS,
  TTS_MAX_AUDIO_CACHE_ENTRIES,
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
