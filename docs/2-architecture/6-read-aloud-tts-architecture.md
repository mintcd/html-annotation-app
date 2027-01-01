# Read Aloud (TTS) architecture

Read Aloud lets users listen to any opened article inside the same-origin annotator iframe using a bring-your-own OpenAI-compatible text-to-speech server (local or remote). The feature follows the repository's **Functional Core + Headless Frame Plugin + UI Consumer** separation so pure text/cache/scheduling rules stay unit-testable in Node while DOM highlighting, Web Audio streaming, and server proxying stay thin at the edges.

## End-to-end playback pipeline

```mermaid
flowchart LR
    DOM["Iframe Document<br/>src/plugins/read-aloud/dom.ts<br/>extractDocumentSentences()"]
    CORE["Pure TTS Core<br/>src/plugins/read-aloud/tts.ts<br/>split · prefetch plan · LRU · retry · timing"]
    PLUGIN["Headless Plugin<br/>src/plugins/read-aloud/index.ts<br/>useReadAloudPlugin()"]
    LOCAL["Local TTS Server<br/>Direct browser fetch<br/>localhost / 127.0.0.1 / LAN"]
    PROXY["Stateless CORS Proxy<br/>/api/tts/voices · /api/tts/speech<br/>src/server/tts.ts"]
    STREAM["Web Audio + Anchor<br/>src/plugins/read-aloud/audioStream.ts<br/>AudioContext.destination + 10s looping &lt;audio src&gt;"]
    OS["OS Media Controls<br/>navigator.mediaSession<br/>Play · Pause · Prev · Next · Stop"]
    UI["UI &amp; Highlighting<br/>ReadAloudBar.tsx · CSS.highlights"]

    DOM --> PLUGIN
    CORE --> PLUGIN
    PLUGIN -->|"local URL"| LOCAL
    PLUGIN -->|"remote HTTPS URL"| PROXY
    LOCAL -->|"MP3 ArrayBuffer"| PLUGIN
    PROXY -->|"MP3 ArrayBuffer"| PLUGIN
    PLUGIN -->|"decoded AudioBuffer + pause offset"| STREAM
    STREAM --> OS
    PLUGIN --> UI
```

## Module inventory and ownership

| Layer | Module | Responsibility |
| --- | --- | --- |
| Pure core | [src/plugins/read-aloud/tts.ts](../../src/plugins/read-aloud/tts.ts) | Sentence splitting (`Intl.Segmenter` + abbreviation/math/quote guards), base URL normalization & local-host detection, voice normalization/sorting, pause & speed clamping, sequential lookahead planning (`planTtsPrefetchIndices`), history-preserving LRU eviction (`computeProtectedCacheIndices`, `selectAudioCacheEvictionKeys`), flicker-free transition state (`decideTtsTransitionLoading`), retry classification/backoff (`isRetryableTtsError`, `getTtsRetryDelayMs`), silent WAV fallback synthesis (`createSilentWavBytes`), and Web Audio pause-offset/remaining-delay math (`computeRemainingTransitionPauseMs`, `computeWebAudioPauseOffsetSec`). |
| DOM adapter | [src/plugins/read-aloud/dom.ts](../../src/plugins/read-aloud/dom.ts) | Article content selection (`findBestContentNode`), block/paragraph-aware sentence extraction with DOM `Text` node offsets, double-click/selection/viewport start-position resolution, and zero-DOM-mutation highlighting via `CSS.highlights` (`::highlight(annotation-read-aloud)`) with a block-attribute fallback. |
| Audio engine | [src/plugins/read-aloud/audioStream.ts](../../src/plugins/read-aloud/audioStream.ts) | `WebAudioStreamPlayer`: plays scheduled `AudioBufferSourceNode` speech clips directly through `AudioContext.destination` while keeping one persistent hidden looping 10-second near-silent WAV `<audio src>` element (`-90.3 dBFS`, `±1` LSB) pinned to satisfy Chrome for Android's `>= 5 s` `WebMediaPlayerImpl` MediaSession requirement, plus `onExternalPause` interruption sync. |
| Headless plugin | [src/plugins/read-aloud/index.ts](../../src/plugins/read-aloud/index.ts) | Registered in `FramePluginProvider` (`id: "read-aloud"`). Owns persisted settings (`localStorage`), 12-entry LRU audio cache with in-flight deduplication and retry/backoff, sequential FIFO 5-sentence lookahead queue, Web Audio stream orchestration (with single-`<audio src>` silent-WAV fallback), `navigator.mediaSession` metadata/handlers, `online`/`visibilitychange` recovery, and iframe double-click-to-read. |
| Server proxy | [src/server/tts.ts](../../src/server/tts.ts), [app/api/tts/voices/route.ts](../../app/api/tts/voices/route.ts), [app/api/tts/speech/route.ts](../../app/api/tts/speech/route.ts) | Authenticated, stateless Cloudflare Edge proxy for remote OpenAI-compatible TTS endpoints. Enforces SSRF protection via `validateOutboundUrl()`, forwards optional bearer auth, applies upstream timeouts (10 s voices, 30 s speech), and returns `cache-control: no-store`. |
| UI consumers | [components/ReadAloudBar.tsx](../../components/ReadAloudBar.tsx), [components/ReadAloudToggle.tsx](../../components/ReadAloudToggle.tsx) | Floating player bar (play/pause, previous/next, sentence counter, speed, pause sliders, voice/model selector, BYO server config) and toolbar toggle subscribing exclusively to `useReadAloud()`. |

