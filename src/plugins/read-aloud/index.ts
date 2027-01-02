"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import {
  createReadAloudHighlighter,
  extractDocumentSentences,
  findFirstVisibleSentenceIndex,
  findSentenceIndexAtPoint,
  findSentenceIndexForSelection,
  type ReadAloudHighlighter,
  type ReadAloudSentence,
} from "./dom.ts";
import {
  createWebAudioStreamPlayer,
  supportsWebAudioStream,
  type WebAudioStreamPlayer,
} from "./audioStream.ts";
import {
  buildTtsEndpointUrl,
  clampTtsPauseMs,
  clampTtsSpeed,
  computeProtectedCacheIndices,
  computeRemainingTransitionPauseMs,
  computeTransitionPauseMs,
  computeWebAudioPauseOffsetSec,
  createSilentWavBytes,
  decideTtsTransitionLoading,
  DEFAULT_PARAGRAPH_PAUSE_MS,
  DEFAULT_SENTENCE_PAUSE_MS,
  DEFAULT_TTS_MODEL,
  DEFAULT_TTS_SPEED,
  DEFAULT_TTS_VOICE_ID,
  formatTtsVoiceName,
  getTtsRetryDelayMs,
  isLocalTtsBaseUrl,
  isRetryableTtsError,
  MAX_TTS_PAUSE_MS,
  normalizeCustomTtsBaseUrl,
  normalizeTtsVoices,
  planTtsPrefetchIndices,
  resolveVoiceSelection,
  selectAudioCacheEvictionKeys,
  TTS_MAX_AUDIO_CACHE_ENTRIES,
  TTS_SILENCE_KEEPALIVE_MS,
  type TtsServerConfig,
  type TtsVoice,
} from "./tts.ts";

const SERVER_URL_STORAGE_KEY = "anno.readAloud.serverUrl";
const API_KEY_STORAGE_KEY = "anno.readAloud.apiKey";
const VOICE_STORAGE_KEY = "anno.readAloud.voice";
const MODEL_STORAGE_KEY = "anno.readAloud.model";
const SPEED_STORAGE_KEY = "anno.readAloud.speed";
const SENTENCE_PAUSE_STORAGE_KEY = "anno.readAloud.sentencePauseMs";
const PARAGRAPH_PAUSE_STORAGE_KEY = "anno.readAloud.paragraphPauseMs";
const INTERACTIVE_DOUBLE_CLICK_SELECTOR =
  "input, textarea, select, button, [contenteditable='true'], [contenteditable='']";

export type ReadAloudStatus = "idle" | "loading" | "playing" | "paused" | "error";

export type ReadAloudSentenceItem = {
  readonly index: number;
  readonly paragraphIndex: number;
  readonly text: string;
};

export type UpdateTtsServerResult =
  | { readonly ok: true; readonly baseUrl: string }
  | { readonly ok: false; readonly error: string };

export type ReadAloudPluginState = {
  readonly open: boolean;
  readonly available: boolean;
  readonly configured: boolean;
  readonly status: ReadAloudStatus;
  readonly sentences: readonly ReadAloudSentenceItem[];
  readonly currentIndex: number;
  readonly currentSentence: ReadAloudSentenceItem | null;
  readonly voices: readonly TtsVoice[];
  readonly voicesLoading: boolean;
  readonly voicesError: string | null;
  readonly serverUrl: string;
  readonly apiKey: string;
  readonly voiceId: string;
  readonly model: string;
  readonly speed: number;
  readonly sentencePauseMs: number;
  readonly paragraphPauseMs: number;
  readonly error: string | null;
  readonly openBar: () => void;
  readonly toggleBar: () => void;
  readonly close: () => void;
  readonly play: (startIndex?: number) => void;
  readonly pause: () => void;
  readonly togglePlayPause: () => void;
  readonly stop: () => void;
  readonly next: () => void;
  readonly previous: () => void;
  readonly jumpTo: (index: number) => void;
  readonly setVoice: (voiceId: string, model?: string) => void;
  readonly setModel: (model: string) => void;
  readonly setSpeed: (speed: number) => void;
  readonly setSentencePauseMs: (ms: number) => void;
  readonly setParagraphPauseMs: (ms: number) => void;
  readonly updateServerConfig: (baseUrl: string, apiKey: string) => UpdateTtsServerResult;
  readonly clearServerConfig: () => void;
  readonly reloadVoices: () => Promise<void>;
};

type CachedAudioData = {
  readonly arrayBuffer: ArrayBuffer;
  readonly mimeType: string;
  audioBuffer?: AudioBuffer;
  objectUrl?: string;
};

type CachedAudioEntry = {
  promise: Promise<CachedAudioData>;
  data?: CachedAudioData;
};

function getFallbackObjectUrl(data: CachedAudioData): string | null {
  if (data.objectUrl) return data.objectUrl;
  if (
    typeof Blob === "undefined"
    || typeof URL === "undefined"
    || typeof URL.createObjectURL !== "function"
  ) {
    return null;
  }
  const blob = new Blob([data.arrayBuffer], { type: data.mimeType || "audio/mpeg" });
  data.objectUrl = URL.createObjectURL(blob);
  return data.objectUrl;
}

function readStoredString(key: string, fallback = ""): string {
  if (typeof window === "undefined") return fallback;
  try {
    return window.localStorage.getItem(key)?.trim() || fallback;
  } catch {
    return fallback;
  }
}

function readStoredSpeed(): number {
  if (typeof window === "undefined") return DEFAULT_TTS_SPEED;
  try {
    const raw = window.localStorage.getItem(SPEED_STORAGE_KEY);
    if (!raw) return DEFAULT_TTS_SPEED;
    return clampTtsSpeed(Number(raw));
  } catch {
    return DEFAULT_TTS_SPEED;
  }
}

function readStoredPauseMs(key: string, fallback: number): number {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null || raw === "") return fallback;
    return clampTtsPauseMs(Number(raw), fallback);
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    if (value) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function isInteractiveDoubleClickTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Node).nodeType !== "number") return false;
  const node = target as Node;
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (!element || typeof element.closest !== "function") return false;
  return Boolean(element.closest(INTERACTIVE_DOUBLE_CLICK_SELECTOR));
}

class TtsHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "TtsHttpError";
    this.status = status;
  }
}

function createAbortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function delayWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function resolveMediaSessionAlbum(pageUrl: string): string {
  try {
    const hostname = new URL(pageUrl).hostname;
    if (hostname) return hostname;
  } catch {
    // Ignore invalid or relative URLs.
  }
  return "Annotation Studio";
}

function speechCacheKey(
  baseUrl: string,
  model: string,
  voiceId: string,
  speed: number,
  text: string,
): string {
  return `${baseUrl}|${model}|${voiceId}|${speed}|${text}`;
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const payload = (await response.json()) as {
        error?: unknown;
        detail?: unknown;
      };
      if (typeof payload.error === "string" && payload.error.trim()) {
        return payload.error.trim();
      }
      if (
        payload.error
        && typeof payload.error === "object"
        && typeof (payload.error as { message?: unknown }).message === "string"
      ) {
        return (payload.error as { message: string }).message.trim();
      }
      if (typeof payload.detail === "string" && payload.detail.trim()) {
        return payload.detail.trim();
      }
    }
    const text = (await response.text()).trim();
    if (text) return text.slice(0, 200);
  } catch {
    // Ignore unreadable error responses.
  }
  return fallback;
}

