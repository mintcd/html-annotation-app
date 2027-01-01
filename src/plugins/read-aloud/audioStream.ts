import {
  computeWebAudioPauseOffsetSec,
  createMediaSessionAnchorWavBytes,
  TTS_MEDIA_SESSION_ANCHOR_MS,
} from "./tts.ts";

export type WebAudioStreamPlayOptions = {
  readonly offsetSec?: number;
  readonly delayMs?: number;
  readonly onEnded: () => void;
};

export type WebAudioStreamPauseResult = {
  readonly pausedAtSec: number;
  readonly hasActiveBuffer: boolean;
};

export interface WebAudioStreamPlayer {
  unlock(): Promise<boolean>;
  isReady(): boolean;
  decodeAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer>;
  playBuffer(buffer: AudioBuffer, options: WebAudioStreamPlayOptions): Promise<void>;
  holdStreamSilent(): void;
  pause(): WebAudioStreamPauseResult;
  resume(): Promise<boolean>;
  stop(): void;
  dispose(): void;
}

export type WebAudioStreamPlayerDeps = {
  readonly createAudioContext?: () => AudioContext;
  readonly createAudioElement?: () => HTMLAudioElement;
  readonly createAnchorUrl?: () => string | null;
  readonly revokeAnchorUrl?: (url: string) => void;
  readonly onExternalPause?: () => void;
};

type AudioContextConstructor = new () => AudioContext;

function resolveAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function syncLivePositionState(): void {
  if (
    typeof navigator === "undefined"
    || !("mediaSession" in navigator)
    || !navigator.mediaSession
    || typeof navigator.mediaSession.setPositionState !== "function"
  ) {
    return;
  }

  try {
    navigator.mediaSession.setPositionState({
      duration: Number.POSITIVE_INFINITY,
      playbackRate: 1,
      position: 0,
    });
  } catch {
    // Ignore browsers that reject Infinity duration in setPositionState.
  }
}

export function supportsWebAudioStream(): boolean {
  if (typeof window === "undefined" || typeof Audio === "undefined") {
    return false;
  }
  if (!resolveAudioContextConstructor()) {
    return false;
  }
  return (
    typeof Blob !== "undefined"
    && typeof URL !== "undefined"
    && typeof URL.createObjectURL === "function"
  );
}

/**
 * Continuous Web Audio speech player paired with a single persistent looping
 * 10-second near-silent WAV `<audio src>` MediaSession anchor.
 *
 * Speech `AudioBufferSourceNode`s play directly through `ctx.destination` for
 * sample-accurate inter-sentence pauses, exact mid-sentence pause/resume, and
 * zero resampling. Meanwhile, the hidden looping `<audio>` element satisfies
 * Chrome for Android's `WebMediaPlayerImpl` `>= 5 s` persistent audio focus
 * requirement so the OS media controller appears once and never flickers across
 * sentences (`MediaSession` reports `duration: Infinity` live mode).
 */