## Core mechanics

### 1. Sentence extraction and zero-DOM-mutation highlighting
- `extractDocumentSentences()` walks the article body (`findBestContentNode(root)`), skips non-spoken elements (`script`, `style`, `svg`, `nav`, `footer`, form controls, hidden nodes), groups inline text by paragraph/block boundaries, and delegates sentence segmentation to `splitTextIntoSentences()`.
- Sentence splitting uses `Intl.Segmenter` (with regex fallback), merges false splits on abbreviations (`Dr.`, `Fig.`, `e.g.`), single initials, and closing punctuation, and splits overly long spans (`MAX_SENTENCE_CHARS = 420`) at natural clause boundaries while keeping exact DOM `Text` node start/end offsets.
- Active-sentence highlighting paints directly into the iframe's `CSS.highlights` registry (`READ_ALOUD_HIGHLIGHT_NAME = "annotation-read-aloud"`) so reading never mutates DOM `Text` nodes, never conflicts with `<span class="highlighted-text">` annotations, and never invalidates the cached `TextIndex`. Where `CSS.highlights` is unavailable, `createReadAloudHighlighter()` falls back to `data-annotation-read-aloud-active="true"` on the sentence's anchor block.

### 2. Local bypass vs. stateless remote CORS proxy
- `isLocalTtsBaseUrl()` detects loopback and LAN origins (`localhost`, `127.0.0.1`, `[::1]`, `.local`, RFC-1918 private IPs). Local servers are called **directly from the browser** so self-hosted engines (Kokoro-FastAPI, OpenedAI Speech, Piper) on the user's machine or LAN work without exposing them to the public internet.
- Remote public HTTPS servers route through `/api/tts/voices` and `/api/tts/speech` to avoid browser CORS blocks while keeping server URLs and API keys exclusively in the client's `localStorage` (sent per request over HTTPS, never stored in D1 or cookies). Server routes require an authenticated session and validate outbound targets with `validateOutboundUrl()`.

### 3. Sequential lookahead queue and history-preserving LRU cache
- **Lookahead (`planTtsPrefetchIndices`):** While playing sentence `i`, `startPrefetchQueue()` fetches upcoming sentences **sequentially (concurrency 1, FIFO)** up to `TTS_PREFETCH_MAX_SENTENCES = 5` sentences, bounded by `TTS_PREFETCH_MAX_CHARS = 16384` (always prefetching at least `TTS_PREFETCH_MIN_SENTENCES = 2` so a single long paragraph does not stall the immediate next sentence). Sequential ordering ensures sentence `i + 1` receives full TTS server throughput without head-of-line contention or rate-limit bursts.
- **In-flight deduplication:** `audioCacheRef` maps each `(baseUrl, model, voiceId, speed, text)` key to `{ promise, data }`. Advancing onto a sentence that is already being prefetched joins the existing in-flight promise rather than issuing a duplicate synthesis request; jumping outside the active window aborts only stale controllers.
- **History-preserving LRU (`TTS_MAX_AUDIO_CACHE_ENTRIES = 12`):** `computeProtectedCacheIndices()` protects the previous `TTS_HISTORY_CACHE_SENTENCES = 5` sentences, the current sentence, any in-flight fetches, and the active lookahead window so clicking Previous replays recent sentences instantly from memory.
- **Pre-decoding:** When using the Web Audio stream, prefetched MP3 `ArrayBuffer`s are decoded to `AudioBuffer`s ahead of time so sentence-to-sentence transitions incur zero decode latency.