async function requestSentenceAudio(
  baseUrl: string,
  activeKey: string,
  text: string,
  selectedVoiceId: string,
  selectedModel: string,
  selectedSpeed: number,
  signal: AbortSignal,
): Promise<CachedAudioData> {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) {
      throw createAbortError();
    }

    try {
      let response: Response;

      if (isLocalTtsBaseUrl(baseUrl)) {
        const headers: Record<string, string> = {
          "content-type": "application/json",
          accept: "audio/mpeg, audio/*;q=0.9",
        };
        if (activeKey) {
          headers.authorization = `Bearer ${activeKey}`;
        }
        response = await fetch(buildTtsEndpointUrl(baseUrl, "speech"), {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: selectedModel,
            voice: selectedVoiceId,
            input: text,
            speed: selectedSpeed,
            response_format: "mp3",
          }),
          signal: signal,
        });
      } else {
        response = await fetch("/api/tts/speech", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            input: text,
            voice: selectedVoiceId,
            model: selectedModel,
            speed: selectedSpeed,
            server: {
              baseUrl,
              ...(activeKey ? { apiKey: activeKey } : {}),
            },
          }),
          signal: signal,
        });
      }

      if (!response.ok) {
        const message = await readApiError(
          response,
          `Read aloud request failed (HTTP ${response.status}).`,
        );
        throw new TtsHttpError(message, response.status);
      }

      const arrayBuffer = await response.arrayBuffer();
      if (arrayBuffer.byteLength === 0) {
        throw new TtsHttpError("TTS service returned empty audio.", 502);
      }

      const mimeType =
        response.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg";
      return { arrayBuffer, mimeType };
    } catch (attemptError) {
      if (signal.aborted || !isRetryableTtsError(attemptError)) {
        throw attemptError;
      }
      const retryDelayMs = getTtsRetryDelayMs(attempt);
      if (retryDelayMs === null) {
        throw attemptError;
      }
      await delayWithAbort(retryDelayMs, signal);
    }
  }
}

async function requestVoices(baseUrl: string, activeKey: string): Promise<unknown> {
  let response: Response;
  if (isLocalTtsBaseUrl(baseUrl)) {
    const headers: Record<string, string> = { accept: "application/json" };
    if (activeKey) {
      headers.authorization = `Bearer ${activeKey}`;
    }
    response = await fetch(buildTtsEndpointUrl(baseUrl, "voices"), {
      method: "GET",
      headers,
    });
  } else {
    response = await fetch("/api/tts/voices", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        baseUrl,
        ...(activeKey ? { apiKey: activeKey } : {}),
      }),
    });
  }

  if (!response.ok) {
    const message = response.status === 404
      ? "This server does not expose /v1/voices. Enter a model and voice ID below."
      : await readApiError(response, `Could not load voices (HTTP ${response.status}).`);
    throw new TtsHttpError(message, response.status);
  }
  return response.json();
}

function clearFrameSelection(doc: Document) {
  try {
    (doc.defaultView?.getSelection?.() ?? doc.getSelection?.())?.removeAllRanges();
  } catch {
    // The frame may have detached.
  }
}

