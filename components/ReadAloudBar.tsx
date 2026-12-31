"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useClickOutside, useMobile } from "../src/hooks";
import {
  formatTtsVoiceLabel,
  formatTtsVoiceName,
  MAX_TTS_PAUSE_MS,
  MIN_TTS_PAUSE_MS,
  TTS_SPEED_OPTIONS,
  useDarkMode,
  useReadAloud,
  type TtsVoice,
} from "../src/plugins";
import {
  Eye,
  EyeOff,
  Pause,
  Play,
  Refresh,
  Server,
  SkipBack,
  SkipForward,
  Sliders,
  Spinner,
  Times,
} from "./icons";
import { useFrameSessionOptional } from "./providers";
import styles from "./styles/ReadAloudBar.module.css";

function formatSpeed(speed: number): string {
  return `${Number.isInteger(speed) ? speed : Number(speed.toFixed(2))}x`;
}

export function ReadAloudBar() {
  const readAloud = useReadAloud();
  const darkMode = useDarkMode()?.enabled ?? false;
  const frameSession = useFrameSessionOptional();
  const { isMobile, viewportInfo } = useMobile();

  const [settingsOverride, setSettingsOverride] = useState<boolean | null>(null);
  const [draftBaseUrlOverride, setDraftBaseUrlOverride] = useState<string | null>(null);
  const [draftApiKeyOverride, setDraftApiKeyOverride] = useState<string | null>(null);
  const [sentencePauseDraft, setSentencePauseDraft] = useState<string | null>(null);
  const [paragraphPauseDraft, setParagraphPauseDraft] = useState<string | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showManualModel, setShowManualModel] = useState(false);
  const [serverFormError, setServerFormError] = useState<string | null>(null);
  const [serverSavedNotice, setServerSavedNotice] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);

  const visible = Boolean(readAloud?.open && readAloud.available);
  const configured = readAloud?.configured ?? false;
  const settingsOpen = settingsOverride ?? !configured;
  const isSettingsOpen = visible && settingsOpen;
  const draftBaseUrl = draftBaseUrlOverride ?? readAloud?.serverUrl ?? "";
  const draftApiKey = draftApiKeyOverride ?? readAloud?.apiKey ?? "";
  const sentences = readAloud?.sentences;
  const totalSentences = sentences?.length ?? 0;
  const currentIndex = readAloud?.currentIndex ?? 0;
  const currentSentence = readAloud?.currentSentence ?? null;
  const status = readAloud?.status ?? "idle";
  const isPlayingOrLoading = status === "playing" || status === "loading";

  const openSettings = () => {
    setDraftBaseUrlOverride(null);
    setDraftApiKeyOverride(null);
    setServerFormError(null);
    setServerSavedNotice(false);
    setSettingsOverride(true);
  };

  const closeSettings = () => {
    setDraftBaseUrlOverride(null);
    setDraftApiKeyOverride(null);
    setServerFormError(null);
    setSettingsOverride(false);
  };

  const toggleSettings = () => {
    if (settingsOpen) {
      closeSettings();
    } else {
      openSettings();
    }
  };

  useClickOutside(rootRef as React.RefObject<HTMLElement>, () => {
    if (isSettingsOpen) closeSettings();
  });

  useEffect(() => {
    if (!isSettingsOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setSettingsOverride(false);
    };

    document.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => document.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [isSettingsOpen]);

  useEffect(() => {
    if (!isSettingsOpen) return;
    const frame = frameSession?.session.frame;
    if (!frame) return;

    const handleBlur = () => {
      window.setTimeout(() => {
        if (document.activeElement === frame) setSettingsOverride(false);
      }, 0);
    };
    window.addEventListener("blur", handleBlur);
    return () => window.removeEventListener("blur", handleBlur);
  }, [frameSession?.session.frame, isSettingsOpen]);

  const groupedVoices = useMemo(() => {
    const groups = new Map<string, TtsVoice[]>();
    for (const voice of readAloud?.voices ?? []) {
      const list = groups.get(voice.model);
      if (list) list.push(voice);
      else groups.set(voice.model, [voice]);
    }
    return Array.from(groups.entries());
  }, [readAloud?.voices]);

  const selectedVoiceOptionValue = useMemo(() => {
    if (!readAloud) return "";
    const match = readAloud.voices.find(
      (voice) => voice.id === readAloud.voiceId && voice.model === readAloud.model,
    );
    return match ? `${match.model}::${match.id}` : "";
  }, [readAloud]);

  const activeVoiceDisplay = useMemo(() => {
    if (!readAloud) return "";
    if (!readAloud.configured) return "Set up TTS server";
    return formatTtsVoiceName({ id: readAloud.voiceId, model: readAloud.model });
  }, [readAloud]);

  const progressPercent = totalSentences > 0
    ? Math.min(100, Math.round(((currentIndex + 1) / totalSentences) * 100))
    : 0;

  const hostStyle = useMemo<React.CSSProperties>(() => {
    const scale = viewportInfo.scale ?? 1;
    if (isMobile) {
      const bottomOffset = Math.max(
        0,
        viewportInfo.layoutHeight - viewportInfo.offsetTop - viewportInfo.visualHeight,
      );
      return {
        bottom: bottomOffset + 78,
        left: viewportInfo.offsetLeft,
        width: viewportInfo.visualWidth,
        ...(scale !== 1
          ? { transform: `scale(${1 / scale})`, transformOrigin: "bottom center" }
          : {}),
      };
    }

    return {
      bottom: 16,
      left: 0,
      right: 0,
    };
  }, [isMobile, viewportInfo]);

  const handleSaveServer = (event: React.FormEvent) => {
    event.preventDefault();
    if (!readAloud) return;
    setServerFormError(null);
    setServerSavedNotice(false);

    const result = readAloud.updateServerConfig(draftBaseUrl, draftApiKey);
    if (!result.ok) {
      setServerFormError(result.error);
      return;
    }
    setDraftBaseUrlOverride(null);
    setDraftApiKeyOverride(null);
    setSettingsOverride(true);
    setServerSavedNotice(true);
  };

  const handlePlayToggle = () => {
    if (!readAloud) return;
    if (!readAloud.configured) {
      openSettings();
      return;
    }
    readAloud.togglePlayPause();
  };

  return (
    <div
      className={styles.viewportHost}
      style={hostStyle}
      data-theme={darkMode ? "dark" : undefined}
    >
      <AnimatePresence>
        {visible && readAloud && (
          <motion.div
            key="annotator-read-aloud-bar"
            ref={rootRef}
            className={styles.anchor}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 14 }}
            transition={{ type: "spring", stiffness: 440, damping: 32 }}
          >
            <AnimatePresence>
              {isSettingsOpen && (
                <motion.div
                  key="read-aloud-settings"
                  role="dialog"
                  aria-label="Read aloud settings"
                  className={styles.settingsPanel}
                  initial={{ opacity: 0, y: 10, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.98 }}
                  transition={{ type: "spring", stiffness: 460, damping: 34 }}
                >
                  <div className={styles.settingsHeader}>
                    <div className={styles.settingsTitleGroup}>
                      <span className={styles.settingsIconBadge} aria-hidden="true">
                        <Server size={14} />
                      </span>
                      <span className={styles.settingsTitle}>Read aloud settings</span>
                    </div>

                    <button
                      type="button"
                      className={styles.iconAction}
                      aria-label="Close read aloud settings"
                      onClick={closeSettings}
                    >
                      <Times size={14} aria-hidden="true" />
                    </button>
                  </div>

                  <form className={styles.section} onSubmit={handleSaveServer}>
                    <div className={styles.twoColServer}>
                      <div className={styles.section}>
                        <label htmlFor="read-aloud-server-url" className={styles.fieldLabel}>
                          TTS server URL
                        </label>
                        <input
                          id="read-aloud-server-url"
                          type="text"
                          inputMode="url"
                          className={styles.textInput}
                          value={draftBaseUrl}
                          placeholder="https://tts.mintcd.dev"
                          autoComplete="off"
                          spellCheck={false}
                          onChange={(event) => {
                            setDraftBaseUrlOverride(event.target.value);
                            setServerFormError(null);
                            setServerSavedNotice(false);
                          }}
                        />
                      </div>

                      <div className={styles.section}>
                        <label htmlFor="read-aloud-server-key" className={styles.fieldLabel}>
                          API key
                        </label>
                        <div className={styles.passwordField}>
                          <input
                            id="read-aloud-server-key"
                            type={showApiKey ? "text" : "password"}
                            className={styles.textInput}
                            value={draftApiKey}
                            placeholder="Optional bearer token"
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(event) => {
                              setDraftApiKeyOverride(event.target.value);
                              setServerSavedNotice(false);
                            }}
                          />
                          <button
                            type="button"
                            className={styles.passwordToggle}
                            aria-label={showApiKey ? "Hide API key" : "Show API key"}
                            onClick={() => setShowApiKey((prev) => !prev)}
                          >
                            {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className={styles.serverFooterRow}>
                      <span className={styles.fieldHint}>
                        OpenAI-compatible endpoint saved locally in this browser.
                      </span>
                      <div className={styles.actionRow}>
                        {configured && (
                          <button
                            type="button"
                            className={styles.secondaryAction}
                            onClick={() => {
                              readAloud.clearServerConfig();
                              setDraftBaseUrlOverride(null);
                              setDraftApiKeyOverride(null);
                              setServerFormError(null);
                              setServerSavedNotice(false);
                            }}
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="submit"
                          className={styles.primaryAction}
                          disabled={readAloud.voicesLoading}
                        >
                          {readAloud.voicesLoading ? "Loading..." : "Save & load voices"}
                        </button>
                      </div>
                    </div>

                    {serverFormError && (
                      <div className={styles.inlineError} role="alert">
                        <span className={styles.inlineErrorText}>{serverFormError}</span>
                      </div>
                    )}

                    {serverSavedNotice && !serverFormError && !readAloud.voicesLoading && !readAloud.voicesError && (
                      <div className={styles.inlineSuccess}>
                        Saved locally
                        {readAloud.voices.length > 0
                          ? ` - loaded ${readAloud.voices.length} voices.`
                          : "."}
                      </div>
                    )}
                  </form>

                  <div className={styles.panelDivider} />

                  <div className={styles.section}>
                    <div className={styles.sectionLabelRow}>
                      <label htmlFor="read-aloud-voice-select" className={styles.fieldLabel}>
                        Voice
                      </label>
                      <button
                        type="button"
                        className={styles.linkToggle}
                        onClick={() => setShowManualModel((prev) => !prev)}
                      >
                        {showManualModel ? "Hide manual IDs" : "Manual model / voice"}
                      </button>
                    </div>

                    {groupedVoices.length > 0 ? (
                      <div className={styles.voiceRow}>
                        <select
                          id="read-aloud-voice-select"
                          className={styles.selectInput}
                          value={selectedVoiceOptionValue}
                          onChange={(event) => {
                            const raw = event.target.value;
                            if (!raw) return;
                            const sep = raw.indexOf("::");
                            if (sep === -1) {
                              readAloud.setVoice(raw);
                            } else {
                              readAloud.setVoice(raw.slice(sep + 2), raw.slice(0, sep));
                            }
                          }}
                        >
                          {!selectedVoiceOptionValue && (
                            <option value="">
                              {readAloud.voiceId} ({readAloud.model})
                            </option>
                          )}
                          {groupedVoices.map(([modelName, items]) => (
                            <optgroup key={modelName} label={modelName}>
                              {items.map((voice) => (
                                <option
                                  key={`${voice.model}::${voice.id}`}
                                  value={`${voice.model}::${voice.id}`}
                                >
                                  {formatTtsVoiceLabel(voice)}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={styles.iconAction}
                          disabled={readAloud.voicesLoading || !configured}
                          aria-label="Reload voices"
                          title="Reload voices"
                          onClick={() => void readAloud.reloadVoices()}
                        >
                          <span className={readAloud.voicesLoading ? styles.spinning : undefined}>
                            <Refresh size={14} aria-hidden="true" />
                          </span>
                        </button>
                      </div>
                    ) : (
                      <div className={styles.inlineWarning}>
                        {readAloud.voicesLoading
                          ? "Loading voices from server..."
                          : readAloud.voicesError
                            ? readAloud.voicesError
                            : configured
                              ? "Click Save & load voices or enter a model and voice ID below."
                              : "Enter your TTS server URL and API key above to load voices."}
                      </div>
                    )}

                    {(showManualModel || (configured && groupedVoices.length === 0)) && (
                      <div className={styles.twoCol}>
                        <div className={styles.section}>
                          <label htmlFor="read-aloud-model-input" className={styles.fieldLabel}>
                            Model
                          </label>
                          <input
                            id="read-aloud-model-input"
                            type="text"
                            className={styles.textInput}
                            value={readAloud.model}
                            placeholder="kokoro or tts-1"
                            onChange={(event) => readAloud.setModel(event.target.value)}
                          />
                        </div>
                        <div className={styles.section}>
                          <label htmlFor="read-aloud-voice-input" className={styles.fieldLabel}>
                            Voice ID
                          </label>
                          <input
                            id="read-aloud-voice-input"
                            type="text"
                            className={styles.textInput}
                            value={readAloud.voiceId}
                            placeholder="af_heart or alloy"
                            onChange={(event) => readAloud.setVoice(event.target.value, readAloud.model)}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className={styles.section}>
                    <div className={styles.sectionLabelRow}>
                      <span className={styles.fieldLabel}>Speed</span>
                      <span className={styles.fieldHint}>{formatSpeed(readAloud.speed)}</span>
                    </div>
                    <div className={styles.speedRow} role="radiogroup" aria-label="Playback speed">
                      {TTS_SPEED_OPTIONS.map((option) => {
                        const active = Math.abs(readAloud.speed - option) < 0.01;
                        return (
                          <button
                            key={option}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`${styles.speedChip} ${active ? styles.speedChipActive : ""}`}
                            onClick={() => readAloud.setSpeed(option)}
                          >
                            {formatSpeed(option)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={styles.twoCol}>
                    <div className={styles.section}>
                      <label htmlFor="read-aloud-sentence-pause" className={styles.fieldLabel}>
                        Sentence pause
                      </label>
                      <div className={styles.unitField}>
                        <input
                          id="read-aloud-sentence-pause"
                          type="number"
                          inputMode="numeric"
                          min={MIN_TTS_PAUSE_MS}
                          max={MAX_TTS_PAUSE_MS}
                          step={50}
                          className={styles.textInput}
                          value={sentencePauseDraft ?? String(readAloud.sentencePauseMs)}
                          onChange={(event) => {
                            const raw = event.target.value;
                            setSentencePauseDraft(raw);
                            if (raw.trim() !== "") {
                              const next = Number(raw);
                              if (Number.isFinite(next)) {
                                readAloud.setSentencePauseMs(next);
                              }
                            }
                          }}
                          onBlur={() => {
                            if (sentencePauseDraft !== null && sentencePauseDraft.trim() === "") {
                              readAloud.setSentencePauseMs(0);
                            }
                            setSentencePauseDraft(null);
                          }}
                        />
                        <span className={styles.unitSuffix} aria-hidden="true">ms</span>
                      </div>
                    </div>

                    <div className={styles.section}>
                      <label htmlFor="read-aloud-paragraph-pause" className={styles.fieldLabel}>
                        Paragraph pause
                      </label>
                      <div className={styles.unitField}>
                        <input
                          id="read-aloud-paragraph-pause"
                          type="number"
                          inputMode="numeric"
                          min={MIN_TTS_PAUSE_MS}
                          max={MAX_TTS_PAUSE_MS}
                          step={50}
                          className={styles.textInput}
                          value={paragraphPauseDraft ?? String(readAloud.paragraphPauseMs)}
                          onChange={(event) => {
                            const raw = event.target.value;
                            setParagraphPauseDraft(raw);
                            if (raw.trim() !== "") {
                              const next = Number(raw);
                              if (Number.isFinite(next)) {
                                readAloud.setParagraphPauseMs(next);
                              }
                            }
                          }}
                          onBlur={() => {
                            if (paragraphPauseDraft !== null && paragraphPauseDraft.trim() === "") {
                              readAloud.setParagraphPauseMs(0);
                            }
                            setParagraphPauseDraft(null);
                          }}
                        />
                        <span className={styles.unitSuffix} aria-hidden="true">ms</span>
                      </div>
                    </div>
                  </div>

                  <span className={styles.fieldHint}>
                    Double-click any sentence on the page to start reading from there.
                  </span>
                </motion.div>
              )}
            </AnimatePresence>

            {readAloud.error && (
              <div className={styles.inlineError} role="alert">
                <span className={styles.inlineErrorText}>{readAloud.error}</span>
                <span className={styles.inlineErrorActions}>
                  <button
                    type="button"
                    className={styles.inlineErrorButton}
                    onClick={openSettings}
                  >
                    Settings
                  </button>
                  {configured && (
                    <button
                      type="button"
                      className={styles.inlineErrorButton}
                      onClick={() => readAloud.play()}
                    >
                      Retry
                    </button>
                  )}
                </span>
              </div>
            )}

            <div className={styles.bar} role="region" aria-label="Read aloud player">
              <div className={styles.transportGroup}>
                <button
                  type="button"
                  className={styles.iconAction}
                  disabled={totalSentences === 0 || currentIndex <= 0}
                  aria-label="Previous sentence"
                  title="Previous sentence"
                  onClick={readAloud.previous}
                >
                  <SkipBack size={15} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className={styles.playButton}
                  disabled={totalSentences === 0}
                  aria-label={
                    !configured
                      ? "Configure TTS server to play"
                      : status === "loading"
                        ? "Pause loading speech"
                        : status === "playing"
                          ? "Pause read aloud"
                          : "Play read aloud"
                  }
                  title={
                    !configured
                      ? "Configure TTS server"
                      : isPlayingOrLoading
                        ? "Pause"
                        : "Play"
                  }
                  onClick={handlePlayToggle}
                >
                  {status === "loading" ? (
                    <span className={styles.spinning} aria-hidden="true">
                      <Spinner size={16} />
                    </span>
                  ) : status === "playing" ? (
                    <Pause size={16} aria-hidden="true" />
                  ) : (
                    <Play size={16} aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  className={styles.iconAction}
                  disabled={totalSentences === 0 || currentIndex >= totalSentences - 1}
                  aria-label="Next sentence"
                  title="Next sentence"
                  onClick={readAloud.next}
                >
                  <SkipForward size={15} aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                className={styles.previewButton}
                aria-expanded={isSettingsOpen}
                title={currentSentence?.text || "No readable text on this page"}
                onClick={toggleSettings}
              >
                <span
                  className={`${styles.sentenceText} ${
                    !currentSentence ? styles.sentenceTextEmpty : ""
                  }`}
                >
                  {currentSentence ? currentSentence.text : "No readable text on this page"}
                </span>
                <span className={styles.metaRow}>
                  <span className={styles.progressTrack} aria-hidden="true">
                    <span
                      className={styles.progressFill}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </span>
                  <span className={styles.metaText}>
                    {totalSentences > 0 ? `${currentIndex + 1}/${totalSentences}` : "0/0"}
                    {" · "}
                    {activeVoiceDisplay}
                    {configured ? ` · ${formatSpeed(readAloud.speed)}` : ""}
                  </span>
                </span>
              </button>

              <button
                type="button"
                className={`${styles.iconAction} ${isSettingsOpen ? styles.iconActionActive : ""}`}
                aria-label="Read aloud server, voice, and speed settings"
                aria-expanded={isSettingsOpen}
                title="TTS server, voice & speed"
                onClick={toggleSettings}
              >
                <Sliders size={15} aria-hidden="true" />
                {!configured && <span className={styles.iconDot} aria-hidden="true" />}
              </button>

              <span className={styles.divider} aria-hidden="true" />

              <button
                type="button"
                className={styles.iconAction}
                aria-label="Close read aloud"
                title="Close read aloud"
                onClick={() => {
                  setSettingsOverride(null);
                  setDraftBaseUrlOverride(null);
                  setDraftApiKeyOverride(null);
                  readAloud.close();
                }}
              >
                <Times size={14} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default ReadAloudBar;