### 4. Flicker-free transitions
- `decideTtsTransitionLoading()` prevents the play/pause button from flickering to a spinner or idle state between sentences:
  - **Cached audio:** stays `"playing"` immediately (`deferLoadingMs: null`).
  - **Continuous advance on uncached audio:** holds `"playing"` for a `TTS_CONTINUOUS_LOADING_GRACE_MS = 220` ms grace window before flipping to `"loading"`, absorbing fast in-flight prefetch completions cleanly while still surfacing genuine network stalls.
  - **Cold start on uncached audio (from `"idle"` or `"paused"`):** enters `"loading"` immediately for instant tap feedback.

### 5. Continuous Web Audio stream, background persistence, and steady device controls
- **Direct Web Audio + 10s MediaSession anchor (`audioStream.ts`):** `WebAudioStreamPlayer` plays speech `AudioBufferSourceNode`s directly through `AudioContext.destination` (avoiding WebRTC resampling and `audio.src` swaps) while running one hidden, looping 10-second 16-bit near-silent WAV (`createMediaSessionAnchorWavBytes()`, alternating `±1` LSB / `-90.3 dBFS`) on a DOM-attached `<audio src>` element whose `src` is assigned **once** per session.
  - Because Chromium on Android suppresses OS media notifications for `MediaStream` elements (`WebMediaPlayerMS`) and clips under ~5 seconds, the 10-second looping `<audio src>` (`WebMediaPlayerImpl`) keeps the OS media controller pinned steadily across short sentences and pauses.
  - Inter-sentence (`DEFAULT_SENTENCE_PAUSE_MS = 150`) and inter-paragraph (`DEFAULT_PARAGRAPH_PAUSE_MS = 450`) gaps are scheduled directly on the hardware `AudioContext` clock (`source.start(ctx.currentTime + delaySec)`), avoiding background `setTimeout` throttling.
  - If an uncached sentence takes time to fetch/decode, `holdStreamSilent()` stops the active speech node while leaving the looping `<audio>` anchor playing, and `computeRemainingTransitionPauseMs()` subtracts fetch duration from the configured pause so playback resumes immediately once audio arrives.
  - `pause()` records the exact mid-sentence offset (`computeWebAudioPauseOffsetSec`), suspends `AudioContext`, and pauses the anchor `<audio>` cleanly; `resume()` restarts from that exact offset. External OS pauses (calls, headphone unplug) invoke `onExternalPause` so speech pauses in lockstep.
  - On environments without Web Audio + Blob URL support, `index.ts` falls back transparently to single-`<audio src>` playback with in-memory silent WAV (`createSilentWavBytes`) gaps and keepalive loops.
- **OS `MediaSession` integration:** Keeps `MediaMetadata` (page title, formatted voice name, site hostname), `playbackState`, `setPositionState({ duration: Infinity, playbackRate: 1, position: 0 })` (live-stream mode so Android does not display a looping `0:00 → 0:10` seekbar), and `play` / `pause` / `previoustrack` / `nexttrack` / `stop` action handlers synced with plugin state.
- **Transient retry and connectivity recovery:** `fetchSentenceAudio()` retries retryable failures (`TypeError` network drops, HTTP `408`, `429`, `5xx`, empty audio) with abort-aware exponential backoff (`500 ms → 1500 ms → 3000 ms`, `TTS_FETCH_RETRY_DELAYS_MS`). `online` and `visibilitychange` listeners restart stalled prefetch queues and auto-recover a background network failure when connectivity returns.

## Related decisions

- [ADR010 — Client-side Read Aloud plugin with BYO TTS proxy, lookahead caching, and flicker-free transitions](../3-decisions/010-read-aloud-tts-pipeline-and-caching.md)
- [ADR011 — Continuous Web Audio MediaStream for background TTS playback and steady device controls](../3-decisions/011-continuous-audio-stream-for-background-tts.md)