function useReadAloudPlugin(host: FrameHostContext): ReadAloudPluginState {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ReadAloudStatus>("idle");
  const [sentences, setSentences] = useState<readonly ReadAloudSentence[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [serverUrl, setServerUrlState] = useState(() =>
    readStoredString(SERVER_URL_STORAGE_KEY),
  );
  const [apiKey, setApiKeyState] = useState(() =>
    readStoredString(API_KEY_STORAGE_KEY),
  );
  const [voices, setVoices] = useState<readonly TtsVoice[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voicesError, setVoicesError] = useState<string | null>(null);
  const [voiceId, setVoiceIdState] = useState(() =>
    readStoredString(VOICE_STORAGE_KEY, DEFAULT_TTS_VOICE_ID),
  );
  const [model, setModelState] = useState(() =>
    readStoredString(MODEL_STORAGE_KEY, DEFAULT_TTS_MODEL),
  );
  const [speed, setSpeedState] = useState(readStoredSpeed);
  const [sentencePauseMs, setSentencePauseMsState] = useState(() =>
    readStoredPauseMs(SENTENCE_PAUSE_STORAGE_KEY, DEFAULT_SENTENCE_PAUSE_MS),
  );
  const [paragraphPauseMs, setParagraphPauseMsState] = useState(() =>
    readStoredPauseMs(PARAGRAPH_PAUSE_STORAGE_KEY, DEFAULT_PARAGRAPH_PAUSE_MS),
  );
  const [error, setError] = useState<string | null>(null);

  const sentencesRef = useRef<readonly ReadAloudSentence[]>([]);
  const currentIndexRef = useRef(0);
  const statusRef = useRef<ReadAloudStatus>("idle");
  const voicesRef = useRef<readonly TtsVoice[]>(voices);
  const serverUrlRef = useRef(serverUrl);
  const apiKeyRef = useRef(apiKey);
  const voiceIdRef = useRef(voiceId);
  const modelRef = useRef(model);
  const speedRef = useRef(speed);
  const sentencePauseMsRef = useRef(sentencePauseMs);
  const paragraphPauseMsRef = useRef(paragraphPauseMs);
  const voicesLoadedKeyRef = useRef<string | null>(null);
  const voicesRequestIdRef = useRef(0);

  const highlighterRef = useRef<ReadAloudHighlighter | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const streamPlayerRef = useRef<WebAudioStreamPlayer | null>(null);
  const streamModeDisabledRef = useRef(false);
  const pauseRef = useRef<() => void>(() => {});
  const pauseTimerRef = useRef<number | null>(null);
  const loadingGraceTimerRef = useRef<number | null>(null);
  const playRunIdRef = useRef(0);
  const prefetchRunIdRef = useRef(0);
  const loadedAudioKeyRef = useRef<string | null>(null);
  const activePlayingKeyRef = useRef<string | null>(null);
  const activePlayingUrlRef = useRef<string | null>(null);
  const silentWavUrlsRef = useRef<Map<number, string>>(new Map());
  const playingSilenceGapRef = useRef<{ readonly nextIndex: number } | null>(null);
  const playingKeepaliveRef = useRef(false);
  const networkRecoveryIndexRef = useRef<number | null>(null);
  const audioCacheRef = useRef<Map<string, CachedAudioEntry>>(new Map());
  const inFlightControllersRef = useRef<Map<string, AbortController>>(new Map());

  const [source, setSource] = useState({ document: host.document, root: host.root });
  if (source.document !== host.document || source.root !== host.root) {
    setSource({ document: host.document, root: host.root });
    setStatus("idle");
    setError(null);
    setSentences([]);
    setCurrentIndex(0);
  }

  const clearPauseTimer = () => {
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
  };

  const clearLoadingGraceTimer = () => {
    if (loadingGraceTimerRef.current !== null) {
      window.clearTimeout(loadingGraceTimerRef.current);
      loadingGraceTimerRef.current = null;
    }
  };

  const abortInFlightFetches = (keepKeys?: ReadonlySet<string>) => {
    for (const [key, controller] of Array.from(inFlightControllersRef.current.entries())) {
      if (keepKeys?.has(key)) continue;
      inFlightControllersRef.current.delete(key);
      controller.abort();
    }
  };

  const stopPrefetchQueue = (keepKeys?: ReadonlySet<string>) => {
    prefetchRunIdRef.current += 1;
    abortInFlightFetches(keepKeys);
  };

  const clearAudioCache = () => {
    for (const entry of audioCacheRef.current.values()) {
      if (entry.data?.objectUrl) {
        try {
          URL.revokeObjectURL(entry.data.objectUrl);
        } catch {
          // Ignore revoke failures.
        }
      }
    }
    audioCacheRef.current.clear();
    activePlayingKeyRef.current = null;
    activePlayingUrlRef.current = null;
    loadedAudioKeyRef.current = null;
  };

  const ensureStreamPlayer = (): WebAudioStreamPlayer | null => {
    if (streamModeDisabledRef.current || !supportsWebAudioStream()) {
      return null;
    }
    if (!streamPlayerRef.current) {
      streamPlayerRef.current = createWebAudioStreamPlayer({
        onExternalPause: () => {
          pauseRef.current();
        },
      });
    }
    return streamPlayerRef.current;
  };

  useEffect(() => () => {
    streamPlayerRef.current?.dispose();
    streamPlayerRef.current = null;
  }, []);

  const getSilentWavUrl = (durationMs: number): string | null => {
    if (
      typeof Blob === "undefined"
      || typeof URL === "undefined"
      || typeof URL.createObjectURL !== "function"
    ) {
      return null;
    }

    const clampedMs = Math.min(Math.max(20, Math.round(durationMs)), MAX_TTS_PAUSE_MS);
    const existing = silentWavUrlsRef.current.get(clampedMs);
    if (existing) return existing;

    try {
      const blob = new Blob([createSilentWavBytes(clampedMs)], { type: "audio/wav" });
      const objectUrl = URL.createObjectURL(blob);
      silentWavUrlsRef.current.set(clampedMs, objectUrl);
      return objectUrl;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    const urls = silentWavUrlsRef.current;
    return () => {
      for (const url of urls.values()) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke failures.
        }
      }
      urls.clear();
    };
  }, []);

  const ensureAudioElement = (): HTMLAudioElement | null => {
    if (typeof window === "undefined" || typeof Audio === "undefined") {
      return null;
    }
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = "auto";
    }
    return audioRef.current;
  };

  const detachAudioElement = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.loop = false;
    }
    playingSilenceGapRef.current = null;
    playingKeepaliveRef.current = false;
    loadedAudioKeyRef.current = null;
    activePlayingKeyRef.current = null;
    activePlayingUrlRef.current = null;
  };

  const stopAudioElement = () => {
    streamPlayerRef.current?.stop();
    const audio = audioRef.current;
    playingSilenceGapRef.current = null;
    playingKeepaliveRef.current = false;
    if (!audio) {
      loadedAudioKeyRef.current = null;
      activePlayingKeyRef.current = null;
      activePlayingUrlRef.current = null;
      return;
    }
    audio.onended = null;
    audio.onerror = null;
    audio.loop = false;
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch {
      // Ignore media cleanup errors.
    }
    loadedAudioKeyRef.current = null;
    activePlayingKeyRef.current = null;
    activePlayingUrlRef.current = null;
  };

  const collectProtectedCacheKeys = (
    centerIndex: number,
    baseUrl: string,
    selectedModel: string,
    selectedVoiceId: string,
    selectedSpeed: number,
  ): Set<string> => {
    const protectedKeys = new Set<string>();
    if (activePlayingKeyRef.current) {
      protectedKeys.add(activePlayingKeyRef.current);
    }
    for (const key of inFlightControllersRef.current.keys()) {
      protectedKeys.add(key);
    }

    const list = sentencesRef.current;
    if (list.length > 0 && baseUrl) {
      const lookahead = planTtsPrefetchIndices(list, centerIndex);
      const protectedIndices = computeProtectedCacheIndices(
        list.length,
        centerIndex,
        lookahead,
      );
      for (const idx of protectedIndices) {
        const item = list[idx];
        if (!item) continue;
        protectedKeys.add(
          speechCacheKey(baseUrl, selectedModel, selectedVoiceId, selectedSpeed, item.text),
        );
      }
    }

    return protectedKeys;
  };

  const evictOldAudioCacheEntries = (protectedKeys?: ReadonlySet<string>) => {
    const cache = audioCacheRef.current;
    if (cache.size <= TTS_MAX_AUDIO_CACHE_ENTRIES) return;

    const combinedProtected = new Set<string>(protectedKeys);
    if (activePlayingKeyRef.current) {
      combinedProtected.add(activePlayingKeyRef.current);
    }
    for (const key of inFlightControllersRef.current.keys()) {
      combinedProtected.add(key);
    }
    if (activePlayingUrlRef.current) {
      for (const [key, entry] of cache.entries()) {
        if (entry.data?.objectUrl && entry.data.objectUrl === activePlayingUrlRef.current) {
          combinedProtected.add(key);
        }
      }
    }

    const keysToEvict = selectAudioCacheEvictionKeys(
      Array.from(cache.keys()),
      TTS_MAX_AUDIO_CACHE_ENTRIES,
      combinedProtected,
    );
    for (const key of keysToEvict) {
      const entry = cache.get(key);
      if (entry?.data?.objectUrl) {
        try {
          URL.revokeObjectURL(entry.data.objectUrl);
        } catch {
          // Ignore revoke failures.
        }
      }
      cache.delete(key);
    }
  };

  const fetchSentenceAudio = (
    text: string,
    selectedVoiceId: string,
    selectedModel: string,
    selectedSpeed: number,
    serverOverride?: TtsServerConfig,
  ): Promise<CachedAudioData> => {
    const activeUrl = (serverOverride?.baseUrl ?? serverUrlRef.current).trim();
    const activeKey = (serverOverride?.apiKey ?? apiKeyRef.current).trim();

    if (!activeUrl) {
      return Promise.reject(
        new Error("Configure your TTS server URL in Read aloud settings first."),
      );
    }

    const normalized = normalizeCustomTtsBaseUrl(activeUrl);
    if (!normalized.ok) {
      return Promise.reject(new Error(normalized.error));
    }

    const baseUrl = normalized.value;
    const key = speechCacheKey(baseUrl, selectedModel, selectedVoiceId, selectedSpeed, text);
    const existing = audioCacheRef.current.get(key);
    if (existing) {
      audioCacheRef.current.delete(key);
      audioCacheRef.current.set(key, existing);
      return existing.promise;
    }

    const controller = new AbortController();
    inFlightControllersRef.current.set(key, controller);

    const entry: CachedAudioEntry = {
      promise: requestSentenceAudio(
        baseUrl, activeKey, text, selectedVoiceId, selectedModel, selectedSpeed, controller.signal,
      ).then((data) => {
        entry.data = data;
        evictOldAudioCacheEntries(collectProtectedCacheKeys(
          currentIndexRef.current, baseUrl, selectedModel, selectedVoiceId, selectedSpeed,
        ));
        return data;
      }).catch((error) => {
        if (audioCacheRef.current.get(key) === entry) audioCacheRef.current.delete(key);
        throw error;
      }).finally(() => {
        if (inFlightControllersRef.current.get(key) === controller) {
          inFlightControllersRef.current.delete(key);
        }
      }),
    };

    audioCacheRef.current.set(key, entry);
    evictOldAudioCacheEntries(
      collectProtectedCacheKeys(
        currentIndexRef.current,
        baseUrl,
        selectedModel,
        selectedVoiceId,
        selectedSpeed,
      ),
    );
    return entry.promise;
  };

  const startPrefetchQueue = (
    fromIndex: number,
    selectedVoiceId: string,
    selectedModel: string,
    selectedSpeed: number,
    serverOverride?: TtsServerConfig,
  ) => {
    const prefetchRunId = ++prefetchRunIdRef.current;
    const plannedIndices = planTtsPrefetchIndices(sentencesRef.current, fromIndex);
    if (plannedIndices.length === 0) return;

    void (async () => {
      // Fetch upcoming sentences sequentially (FIFO, concurrency 1) so the
      // immediate next sentence gets full TTS server throughput without
      // head-of-line contention or upstream rate-limit bursts.
      for (const targetIndex of plannedIndices) {
        if (prefetchRunIdRef.current !== prefetchRunId) return;
        if (
          statusRef.current !== "playing"
          && statusRef.current !== "loading"
          && pauseTimerRef.current === null
          && playingSilenceGapRef.current === null
        ) {
          return;
        }

        const targetSentence = sentencesRef.current[targetIndex];
        if (!targetSentence) return;

        const data = await fetchSentenceAudio(
          targetSentence.text,
          selectedVoiceId,
          selectedModel,
          selectedSpeed,
          serverOverride,
        ).catch(() => null);
        // Live playback retries failed prefetches and reports any errors.
        if (!data || prefetchRunIdRef.current !== prefetchRunId) return;
        const player = streamPlayerRef.current;
        if (!data.audioBuffer && player?.isReady()) {
          try {
            data.audioBuffer = await player.decodeAudio(data.arrayBuffer);
          } catch {
            // Live playback will retry decoding or fall back gracefully.
          }
        }
      }
    })();
  };

  const loadVoices = async (options: { readonly force?: boolean; readonly serverOverride?: TtsServerConfig } = {}) => {
    const activeUrl = (options.serverOverride?.baseUrl ?? serverUrlRef.current).trim();
    const activeKey = (options.serverOverride?.apiKey ?? apiKeyRef.current).trim();

    if (!activeUrl) {
      setVoices([]);
      voicesRef.current = [];
      setVoicesError(null);
      return;
    }

    const normalized = normalizeCustomTtsBaseUrl(activeUrl);
    if (!normalized.ok) {
      setVoices([]);
      voicesRef.current = [];
      setVoicesError(normalized.error);
      return;
    }

    const baseUrl = normalized.value;
    const loadKey = `${baseUrl}|${activeKey ? "key" : "nokey"}`;
    if (!options.force && voicesLoadedKeyRef.current === loadKey) {
      return;
    }

    const requestId = ++voicesRequestIdRef.current;
    setVoicesLoading(true);
    setVoicesError(null);

    let payload: unknown;
    try {
      payload = await requestVoices(baseUrl, activeKey);
    } catch (error) {
      if (voicesRequestIdRef.current !== requestId) return;
      setVoicesLoading(false);
      setVoices([]);
      voicesRef.current = [];
      setVoicesError(error instanceof TtsHttpError ? error.message : "Could not reach the TTS server to load voices.");
      return;
    }
    if (voicesRequestIdRef.current !== requestId) return;
    setVoicesLoading(false);

    const normalizedVoices = normalizeTtsVoices(payload, modelRef.current || DEFAULT_TTS_MODEL);
    voicesLoadedKeyRef.current = loadKey;

    if (normalizedVoices.length > 0) {
      setVoices(normalizedVoices);
      voicesRef.current = normalizedVoices;
      setVoicesError(null);

      const resolved = resolveVoiceSelection(
        normalizedVoices,
        voiceIdRef.current,
        modelRef.current,
      );
      if (resolved.voiceId !== voiceIdRef.current || resolved.model !== modelRef.current) {
        setVoiceIdState(resolved.voiceId);
        setModelState(resolved.model);
        voiceIdRef.current = resolved.voiceId;
        modelRef.current = resolved.model;
        writeStorage(VOICE_STORAGE_KEY, resolved.voiceId);
        writeStorage(MODEL_STORAGE_KEY, resolved.model);
      }
    } else {
      setVoices([]);
      voicesRef.current = [];
      setVoicesError("No voices returned by /v1/voices. Enter a model and voice ID below.");
    }
  };

  const reloadVoices = async () => {
    await loadVoices({ force: true });
  };

  const refreshDocumentSentences = (options: { readonly pickStartPosition?: boolean; readonly highlightCurrent?: boolean } = {}): readonly ReadAloudSentence[] => {
    if (!host.document || !host.root) {
      setSentences([]);
      sentencesRef.current = [];
      setCurrentIndex(0);
      currentIndexRef.current = 0;
      return [];
    }

    const extracted = extractDocumentSentences(host.document, host.root);
    setSentences(extracted);
    sentencesRef.current = extracted;

    let nextIndex = Math.min(
      Math.max(0, currentIndexRef.current),
      Math.max(0, extracted.length - 1),
    );

    if (options.pickStartPosition && extracted.length > 0) {
      const selectedIdx = findSentenceIndexForSelection(host.document, extracted);
      if (selectedIdx >= 0) {
        nextIndex = selectedIdx;
      } else {
        const visibleIdx = findFirstVisibleSentenceIndex(host.document, extracted);
        nextIndex = visibleIdx >= 0 ? visibleIdx : 0;
      }
    }

    setCurrentIndex(nextIndex);
    currentIndexRef.current = nextIndex;

    if (options.highlightCurrent && extracted[nextIndex]) {
      highlighterRef.current?.highlight(extracted[nextIndex], { scroll: false });
    }

    return extracted;
  };

  const playAtIndexRef = useRef<typeof playAtIndex | null>(null);
  const playAtIndex = (
    requestedIndex: number,
    overrideSettings?: {
      readonly voiceId?: string;
      readonly model?: string;
      readonly speed?: number;
      readonly server?: TtsServerConfig;
      readonly continuous?: boolean;
      readonly transitionDelayMs?: number;
    },
  ) => {
    clearPauseTimer();
    clearLoadingGraceTimer();
    networkRecoveryIndexRef.current = null;

    const activeServerUrl = (overrideSettings?.server?.baseUrl ?? serverUrlRef.current).trim();
    if (!activeServerUrl) {
      setStatus("error");
      statusRef.current = "error";
      setError("Configure a TTS server URL in Read aloud settings first.");
      return;
    }

    let list = sentencesRef.current.length > 0
      ? sentencesRef.current
      : refreshDocumentSentences();

    const candidate = list[Math.min(Math.max(0, requestedIndex), Math.max(0, list.length - 1))];
    if (candidate && !candidate.startNode.isConnected && !candidate.anchorElement?.isConnected) {
      list = refreshDocumentSentences();
    }

    if (list.length === 0) {
      setStatus("error");
      statusRef.current = "error";
      setError("No readable text found on this page.");
      return;
    }

    const clampedIndex = Math.min(Math.max(0, requestedIndex), list.length - 1);
    const sentence = list[clampedIndex];
    const streamPlayer = ensureStreamPlayer();
    const audio = streamPlayer ? null : ensureAudioElement();
    if (!streamPlayer && !audio) {
      setStatus("error");
      statusRef.current = "error";
      setError("Audio playback is unavailable in this browser.");
      return;
    }

    const activeVoiceId = (overrideSettings?.voiceId ?? voiceIdRef.current).trim() || DEFAULT_TTS_VOICE_ID;
    const activeModel = (overrideSettings?.model ?? modelRef.current).trim() || DEFAULT_TTS_MODEL;
    const activeSpeed = overrideSettings?.speed ?? speedRef.current;
    const normalizedServer = normalizeCustomTtsBaseUrl(activeServerUrl);
    const normalizedBaseUrl = normalizedServer.ok ? normalizedServer.value : activeServerUrl;
    const runId = ++playRunIdRef.current;
    const startedFetchAt = Date.now();
    const requestedDelayMs = overrideSettings?.transitionDelayMs ?? 0;

    const key = speechCacheKey(
      normalizedBaseUrl,
      activeModel,
      activeVoiceId,
      activeSpeed,
      sentence.text,
    );

    // Cancel stale prefetches outside the new playback window while keeping
    // any matching in-flight request (e.g., skipping onto an already-fetching next sentence).
    const activeWindowKeys = new Set<string>([key]);
    for (const upcomingIdx of planTtsPrefetchIndices(list, clampedIndex)) {
      const upcoming = list[upcomingIdx];
      if (!upcoming) continue;
      activeWindowKeys.add(
        speechCacheKey(normalizedBaseUrl, activeModel, activeVoiceId, activeSpeed, upcoming.text),
      );
    }
    stopPrefetchQueue(activeWindowKeys);

    const previousStatus = statusRef.current;
    const isContinuousKeepaliveEligible = Boolean(
      overrideSettings?.continuous || previousStatus === "playing",
    );

    if (streamPlayer) {
      streamPlayer.holdStreamSilent();
    } else if (audio) {
      // On natural sentence-end transitions, detach handlers without emitting a
      // spurious `pause()` between clips; silence mid-sentence clips on manual jumps.
      const isNaturalAdvance = Boolean(overrideSettings?.continuous && audio.ended);
      if (isNaturalAdvance) {
        detachAudioElement();
      } else {
        stopAudioElement();
      }
    }

    // Unlock the Web Audio MediaStream synchronously inside the user gesture
    // before any async fetch so iOS Safari and mobile Chrome keep one pinned
    // audio stream across the entire reading session.
    const streamUnlockPromise = streamPlayer ? streamPlayer.unlock() : Promise.resolve(false);

    const cachedEntry = audioCacheRef.current.get(key);
    const cachedData = cachedEntry?.data;
    if (cachedEntry && cachedData) {
      audioCacheRef.current.delete(key);
      audioCacheRef.current.set(key, cachedEntry);
    }

    const loadingDecision = decideTtsTransitionLoading({
      previousStatus,
      hasCachedAudio: Boolean(cachedData),
      continuousAdvance: Boolean(overrideSettings?.continuous),
    });

    setError(null);
    setCurrentIndex(clampedIndex);
    currentIndexRef.current = clampedIndex;
    setStatus(loadingDecision.immediateStatus);
    statusRef.current = loadingDecision.immediateStatus;

    if (loadingDecision.deferLoadingMs !== null) {
      loadingGraceTimerRef.current = window.setTimeout(() => {
        loadingGraceTimerRef.current = null;
        if (playRunIdRef.current !== runId) return;
        setStatus("loading");
        statusRef.current = "loading";
      }, loadingDecision.deferLoadingMs);
    }

    highlighterRef.current?.highlight(sentence, { scroll: true });

    async function playAudio() {
      if (!cachedData && isContinuousKeepaliveEligible && !streamPlayer && audio) {
        const keepaliveUrl = getSilentWavUrl(TTS_SILENCE_KEEPALIVE_MS);
        if (keepaliveUrl) {
          audio.onended = null;
          audio.onerror = null;
          audio.loop = true;
          audio.src = keepaliveUrl;
          playingKeepaliveRef.current = true;
          void audio.play().catch(() => {
            if (playRunIdRef.current === runId && playingKeepaliveRef.current) {
              playingKeepaliveRef.current = false;
              audio.loop = false;
            }
          });
        }
      }

      const data = cachedData ?? await fetchSentenceAudio(
        sentence.text,
        activeVoiceId,
        activeModel,
        activeSpeed,
        overrideSettings?.server,
      );

      if (playRunIdRef.current !== runId) return;

      const streamUnlocked = await streamUnlockPromise;
      if (playRunIdRef.current !== runId) return;

      if (streamPlayer && streamUnlocked) {
        if (!data.audioBuffer) {
          data.audioBuffer = await streamPlayer.decodeAudio(data.arrayBuffer);
        }
        if (playRunIdRef.current !== runId) return;

        const remainingDelayMs = computeRemainingTransitionPauseMs(
          requestedDelayMs,
          Date.now() - startedFetchAt,
        );
        loadedAudioKeyRef.current = key;
        activePlayingKeyRef.current = key;
        activePlayingUrlRef.current = null;

        await streamPlayer.playBuffer(data.audioBuffer, {
          delayMs: remainingDelayMs,
          onEnded: () => {
            if (playRunIdRef.current !== runId) return;
            const latestList = sentencesRef.current;
            const nextIndex = clampedIndex + 1;

            if (nextIndex < latestList.length) {
              const nextSentence = latestList[nextIndex];
              const delayMs = computeTransitionPauseMs(
                sentence.paragraphIndex,
                nextSentence.paragraphIndex,
                sentencePauseMsRef.current,
                paragraphPauseMsRef.current,
              );
              playAtIndexRef.current?.(nextIndex, { continuous: true, transitionDelayMs: delayMs });
            } else {
              clearLoadingGraceTimer();
              streamPlayer.stop();
              loadedAudioKeyRef.current = null;
              activePlayingKeyRef.current = null;
              activePlayingUrlRef.current = null;
              setStatus("idle");
              statusRef.current = "idle";
              highlighterRef.current?.clear();
            }
          },
        });

        if (playRunIdRef.current !== runId) return;

        clearLoadingGraceTimer();
        setStatus("playing");
        statusRef.current = "playing";

        startPrefetchQueue(
          clampedIndex,
          activeVoiceId,
          activeModel,
          activeSpeed,
          overrideSettings?.server,
        );
        return;
      }

      if (streamPlayer && !streamPlayer.isReady()) {
        streamModeDisabledRef.current = true;
      }

      const fallbackAudio = audio ?? ensureAudioElement();
      if (!fallbackAudio) {
        throw new Error("Audio playback is unavailable in this browser.");
      }

      const objectUrl = getFallbackObjectUrl(data);
      if (!objectUrl) {
        throw new Error("Audio playback is unavailable in this browser.");
      }

      playingKeepaliveRef.current = false;
      playingSilenceGapRef.current = null;
      fallbackAudio.loop = false;
      fallbackAudio.src = objectUrl;
      loadedAudioKeyRef.current = key;
      activePlayingKeyRef.current = key;
      activePlayingUrlRef.current = objectUrl;

      fallbackAudio.onended = () => {
        if (playRunIdRef.current !== runId) return;
        const latestList = sentencesRef.current;
        const nextIndex = clampedIndex + 1;

        if (nextIndex < latestList.length) {
          const nextSentence = latestList[nextIndex];
          const delayMs = computeTransitionPauseMs(
            sentence.paragraphIndex,
            nextSentence.paragraphIndex,
            sentencePauseMsRef.current,
            paragraphPauseMsRef.current,
          );

          if (delayMs > 0) {
            const scheduleFallbackPauseTimer = () => {
              clearPauseTimer();
              pauseTimerRef.current = window.setTimeout(() => {
                pauseTimerRef.current = null;
                if (playRunIdRef.current !== runId) return;
                playAtIndexRef.current?.(nextIndex, { continuous: true });
              }, delayMs);
            };

            const silentUrl = getSilentWavUrl(delayMs);
            if (silentUrl) {
              loadedAudioKeyRef.current = null;
              activePlayingKeyRef.current = null;
              activePlayingUrlRef.current = null;
              playingKeepaliveRef.current = false;
              playingSilenceGapRef.current = { nextIndex };
              fallbackAudio.loop = false;
              fallbackAudio.src = silentUrl;
              fallbackAudio.onended = () => {
                if (playRunIdRef.current !== runId) return;
                playingSilenceGapRef.current = null;
                playAtIndexRef.current?.(nextIndex, { continuous: true });
              };
              fallbackAudio.onerror = () => {
                if (playRunIdRef.current !== runId) return;
                playingSilenceGapRef.current = null;
                scheduleFallbackPauseTimer();
              };
              void fallbackAudio.play().catch(() => {
                if (playRunIdRef.current !== runId) return;
                playingSilenceGapRef.current = null;
                scheduleFallbackPauseTimer();
              });
            } else {
              scheduleFallbackPauseTimer();
            }
          } else {
            playAtIndexRef.current?.(nextIndex, { continuous: true });
          }
        } else {
          clearLoadingGraceTimer();
          detachAudioElement();
          setStatus("idle");
          statusRef.current = "idle";
          highlighterRef.current?.clear();
        }
      };

      fallbackAudio.onerror = () => {
        if (playRunIdRef.current !== runId) return;
        clearPauseTimer();
        clearLoadingGraceTimer();
        stopAudioElement();
        setStatus("error");
        statusRef.current = "error";
        setError("Could not play the synthesized audio.");
      };

      await fallbackAudio.play();
      if (playRunIdRef.current !== runId) {
        fallbackAudio.pause();
        return;
      }

      clearLoadingGraceTimer();
      setStatus("playing");
      statusRef.current = "playing";

      // Sequentially prefetch up to 5 upcoming sentences (bounded by char budget).
      startPrefetchQueue(
        clampedIndex,
        activeVoiceId,
        activeModel,
        activeSpeed,
        overrideSettings?.server,
      );
    }

    void playAudio().catch((playError) => {
      if (playRunIdRef.current !== runId) return;
      if (playError instanceof Error && playError.name === "AbortError") {
        if (playingKeepaliveRef.current) {
          stopAudioElement();
        }
        return;
      }

      clearPauseTimer();
      clearLoadingGraceTimer();
      stopAudioElement();
      setStatus("error");
      statusRef.current = "error";

      const isNetworkError = playError instanceof TypeError;
      if (isNetworkError) {
        networkRecoveryIndexRef.current = clampedIndex;
      }
      setError(
        isNetworkError
          ? "Could not reach the TTS server. Check the server URL, API key, and connection."
          : playError instanceof Error && playError.message
            ? playError.message
            : "Read aloud failed.",
      );
    });
  };

  const stop = () => {
    playRunIdRef.current += 1;
    networkRecoveryIndexRef.current = null;
    clearPauseTimer();
    clearLoadingGraceTimer();
    stopPrefetchQueue();
    stopAudioElement();
    setStatus("idle");
    statusRef.current = "idle";
    setError(null);
    highlighterRef.current?.clear();
  };

  const pause = () => {
    // Stop scheduling or continuing speculative prefetches while paused while
    // retaining all already-cached blobs (both upcoming and skip-back history).
    networkRecoveryIndexRef.current = null;
    clearLoadingGraceTimer();
    stopPrefetchQueue();

    if (streamPlayerRef.current && !streamModeDisabledRef.current) {
      if (statusRef.current === "playing" && loadedAudioKeyRef.current) {
        const { hasActiveBuffer } = streamPlayerRef.current.pause();
        if (hasActiveBuffer) {
          setStatus("paused");
          statusRef.current = "paused";
          return;
        }
      }

      if (statusRef.current === "loading" || statusRef.current === "playing") {
        playRunIdRef.current += 1;
        streamPlayerRef.current.stop();
        loadedAudioKeyRef.current = null;
        activePlayingKeyRef.current = null;
        setStatus("paused");
        statusRef.current = "paused";
        return;
      }
      return;
    }

    // If pausing during the silent gap between sentences/paragraphs, advance to
    // the upcoming sentence and pause cleanly before it starts.
    if (pauseTimerRef.current !== null || playingSilenceGapRef.current !== null) {
      const gapNextIndex = playingSilenceGapRef.current?.nextIndex;
      clearPauseTimer();
      playRunIdRef.current += 1;
      stopAudioElement();
      const list = sentencesRef.current;
      const nextIndex = Math.min(
        Math.max(0, list.length - 1),
        gapNextIndex ?? currentIndexRef.current + 1,
      );
      setCurrentIndex(nextIndex);
      currentIndexRef.current = nextIndex;
      if (list[nextIndex]) {
        highlighterRef.current?.highlight(list[nextIndex], { scroll: true });
      }
      setStatus("paused");
      statusRef.current = "paused";
      return;
    }

    // Do not treat the looping silent keepalive WAV as resumable speech.
    if (playingKeepaliveRef.current) {
      playRunIdRef.current += 1;
      stopAudioElement();
      setStatus("paused");
      statusRef.current = "paused";
      return;
    }

    const audio = audioRef.current;
    if (statusRef.current === "playing" && audio && !audio.paused && loadedAudioKeyRef.current) {
      audio.pause();
      setStatus("paused");
      statusRef.current = "paused";
      return;
    }

    if (statusRef.current === "loading" || statusRef.current === "playing") {
      playRunIdRef.current += 1;
      stopAudioElement();
      setStatus("paused");
      statusRef.current = "paused";
    }
  };

  // Audio callbacks can outlive a render. Publish only committed handlers.
  useEffect(() => {
    playAtIndexRef.current = playAtIndex;
    pauseRef.current = pause;
  });

  const play = (startIndex?: number) => {
    if (!host.document || !host.root) return;
    networkRecoveryIndexRef.current = null;

    if (!serverUrlRef.current.trim()) {
      setStatus("error");
      statusRef.current = "error";
      setError("Configure a TTS server URL in Read aloud settings first.");
      return;
    }

    let list = sentencesRef.current;
    if (list.length === 0) {
      list = refreshDocumentSentences({ pickStartPosition: startIndex === undefined });
    }
    if (list.length === 0) {
      setStatus("error");
      statusRef.current = "error";
      setError("No readable text found on this page.");
      return;
    }

    if (startIndex !== undefined) {
      playAtIndex(startIndex);
      return;
    }

    const idx = currentIndexRef.current;
    const sentence = list[idx];
    const audio = audioRef.current;
    const normalizedServer = normalizeCustomTtsBaseUrl(serverUrlRef.current);
    const normalizedBaseUrl = normalizedServer.ok
      ? normalizedServer.value
      : serverUrlRef.current.trim();
    const activeVoiceId = voiceIdRef.current.trim() || DEFAULT_TTS_VOICE_ID;
    const activeModel = modelRef.current.trim() || DEFAULT_TTS_MODEL;
    const activeSpeed = speedRef.current;
    const expectedKey = sentence
      ? speechCacheKey(
          normalizedBaseUrl,
          activeModel,
          activeVoiceId,
          activeSpeed,
          sentence.text,
        )
      : null;

    if (
      statusRef.current === "paused"
      && expectedKey !== null
      && loadedAudioKeyRef.current === expectedKey
    ) {
      if (streamPlayerRef.current && !streamModeDisabledRef.current) {
        setError(null);
        highlighterRef.current?.highlight(sentence, { scroll: true });
        void streamPlayerRef.current.resume().then(
          (resumed) => {
            if (resumed) {
              setStatus("playing");
              statusRef.current = "playing";
              startPrefetchQueue(idx, activeVoiceId, activeModel, activeSpeed);
            } else {
              playAtIndex(idx);
            }
          },
          () => {
            playAtIndex(idx);
          },
        );
        return;
      }

      if (audio && audio.src) {
        setError(null);
        highlighterRef.current?.highlight(sentence, { scroll: true });
        void audio.play().then(
          () => {
            setStatus("playing");
            statusRef.current = "playing";
            startPrefetchQueue(idx, activeVoiceId, activeModel, activeSpeed);
          },
          () => {
            playAtIndex(idx);
          },
        );
        return;
      }
    }

    playAtIndex(idx);
  };

  const togglePlayPause = () => {
    if (statusRef.current === "playing" || statusRef.current === "loading") {
      pause();
    } else {
      play();
    }
  };

  const next = () => {
    const list = sentencesRef.current;
    if (list.length === 0) return;
    networkRecoveryIndexRef.current = null;
    clearPauseTimer();
    const target = Math.min(list.length - 1, currentIndexRef.current + 1);
    if (statusRef.current === "playing" || statusRef.current === "loading") {
      playAtIndex(target);
    } else {
      loadedAudioKeyRef.current = null;
      setCurrentIndex(target);
      currentIndexRef.current = target;
      setError(null);
      highlighterRef.current?.highlight(list[target], { scroll: true });
    }
  };

  const previous = () => {
    const list = sentencesRef.current;
    if (list.length === 0) return;
    networkRecoveryIndexRef.current = null;
    clearPauseTimer();
    const target = Math.max(0, currentIndexRef.current - 1);
    if (statusRef.current === "playing" || statusRef.current === "loading") {
      playAtIndex(target);
    } else {
      loadedAudioKeyRef.current = null;
      setCurrentIndex(target);
      currentIndexRef.current = target;
      setError(null);
      highlighterRef.current?.highlight(list[target], { scroll: true });
    }
  };

  const jumpTo = (index: number) => {
    const list = sentencesRef.current;
    if (list.length === 0) return;
    networkRecoveryIndexRef.current = null;
    const target = Math.min(Math.max(0, index), list.length - 1);
    playAtIndex(target);
  };

  const openBar = () => {
    if (!host.document || !host.root) return;
    setOpen(true);
    setError(null);
    refreshDocumentSentences({
      pickStartPosition: statusRef.current === "idle",
      highlightCurrent: true,
    });
    if (serverUrlRef.current.trim()) {
      void loadVoices();
    }
  };

  const close = () => {
    stop();
    setOpen(false);
  };

  const toggleBar = () => {
    if (open) {
      close();
    } else {
      openBar();
    }
  };

  const setVoice = (nextVoiceId: string, explicitModel?: string) => {
    const trimmedVoice = nextVoiceId.trim();
    const trimmedModel = explicitModel?.trim();

    let nextVoice = trimmedVoice;
    let nextModel = trimmedModel || modelRef.current;

    if (voicesRef.current.length > 0 && trimmedVoice) {
      const matched = trimmedModel
        ? voicesRef.current.find(
            (item) => item.id === trimmedVoice && item.model === trimmedModel,
          )
        : voicesRef.current.find((item) => item.id === trimmedVoice);
      if (matched) {
        nextVoice = matched.id;
        nextModel = matched.model;
      }
    }

    setVoiceIdState(nextVoice);
    setModelState(nextModel);
    voiceIdRef.current = nextVoice;
    modelRef.current = nextModel;
    writeStorage(VOICE_STORAGE_KEY, nextVoice);
    writeStorage(MODEL_STORAGE_KEY, nextModel);

    loadedAudioKeyRef.current = null;
    if (nextVoice && (statusRef.current === "playing" || statusRef.current === "loading")) {
      playAtIndex(currentIndexRef.current, {
        voiceId: nextVoice,
        model: nextModel,
        speed: speedRef.current,
      });
    }
  };

  const setModel = (nextModelValue: string) => {
    const trimmed = nextModelValue.trim();
    setModelState(trimmed);
    modelRef.current = trimmed;
    writeStorage(MODEL_STORAGE_KEY, trimmed);

    loadedAudioKeyRef.current = null;
    if (trimmed && (statusRef.current === "playing" || statusRef.current === "loading")) {
      playAtIndex(currentIndexRef.current, {
        voiceId: voiceIdRef.current,
        model: trimmed,
        speed: speedRef.current,
      });
    }
  };

  const setSpeed = (nextSpeed: number) => {
    const clamped = clampTtsSpeed(nextSpeed);
    setSpeedState(clamped);
    speedRef.current = clamped;
    writeStorage(SPEED_STORAGE_KEY, String(clamped));

    loadedAudioKeyRef.current = null;
    if (statusRef.current === "playing" || statusRef.current === "loading") {
      playAtIndex(currentIndexRef.current, {
        voiceId: voiceIdRef.current,
        model: modelRef.current,
        speed: clamped,
      });
    }
  };

  const setSentencePauseMs = (nextMs: number) => {
    const clamped = clampTtsPauseMs(nextMs, DEFAULT_SENTENCE_PAUSE_MS);
    setSentencePauseMsState(clamped);
    sentencePauseMsRef.current = clamped;
    writeStorage(SENTENCE_PAUSE_STORAGE_KEY, String(clamped));
  };

  const setParagraphPauseMs = (nextMs: number) => {
    const clamped = clampTtsPauseMs(nextMs, DEFAULT_PARAGRAPH_PAUSE_MS);
    setParagraphPauseMsState(clamped);
    paragraphPauseMsRef.current = clamped;
    writeStorage(PARAGRAPH_PAUSE_STORAGE_KEY, String(clamped));
  };

  const updateServerConfig = (nextBaseUrl: string, nextApiKey: string): UpdateTtsServerResult => {
    const parsed = normalizeCustomTtsBaseUrl(nextBaseUrl);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }

    const normalizedUrl = parsed.value;
    const trimmedKey = nextApiKey.trim();

    setServerUrlState(normalizedUrl);
    setApiKeyState(trimmedKey);
    serverUrlRef.current = normalizedUrl;
    apiKeyRef.current = trimmedKey;

    writeStorage(SERVER_URL_STORAGE_KEY, normalizedUrl);
    writeStorage(API_KEY_STORAGE_KEY, trimmedKey);

    voicesLoadedKeyRef.current = null;
    setError(null);
    setVoicesError(null);
    clearAudioCache();

    const nextServer: TtsServerConfig = {
      baseUrl: normalizedUrl,
      ...(trimmedKey ? { apiKey: trimmedKey } : {}),
    };
    void loadVoices({ force: true, serverOverride: nextServer });

    if (statusRef.current === "playing" || statusRef.current === "loading") {
      playAtIndex(currentIndexRef.current, { server: nextServer });
    }

    return { ok: true, baseUrl: normalizedUrl };
  };

  const clearServerConfig = () => {
    networkRecoveryIndexRef.current = null;
    stop();
    clearAudioCache();
    setServerUrlState("");
    setApiKeyState("");
    serverUrlRef.current = "";
    apiKeyRef.current = "";
    voicesLoadedKeyRef.current = null;
    setVoices([]);
    voicesRef.current = [];
    setVoicesError(null);
    writeStorage(SERVER_URL_STORAGE_KEY, "");
    writeStorage(API_KEY_STORAGE_KEY, "");
  };

  const releasePlayback = useEffectEvent(() => {
    playRunIdRef.current += 1;
    networkRecoveryIndexRef.current = null;
    clearPauseTimer();
    clearLoadingGraceTimer();
    stopPrefetchQueue();
    stopAudioElement();
    clearAudioCache();
    statusRef.current = "idle";
    sentencesRef.current = [];
    currentIndexRef.current = 0;
  });

  useEffect(() => {
    if (!host.document || !host.root) return;
    const highlighter = createReadAloudHighlighter(host.document);
    highlighterRef.current = highlighter;
    return () => {
      releasePlayback();
      highlighterRef.current = null;
      highlighter.dispose();
    };
  }, [host.document, host.root]);

  const restoreOpenBar = useEffectEvent(() => {
    if (sentencesRef.current.length) return;
    refreshDocumentSentences({ pickStartPosition: true, highlightCurrent: true });
    if (serverUrlRef.current.trim()) void loadVoices();
  });

  // openBar extracts immediately. On navigation, wait for the new frame's
  // layout before choosing its first visible sentence.
  useEffect(() => {
    if (!open || !host.document || !host.root || sentencesRef.current.length) return;
    const frame = window.requestAnimationFrame(() => restoreOpenBar());
    return () => window.cancelAnimationFrame(frame);
  }, [host.document, host.root, open]);

  const onSentenceDoubleClick = useEffectEvent((doc: Document, event: MouseEvent) => {
    if (isInteractiveDoubleClickTarget(event.target)) return;

    let list = sentencesRef.current;
    if (
      list.length === 0
      || (list[0] && !list[0].startNode.isConnected && !list[0].anchorElement?.isConnected)
    ) {
      list = refreshDocumentSentences();
    }
    if (list.length === 0) return;

    const idx = findSentenceIndexAtPoint(doc, list, event.clientX, event.clientY, event.target);
    if (idx < 0) return;

    event.preventDefault();
    event.stopPropagation();

    clearFrameSelection(doc);

    if (serverUrlRef.current.trim()) {
      playAtIndex(idx);
    } else {
      setCurrentIndex(idx);
      currentIndexRef.current = idx;
      highlighterRef.current?.highlight(list[idx], { scroll: true });
      setError("Configure a TTS server URL in Read aloud settings first.");
    }
  });

  // When Read Aloud mode is open, double-clicking any sentence in the iframe
  // immediately starts reading from that sentence instead of selecting text.
  useEffect(() => {
    if (!open || !host.document || !host.root) return;
    const doc = host.document;

    const handleMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || event.detail < 2) return;
      if (isInteractiveDoubleClickTarget(event.target)) return;
      event.preventDefault();
    };

    const handleDoubleClick = (event: MouseEvent) => onSentenceDoubleClick(doc, event);
    doc.addEventListener("mousedown", handleMouseDown, { capture: true });
    doc.addEventListener("dblclick", handleDoubleClick, { capture: true });
    return () => {
      doc.removeEventListener("mousedown", handleMouseDown, { capture: true });
      doc.removeEventListener("dblclick", handleDoubleClick, { capture: true });
    };
  }, [host.document, host.root, open]);

  const available = Boolean(host.document && host.root);
  const configured = Boolean(serverUrl.trim());

  // Keep MediaSession metadata and playbackState in sync with Read Aloud so OSes
  // promote this tab as an active media player with lock-screen controls.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !navigator.mediaSession) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    if (!open || status === "idle" || status === "error") {
      mediaSession.playbackState = "none";
      if (typeof mediaSession.setPositionState === "function") {
        try {
          mediaSession.setPositionState();
        } catch {
          // Ignore browsers that reject clearing position state.
        }
      }
      if (!open) {
        mediaSession.metadata = null;
      }
      return;
    }

    mediaSession.playbackState = status === "paused" ? "paused" : "playing";

    if (typeof MediaMetadata !== "undefined") {
      const title = host.document?.title?.trim()
        || (typeof document !== "undefined" ? document.title.trim() : "")
        || "Read aloud";
      const artist = formatTtsVoiceName({
        id: voiceId || DEFAULT_TTS_VOICE_ID,
        model: model || DEFAULT_TTS_MODEL,
      });
      const album = resolveMediaSessionAlbum(host.pageUrl);
      mediaSession.metadata = new MediaMetadata({ title, artist, album });
    }

    if (
      !streamModeDisabledRef.current
      && streamPlayerRef.current?.isReady()
      && typeof mediaSession.setPositionState === "function"
    ) {
      try {
        mediaSession.setPositionState({
          duration: Number.POSITIVE_INFINITY,
          playbackRate: 1,
          position: 0,
        });
      } catch {
        // Ignore browsers that reject Infinity duration in setPositionState.
      }
    }
  }, [host.document, host.pageUrl, model, open, status, voiceId]);

  const onMediaAction = useEffectEvent((action: "play" | "pause" | "next" | "previous" | "stop") => {
    switch (action) {
      case "play": play(); break;
      case "pause": pause(); break;
      case "previous": previous(); break;
      case "next": next(); break;
      case "stop": stop(); break;
    }
  });

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !navigator.mediaSession) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported MediaSession actions on older browsers.
      }
    };

    const clearHandlers = () => {
      setHandler("play", null);
      setHandler("pause", null);
      setHandler("previoustrack", null);
      setHandler("nexttrack", null);
      setHandler("stop", null);
      mediaSession.playbackState = "none";
      mediaSession.metadata = null;
    };

    if (!open || !available) {
      clearHandlers();
      return;
    }

    setHandler("play", () => onMediaAction("play"));
    setHandler("pause", () => onMediaAction("pause"));
    setHandler("previoustrack", () => onMediaAction("previous"));
    setHandler("nexttrack", () => onMediaAction("next"));
    setHandler("stop", () => onMediaAction("stop"));

    return clearHandlers;
  }, [available, open]);

  const recoverIfNeeded = useEffectEvent((forcePrefetchRestart: boolean) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return;
    }

    if (statusRef.current === "error" && networkRecoveryIndexRef.current !== null) {
      const recoveryIndex = networkRecoveryIndexRef.current;
      networkRecoveryIndexRef.current = null;
      playAtIndex(recoveryIndex, { continuous: true });
      return;
    }

    if (
      statusRef.current === "playing"
      && sentencesRef.current.length > 0
      && serverUrlRef.current.trim()
    ) {
      if (streamPlayerRef.current?.isReady()) {
        void streamPlayerRef.current.unlock();
      }
      if (forcePrefetchRestart || inFlightControllersRef.current.size === 0) {
        startPrefetchQueue(
          currentIndexRef.current,
          voiceIdRef.current.trim() || DEFAULT_TTS_VOICE_ID,
          modelRef.current.trim() || DEFAULT_TTS_MODEL,
          speedRef.current,
        );
      }
    }
  });

  // Recover stalled prefetch queues or transient background network failures when
  // connectivity returns or the tab becomes visible again.
  useEffect(() => {
    if (!open || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const onOnline = () => {
      recoverIfNeeded(true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        recoverIfNeeded(false);
      }
    };

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [open]);

  const sentenceItems: readonly ReadAloudSentenceItem[] = sentences.map((sentence) => ({
    index: sentence.index,
    paragraphIndex: sentence.paragraphIndex,
    text: sentence.text,
  }));

  const currentSentence = sentenceItems[currentIndex] ?? null;

  return {
    open,
    available,
    configured,
    status,
    sentences: sentenceItems,
    currentIndex,
    currentSentence,
    voices,
    voicesLoading,
    voicesError,
    serverUrl,
    apiKey,
    voiceId,
    model,
    speed,
    sentencePauseMs,
    paragraphPauseMs,
    error,
    openBar,
    toggleBar,
    close,
    play,
    pause,
    togglePlayPause,
    stop,
    next,
    previous,
    jumpTo,
    setVoice,
    setModel,
    setSpeed,
    setSentencePauseMs,
    setParagraphPauseMs,
    updateServerConfig,
    clearServerConfig,
    reloadVoices,
  };
}

export const readAloudPlugin = defineFramePlugin<ReadAloudPluginState>({
  id: "read-aloud",
  usePlugin: useReadAloudPlugin,
});

export function useReadAloud(): ReadAloudPluginState | undefined {
  return useFramePlugin(readAloudPlugin);
}

export {
  createReadAloudHighlighter,
  createSentenceRange,
  extractDocumentSentences,
  findFirstVisibleSentenceIndex,
  findSentenceIndexAtPoint,
  findSentenceIndexForSelection,
  READ_ALOUD_FALLBACK_ATTR,
  READ_ALOUD_HIGHLIGHT_NAME,
  READ_ALOUD_STYLE_ID,
  scrollSentenceIntoView,
  type ReadAloudHighlighter,
  type ReadAloudSentence,
} from "./dom.ts";

export {
  createWebAudioStreamPlayer,
  supportsWebAudioStream,
  type WebAudioStreamPauseResult,
  type WebAudioStreamPlayer,
  type WebAudioStreamPlayerDeps,
  type WebAudioStreamPlayOptions,
} from "./audioStream.ts";

export {
  buildTtsEndpointUrl,
  clampTtsPauseMs,
  clampTtsSpeed,
  computeProtectedCacheIndices,
  computeRemainingTransitionPauseMs,
  computeTransitionPauseMs,
  computeWebAudioPauseOffsetSec,
  createMediaSessionAnchorWavBytes,
  createSilentWavBytes,
  decideTtsTransitionLoading,
  DEFAULT_PARAGRAPH_PAUSE_MS,
  DEFAULT_SENTENCE_PAUSE_MS,
  DEFAULT_TTS_MODEL,
  DEFAULT_TTS_SPEED,
  DEFAULT_TTS_VOICE_ID,
  formatTtsVoiceLabel,
  formatTtsVoiceName,
  getTtsRetryDelayMs,
  isLocalTtsBaseUrl,
  isRetryableTtsError,
  MAX_SENTENCE_CHARS,
  MAX_TTS_INPUT_CHARS,
  MAX_TTS_PAUSE_MS,
  MAX_TTS_SPEED,
  MIN_TTS_PAUSE_MS,
  MIN_TTS_SPEED,
  normalizeCustomTtsBaseUrl,
  normalizeTtsVoices,
  parseServerConfig,
  planTtsPrefetchIndices,
  resolveVoiceSelection,
  selectAudioCacheEvictionKeys,
  splitTextIntoSentences,
  TTS_CONTINUOUS_LOADING_GRACE_MS,
  TTS_FETCH_RETRY_DELAYS_MS,
  TTS_HISTORY_CACHE_SENTENCES,
  TTS_MAX_AUDIO_CACHE_ENTRIES,
  TTS_MEDIA_SESSION_ANCHOR_MS,
  TTS_PREFETCH_MAX_CHARS,
  TTS_PREFETCH_MAX_SENTENCES,
  TTS_PREFETCH_MIN_SENTENCES,
  TTS_SILENCE_KEEPALIVE_MS,
  TTS_SILENT_WAV_SAMPLE_RATE,
  TTS_SPEED_OPTIONS,
  validateTtsSpeechRequest,
  type TextSentenceSpan,
  type TtsBaseUrlResult,
  type TtsPrefetchPlanOptions,
  type TtsServerConfig,
  type TtsSpeechValidationResult,
  type TtsTransitionLoadingDecision,
  type TtsVoice,
  type ValidatedTtsSpeechRequest,
} from "./tts.ts";