export function createWebAudioStreamPlayer(
  deps?: WebAudioStreamPlayerDeps,
): WebAudioStreamPlayer {
  let ctx: AudioContext | null = null;
  let audio: HTMLAudioElement | null = null;
  let anchorUrl: string | null = null;
  let audioAttachedToDom = false;
  let internalPause = false;

  let activeSource: AudioBufferSourceNode | null = null;
  let activeBuffer: AudioBuffer | null = null;
  let activeOnEnded: (() => void) | null = null;
  let activeBaseOffsetSec = 0;
  let activeScheduledStartSec = 0;
  let pausedOffsetSec = 0;
  let isPaused = false;
  let playbackToken = 0;
  let unlockGeneration = 0;
  let pendingUnlockPromise: Promise<boolean> | null = null;
  let disposed = false;

  const ensurePipeline = (): boolean => {
    if (disposed) return false;
    if (ctx && audio && anchorUrl) return true;

    let createdUrl: string | null = null;
    try {
      const nextCtx = deps?.createAudioContext
        ? deps.createAudioContext()
        : (() => {
            const AudioCtx = resolveAudioContextConstructor();
            if (!AudioCtx) return null;
            return new AudioCtx();
          })();
      if (!nextCtx) return false;

      createdUrl = deps?.createAnchorUrl
        ? deps.createAnchorUrl()
        : (() => {
            if (
              typeof Blob === "undefined"
              || typeof URL === "undefined"
              || typeof URL.createObjectURL !== "function"
            ) {
              return null;
            }
            const wav = createMediaSessionAnchorWavBytes(TTS_MEDIA_SESSION_ANCHOR_MS);
            return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
          })();
      if (!createdUrl) {
        void nextCtx.close().catch(() => {});
        return false;
      }

      const nextAudio = deps?.createAudioElement
        ? deps.createAudioElement()
        : new Audio();
      nextAudio.preload = "auto";
      nextAudio.loop = true;
      nextAudio.muted = false;
      nextAudio.volume = 1;
      nextAudio.src = createdUrl;
      nextAudio.onplaying = () => {
        if (!disposed) {
          syncLivePositionState();
        }
      };
      nextAudio.onpause = () => {
        if (disposed || internalPause || isPaused || !activeBuffer) return;
        deps?.onExternalPause?.();
      };

      if (!deps?.createAudioElement && typeof document !== "undefined" && document.body) {
        nextAudio.hidden = true;
        nextAudio.setAttribute("aria-hidden", "true");
        nextAudio.style.display = "none";
        document.body.appendChild(nextAudio);
        audioAttachedToDom = true;
      }

      ctx = nextCtx;
      anchorUrl = createdUrl;
      audio = nextAudio;
      return true;
    } catch {
      if (createdUrl) {
        try {
          if (deps?.revokeAnchorUrl) {
            deps.revokeAnchorUrl(createdUrl);
          } else if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(createdUrl);
          }
        } catch {
          // Ignore revoke failures.
        }
      }
      return false;
    }
  };

  const pauseAnchorElement = (): void => {
    if (!audio) return;
    internalPause = true;
    try {
      audio.pause();
    } catch {
      // Ignore pause errors during cleanup.
    } finally {
      internalPause = false;
    }
  };

  const stopActiveSource = (): void => {
    const source = activeSource;
    activeSource = null;
    if (!source) return;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // Source may have already stopped or not started yet.
    }
    try {
      source.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
  };

  const startSource = (
    buffer: AudioBuffer,
    offsetSec: number,
    delaySec: number,
    onEnded: () => void,
  ): void => {
    if (!ctx || disposed) return;

    const myToken = ++playbackToken;
    stopActiveSource();

    const duration = Number.isFinite(buffer.duration) ? Math.max(0, buffer.duration) : 0;
    const clampedOffset = Math.min(Math.max(0, offsetSec), duration);
    if (duration <= 0 || clampedOffset >= duration - 0.005) {
      activeBuffer = null;
      activeOnEnded = null;
      activeBaseOffsetSec = 0;
      activeScheduledStartSec = 0;
      pausedOffsetSec = 0;
      isPaused = false;
      queueMicrotask(() => {
        if (playbackToken === myToken && !disposed) {
          onEnded();
        }
      });
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startSec = ctx.currentTime + Math.max(0, delaySec);
    activeSource = source;
    activeBuffer = buffer;
    activeOnEnded = onEnded;
    activeBaseOffsetSec = clampedOffset;
    activeScheduledStartSec = startSec;
    pausedOffsetSec = clampedOffset;
    isPaused = false;

    source.onended = () => {
      if (playbackToken !== myToken || disposed) return;
      activeSource = null;
      activeBuffer = null;
      activeOnEnded = null;
      activeBaseOffsetSec = 0;
      activeScheduledStartSec = 0;
      pausedOffsetSec = 0;
      isPaused = false;
      onEnded();
    };

    source.start(startSec, clampedOffset);
  };

  const unlock = (): Promise<boolean> => {
    if (pendingUnlockPromise) {
      return pendingUnlockPromise;
    }
    if (!ensurePipeline() || !ctx || !audio) {
      return Promise.resolve(false);
    }

    const activeCtx = ctx;
    const activeAudio = audio;
    const myGen = unlockGeneration;

    // Start both resume() and play() synchronously within the user gesture turn
    // so mobile Chrome and Safari unlock Web Audio and the looping anchor together.
    const resumePromise = activeCtx.state === "suspended"
      ? activeCtx.resume().catch(() => {})
      : Promise.resolve();
    const playPromise = activeAudio.paused
      ? activeAudio.play().then(() => true, () => false)
      : Promise.resolve(true);

    const unlockPromise = Promise.all([resumePromise, playPromise])
      .then(([, played]) => {
        const ok = played && !disposed && unlockGeneration === myGen;
        if (ok) {
          syncLivePositionState();
        }
        return ok;
      })
      .finally(() => {
        if (unlockGeneration === myGen) {
          pendingUnlockPromise = null;
        }
      });

    pendingUnlockPromise = unlockPromise;
    return unlockPromise;
  };

  const isReady = (): boolean => Boolean(ctx && audio && anchorUrl && !disposed);

  const decodeAudio = async (arrayBuffer: ArrayBuffer): Promise<AudioBuffer> => {
    if (!ensurePipeline() || !ctx) {
      throw new Error("Web Audio decoding is unavailable in this browser.");
    }
    // Slice so the caller's cached ArrayBuffer is never detached by decodeAudioData.
    return ctx.decodeAudioData(arrayBuffer.slice(0));
  };

  const playBuffer = async (
    buffer: AudioBuffer,
    options: WebAudioStreamPlayOptions,
  ): Promise<void> => {
    const ok = await unlock();
    if (!ok || disposed) {
      throw new Error("Audio playback is unavailable.");
    }
    startSource(
      buffer,
      options.offsetSec ?? 0,
      Math.max(0, options.delayMs ?? 0) / 1000,
      options.onEnded,
    );
  };

  const holdStreamSilent = (): void => {
    playbackToken += 1;
    stopActiveSource();
    activeBuffer = null;
    activeOnEnded = null;
    activeBaseOffsetSec = 0;
    activeScheduledStartSec = 0;
    pausedOffsetSec = 0;
    isPaused = false;
  };

  const stop = (): void => {
    playbackToken += 1;
    unlockGeneration += 1;
    pendingUnlockPromise = null;
    stopActiveSource();
    activeBuffer = null;
    activeOnEnded = null;
    activeBaseOffsetSec = 0;
    activeScheduledStartSec = 0;
    pausedOffsetSec = 0;
    isPaused = false;
    pauseAnchorElement();
    if (ctx && ctx.state === "running") {
      void ctx.suspend().catch(() => {});
    }
  };

  const pause = (): WebAudioStreamPauseResult => {
    if (!ctx || !activeBuffer) {
      stop();
      return { pausedAtSec: 0, hasActiveBuffer: false };
    }

    const pausedAtSec = computeWebAudioPauseOffsetSec({
      baseOffsetSec: activeBaseOffsetSec,
      scheduledStartSec: activeScheduledStartSec,
      currentTimeSec: ctx.currentTime,
      durationSec: activeBuffer.duration,
    });

    playbackToken += 1;
    unlockGeneration += 1;
    pendingUnlockPromise = null;
    stopActiveSource();
    pausedOffsetSec = pausedAtSec;
    isPaused = true;

    pauseAnchorElement();
    if (ctx.state === "running") {
      void ctx.suspend().catch(() => {});
    }

    return { pausedAtSec, hasActiveBuffer: true };
  };

  const resume = async (): Promise<boolean> => {
    if (disposed || !isPaused || !activeBuffer || !activeOnEnded) {
      return false;
    }

    const targetBuffer = activeBuffer;
    const targetOffset = pausedOffsetSec;
    const targetOnEnded = activeOnEnded;

    const ok = await unlock();
    if (!ok || disposed || !isPaused || activeBuffer !== targetBuffer) {
      return false;
    }

    startSource(targetBuffer, targetOffset, 0, targetOnEnded);
    return true;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    stop();

    if (audio) {
      audio.onplaying = null;
      audio.onpause = null;
      try {
        audio.src = "";
      } catch {
        // Ignore cleanup errors.
      }
      if (audioAttachedToDom) {
        try {
          audio.remove();
        } catch {
          // Ignore DOM removal errors.
        }
        audioAttachedToDom = false;
      }
      audio = null;
    }
    if (anchorUrl) {
      const revokingUrl = anchorUrl;
      anchorUrl = null;
      try {
        if (deps?.revokeAnchorUrl) {
          deps.revokeAnchorUrl(revokingUrl);
        } else if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          URL.revokeObjectURL(revokingUrl);
        }
      } catch {
        // Ignore revoke failures.
      }
    }
    if (ctx) {
      const closingCtx = ctx;
      ctx = null;
      void closingCtx.close().catch(() => {});
    }
  };

  return {
    unlock,
    isReady,
    decodeAudio,
    playBuffer,
    holdStreamSilent,
    pause,
    resume,
    stop,
    dispose,
  };
}
