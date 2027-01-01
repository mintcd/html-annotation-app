# ADR011 - Web Audio speech playback with a persistent looping MediaSession anchor

* **Status:** Accepted
* **Date:** 2027-01-01

## Context

Sentence-by-sentence TTS playback initially loaded each sentence as a separate `blob:` MP3 URL by reassigning `audio.src` on one `HTMLAudioElement`, using `setTimeout` (and subsequently short `150 ms`/`450 ms` silent WAV clips) between sentences. Testing on Android exposed three distinct Chromium/OS behaviors:

1. **Background playback drops and network errors:** Zero-audio `setTimeout` gaps between clips allowed the OS to revoke audio focus, throttle JavaScript timers, and drop idle network sockets—producing `"Could not reach the TTS server. Check the server URL, API key, and connection."` (`TypeError` from `fetch`).
2. **Per-sentence `audio.src` resets & flickering controller:** Even with `navigator.mediaSession` and short silent WAV gaps, reassigning `audio.src` tore down and reloaded the media pipeline on every sentence. Because OS media hubs (Android Chrome, iOS Lock Screen, Windows SMTC, macOS Now Playing) suppress clips under ~5 seconds, `150 ms`/`450 ms` silent WAVs and short sentences caused the device media controller to appear and disappear on every sentence with a jumping progress bar.
3. **Android suppresses `<audio srcObject={MediaStream}>` notifications:** Routing Web Audio through `MediaStreamAudioDestinationNode` into `<audio>.srcObject` uses Chromium's `WebMediaPlayerMS` pipeline, which real Android Chrome testing confirmed does **not** spawn a persistent OS media notification controller.

## Decisions

We will drive Read Aloud playback through **direct Web Audio API output (`AudioContext.destination`) paired with one persistent looping 10-second near-silent WAV `<audio src>` MediaSession anchor**, plus `MediaSession` live-stream state, retry/backoff, and connectivity recovery:

1. **Direct Web Audio speech + 10-second looping `<audio src>` anchor (`src/plugins/read-aloud/audioStream.ts`):**
   - Decode cached sentence MP3 `ArrayBuffer`s to `AudioBuffer`s (pre-decoded during lookahead prefetching) and play each `AudioBufferSourceNode` directly into `ctx.destination` with hardware-clock scheduling (`source.start(ctx.currentTime + delaySec, offsetSec)`), giving sample-accurate sentence/paragraph pauses immune to background `setTimeout` throttling and avoiding WebRTC/MediaStream resampling.
   - Generate one in-memory 10-second 16-bit signed mono PCM WAV (`createMediaSessionAnchorWavBytes()`, alternating `+1` / `-1` LSB = `-90.3 dBFS`, zero DC bias, non-zero sample energy so silence-skip heuristics keep it active).
   - Attach that blob URL once to a single hidden, DOM-attached `<audio src={anchorUrl} loop>` (`muted = false`, `volume = 1`, `preload = "auto"`). Its `src` is never swapped during the reading session, satisfying Chrome for Android's `>= 5 s` `WebMediaPlayerImpl` requirement so the OS media controller appears once and stays steady.
   - Wire `audio.onpause` → `onExternalPause` (ignoring our own `internalPause` calls) so OS interruptions (incoming calls, headphone unplug) pause Web Audio speech in lockstep.
   - Subtract elapsed fetch/decode time from the configured transition pause (`computeRemainingTransitionPauseMs()`) when an uncached sentence arrives late, and record exact mid-sentence pause offsets (`computeWebAudioPauseOffsetSec()`) on pause so resume continues seamlessly.
   - Deduplicate concurrent `unlock()` calls with a generation guard and always call `holdStreamSilent()` *before* `unlock()` inside `playAtIndex()` so cold starts never abort their own pending `audio.play()`.
   - Keep the previous single-`<audio src>` + silent-WAV path (`createSilentWavBytes()`) as an automatic runtime fallback only when Web Audio or Blob URL creation is unavailable.
2. **Device media controls (`navigator.mediaSession`):**
   - Publish `MediaMetadata` (document title, formatted voice name, site hostname), keep `playbackState` synced (`"playing"` across `"playing"`/`"loading"`, `"paused"`, `"none"`), and bind `play`, `pause`, `previoustrack`, `nexttrack`, and `stop` handlers.
   - Call `navigator.mediaSession.setPositionState({ duration: Infinity, playbackRate: 1, position: 0 })` (and clear it on idle/close) so Android treats the anchor as a live stream instead of drawing a looping `0:00 → 0:10` seekbar.
