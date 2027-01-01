# ADR010 - Client-side Read Aloud plugin with BYO TTS proxy, lookahead caching, and flicker-free transitions

* **Status:** Accepted
* **Date:** 2027-01-01

## Context

Readers often want to listen to saved long-form articles directly inside Annotation Studio while following along with highlights and taking notes. Building Read Aloud on top of the existing annotator iframe introduced four linked design constraints:

1. **TTS backend & privacy:** Bundling a hosted third-party TTS API key in the Worker creates unbounded billing exposure, while browser `speechSynthesis` voices are robotic and inconsistent across devices. Users increasingly self-host OpenAI-compatible TTS engines (Kokoro-FastAPI, OpenedAI Speech, Piper) locally or behind their own HTTPS endpoints, where browser CORS rules block remote cross-origin fetches unless proxied.
2. **Non-invasive sentence highlighting:** Highlighting the currently spoken sentence must not mutate DOM `Text` nodes, or it would interfere with `<span class="highlighted-text">` annotations and invalidate the cached `TextIndex` ([ADR009](./009-highlight-rendering-and-responsiveness.md)).
3. **Latency on heterogeneous sentence lengths:** Fetching each sentence only after the previous sentence finishes causes audible stalls whenever a short sentence is followed by a long sentence (which takes several seconds to synthesize). Conversely, firing all upcoming sentences in parallel saturates single-GPU/CPU local TTS servers and triggers upstream rate limits, while evicting played audio immediately forces re-synthesis whenever a user taps Previous.
4. **Control-bar state flicker:** Resetting playback state or flipping immediately to `"loading"` between consecutive sentences makes the play/pause button flash back to idle or a spinner on every sentence boundary, breaking the illusion of continuous reading.

## Decisions

We implemented Read Aloud as a headless frame plugin (`src/plugins/read-aloud/`) with four core decisions:

1. **BYO OpenAI-compatible TTS with local direct fetch + stateless CORS proxy:**
   - Store server `baseUrl`, optional `apiKey`, voice, model, speed, and pause preferences locally in `localStorage` (never persisted to D1).
   - Detect loopback/LAN hosts via `isLocalTtsBaseUrl()` and call them directly from the browser so local TTS servers work with zero cloud exposure.
   - Proxy remote public HTTPS servers through authenticated, stateless Edge routes (`/api/tts/voices`, `/api/tts/speech`) guarded by `validateOutboundUrl()` SSRF protection and `cache-control: no-store`.
2. **Sentence-level extraction with zero-DOM-mutation `CSS.highlights`:**
   - Extract sentences from `findBestContentNode(root)` in `src/plugins/read-aloud/dom.ts` using `Intl.Segmenter` plus abbreviation/math/quote guards (`splitTextIntoSentences()`), preserving paragraph boundaries for configurable sentence (`150 ms`) and paragraph (`450 ms`) pauses.
   - Paint the active sentence using `CSS.highlights` (`::highlight(annotation-read-aloud)`), falling back to a block-level `data-annotation-read-aloud-active` attribute only on browsers without Custom Highlight support.
3. **Sequential FIFO 5-sentence lookahead queue + 12-entry history-preserving LRU cache:**
   - `planTtsPrefetchIndices()` schedules up to `TTS_PREFETCH_MAX_SENTENCES = 5` upcoming sentences sequentially (concurrency `1`, FIFO) within a `TTS_PREFETCH_MAX_CHARS = 16384` character budget (always prefetching at least `TTS_PREFETCH_MIN_SENTENCES = 2`).
   - `audioCacheRef` deduplicates in-flight promises per `(baseUrl, model, voiceId, speed, text)` key and retains up to `TTS_MAX_AUDIO_CACHE_ENTRIES = 12` entries, protecting the last `TTS_HISTORY_CACHE_SENTENCES = 5` sentences plus the current sentence, in-flight requests, and active lookahead window (`computeProtectedCacheIndices()`, `selectAudioCacheEvictionKeys()`).
4. **Flicker-free transition state machine (`decideTtsTransitionLoading()`):**
   - Cached transitions stay in `"playing"` synchronously without entering `"loading"`.
   - Continuous advances onto uncached audio hold `"playing"` for a `TTS_CONTINUOUS_LOADING_GRACE_MS = 220` ms grace window before flipping to `"loading"`, while cold starts from `"idle"`/`"paused"` show `"loading"` immediately.

## Options Considered

* **Option 1: BYO OpenAI-compatible TTS + sequential FIFO 5-sentence lookahead + 12-entry history-preserving LRU + 220 ms loading grace window (Chosen)**
  * *Pros:* Zero server billing risk or credential storage in D1; works with both local LAN engines and remote HTTPS APIs; prevents head-of-line contention on self-hosted TTS servers while keeping the next several sentences warm; instant skip-back on the last 5 sentences; smooth, flicker-free UI transitions.
  * *Cons:* Requires users to configure a TTS server URL once; sequential prefetching warms the queue one sentence at a time rather than instantaneously filling all 5 slots on cold start.

* **Option 2: Browser Web Speech API (`window.speechSynthesis`)**
  * *Pros:* Zero setup, offline out of the box, no proxy needed.
  * *Cons:* Voice quality is low and inconsistent across platforms; `onboundary` events are broken or missing on several mobile browsers; no reliable background audio focus or MediaSession control.

* **Option 3: Synthesize full paragraphs/articles in one request, or fire parallel N-way prefetches**
  * *Pros:* Fewer HTTP requests (full-article) or faster cold cache fill (parallel).
  * *Cons:* Full-article requests cause long time-to-first-audio, lose sentence-level highlight sync (without word timestamps unsupported by most OpenAI-compatible servers), and exceed server input limits; parallel N-way bursts starve sentence `i + 1` behind sentences `i + 2..i + 5` on single-worker TTS servers and trigger `429` rate limits.

## Consequences

* **Positive:** High-quality neural TTS works seamlessly against both local and hosted OpenAI-compatible servers; short-to-long sentence transitions stay gapless; tapping Previous replays recent sentences instantaneously; the Read Aloud bar stays free of idle/spinner flicker between sentences; active reading never mutates annotation DOM spans.
* **Negative / Trade-offs:** Keeping up to 12 cached sentences in memory uses a modest transient memory footprint (cleared on document change, server config change, or unmount). Continuous background persistence and OS media controller stability required a dedicated streaming transport decision documented in [ADR011](./011-continuous-audio-stream-for-background-tts.md).
* **Implementation:** [src/plugins/read-aloud/tts.ts](../../src/plugins/read-aloud/tts.ts), [src/plugins/read-aloud/dom.ts](../../src/plugins/read-aloud/dom.ts), [src/plugins/read-aloud/index.ts](../../src/plugins/read-aloud/index.ts), [src/server/tts.ts](../../src/server/tts.ts), [app/api/tts/voices/route.ts](../../app/api/tts/voices/route.ts), [app/api/tts/speech/route.ts](../../app/api/tts/speech/route.ts), [components/ReadAloudBar.tsx](../../components/ReadAloudBar.tsx), and [tests/readAloud.test.ts](../../tests/readAloud.test.ts).
