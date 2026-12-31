"use client";

import { useReadingMode } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { ReadingMode } from "./icons";
import toolbarStyles from "./styles/AnnotatorToolbar.module.css";

export type ReadingModeToggleProps = {
  variant?: "icon" | "menu-item";
  onToggle?: () => void;
};

export function ReadingModeToggle({
  variant = "icon",
  onToggle,
}: ReadingModeToggleProps) {
  const state = useReadingMode();
  if (!state) return null;

  const handleClick = () => {
    state.toggle();
    onToggle?.();
  };

  if (variant === "menu-item") {
    return (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={state.enabled}
        disabled={!state.available}
        className={toolbarStyles.menuItem}
        onClick={handleClick}
      >
        <span
          className={`${toolbarStyles.menuItemIcon} ${state.enabled ? toolbarStyles.menuItemIconActive : ""}`}
          aria-hidden="true"
        >
          <ReadingMode size={15} />
        </span>
        <span className={toolbarStyles.menuItemLabel}>Reading mode</span>
        <span className={toolbarStyles.menuItemTrailing} aria-hidden="true">
          <span
            className={`${toolbarStyles.switchTrack} ${state.enabled ? toolbarStyles.switchTrackChecked : ""}`}
          >
            <span className={toolbarStyles.switchThumb} />
          </span>
        </span>
      </button>
    );
  }

  return (
    <IconButton
      label={state.enabled ? "Turn off reading mode" : "Turn on reading mode"}
      title={state.enabled ? "Turn off reading mode" : "Turn on reading mode"}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available}
      onClick={handleClick}
    >
      <ReadingMode size={14} />
    </IconButton>
  );
}
