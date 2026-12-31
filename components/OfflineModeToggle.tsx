"use client";

import { useOfflineMode } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { OfflineDownload, OfflineSaved } from "./icons";
import toolbarStyles from "./styles/AnnotatorToolbar.module.css";

export type OfflineModeToggleProps = {
  variant?: "icon" | "menu-item";
  onToggle?: () => void;
};

export function OfflineModeToggle({
  variant = "icon",
  onToggle,
}: OfflineModeToggleProps) {
  const state = useOfflineMode();
  if (!state) return null;

  const label = state.busy
    ? state.enabled
      ? "Removing offline copy..."
      : "Saving for offline..."
    : state.enabled
      ? "Available offline"
      : "Available offline";

  const handleClick = () => {
    void state.toggle().then(() => {
      onToggle?.();
    });
  };

  if (variant === "menu-item") {
    return (
      <>
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={state.enabled}
          aria-busy={state.busy || undefined}
          disabled={!state.available || state.busy}
          className={toolbarStyles.menuItem}
          title={
            state.enabled
              ? "Remove saved offline copy of this webpage"
              : "Save this webpage on this device for offline access"
          }
          onClick={handleClick}
        >
          <span
            className={`${toolbarStyles.menuItemIcon} ${state.enabled ? toolbarStyles.menuItemIconActive : ""}`}
            aria-hidden="true"
          >
            {state.enabled ? <OfflineSaved size={15} /> : <OfflineDownload size={15} />}
          </span>
          <span className={toolbarStyles.menuItemLabel}>{label}</span>
          <span className={toolbarStyles.menuItemTrailing} aria-hidden="true">
            <span
              className={`${toolbarStyles.switchTrack} ${state.enabled ? toolbarStyles.switchTrackChecked : ""}`}
            >
              <span className={toolbarStyles.switchThumb} />
            </span>
          </span>
        </button>
        {state.error && (
          <div className={toolbarStyles.menuItemError} role="alert">
            {state.error}
          </div>
        )}
      </>
    );
  }

  return (
    <IconButton
      label={state.enabled ? "Remove offline copy" : "Make available offline"}
      title={state.error ?? (state.enabled ? "Remove offline copy" : "Make available offline")}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available || state.busy}
      onClick={handleClick}
    >
      {state.enabled ? <OfflineSaved size={14} /> : <OfflineDownload size={14} />}
    </IconButton>
  );
}