3. **Abort-aware retry/backoff and automatic recovery:**
   - Classify transient failures in pure `isRetryableTtsError()` (`TypeError`, HTTP `408`, `429`, `5xx`, empty audio; never `AbortError` or non-retryable `4xx`) and retry in `fetchSentenceAudio()` with `TTS_FETCH_RETRY_DELAYS_MS = [500, 1500, 3000]`.
   - Listen to `window` `"online"` and `document` `"visibilitychange"` (`visible`) to resume a suspended `AudioContext`, restart stalled prefetch queues, and automatically recover a transient background `TypeError` failure (`networkRecoveryIndexRef`, cleared on any manual stop/pause/navigation).

## Options Considered

* **Option 1: Single `<audio src>` swapping per-sentence MP3 blobs + short silent WAV gaps**
  * *Pros:* Zero PCM decode memory; native hardware MP3 playback.
  * *Cons:* Every `audio.src` swap resets the browser media pipeline, and sub-5-second clips cause OS media controllers to flash in and out with a jumping per-sentence progress bar.

* **Option 2: Web Audio `MediaStreamAudioDestinationNode` → `<audio srcObject>`**
  * *Pros:* Single `srcObject` assignment across all sentences; exact hardware-clock pauses.
  * *Cons:* Uses Chromium's `WebMediaPlayerMS` pipeline, which Chrome for Android suppresses from spawning a persistent OS media notification controller.

* **Option 3: Direct `AudioContext.destination` speech + persistent looping 10-second near-silent WAV `<audio src>` anchor (Chosen)**
  * *Pros:* Uses `WebMediaPlayerImpl` with a `10 s` (`>= 5 s`) non-zero-energy media resource so Chrome for Android shows one rock-solid persistent controller; zero `audio.src` swaps across sentences or pauses; crystal-clear direct Web Audio playback with exact pauses and mid-sentence pause/resume; `setPositionState({ duration: Infinity })` suppresses the looping `0:00 → 0:10` bar.
  * *Cons:* Decodes cached sentences to float32 PCM (~1 MB per 10 s of mono 24 kHz audio; bounded to ~5–12 MB by the 12-entry LRU cache); renders as a `LIVE` stream without a scrubbable total-document progress bar; ~160 KB in-memory anchor WAV blob (revoked on unmount).

* **Option 4: MediaSource Extensions (`MediaSource` / `ManagedMediaSource` + `SourceBuffer("audio/mpeg")`) MP3 concatenation**
  * *Pros:* Lowest CPU/memory footprint and native hardware MP3 decoding on one `<audio>` element.
  * *Cons:* Requires stripping ID3v2/Xing headers and synthesizing matching silent MPEG Layer 3 frames for every TTS server's sample rate/channel mode/bitrate; lacks universal support across older iOS Safari versions without a fallback; finite MSE duration jumps backward whenever newly prefetched sentences append.

## Consequences

* **Positive:** Android Chrome, Desktop, and iOS media controllers appear once and stay pinned across short sentences, paragraph gaps, and slow fetches; inter-sentence pauses are sample-accurate on the audio thread; external OS pauses (phone calls, headphone unplug) pause speech cleanly; transient network drops and `429`/`5xx` blips recover automatically.
* **Negative / Trade-offs:** Slightly higher transient RAM per cached sentence compared to compressed MP3 blobs (mitigated by the 12-entry LRU bound and cleanup on document change/unmount); iOS Safari can still suspend long screen-off JavaScript network fetches after prolonged idle regardless of web audio architecture, though waking the tab or regaining connectivity automatically recovers playback.
* **Implementation:** [src/plugins/read-aloud/audioStream.ts](../../src/plugins/read-aloud/audioStream.ts), [src/plugins/read-aloud/tts.ts](../../src/plugins/read-aloud/tts.ts), [src/plugins/read-aloud/index.ts](../../src/plugins/read-aloud/index.ts), and [tests/readAloud.test.ts](../../tests/readAloud.test.ts).
