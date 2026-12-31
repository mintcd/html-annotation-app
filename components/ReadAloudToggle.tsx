"use client";

import { useReadAloud } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { ReadAloud } from "./icons";
import toolbarStyles from "./styles/AnnotatorToolbar.module.css";

export type ReadAloudToggleProps = {
  variant?: "icon" | "menu-item";
  onToggle?: () => void;
};

export function ReadAloudToggle({
  variant = "icon",
  onToggle,
}: ReadAloudToggleProps) {
  const state = useReadAloud();
  if (!state) return null;

  const isPlaying = state.status === "playing" || state.status === "loading";

  const handleClick = () => {
    const opening = !state.open;
    state.toggleBar();
    if (opening) {
      onToggle?.();
    }
  };

  if (variant === "menu-item") {
    return (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={state.open}
        disabled={!state.available}
        className={toolbarStyles.menuItem}
        onClick={handleClick}
      >
        <span
          className={`${toolbarStyles.menuItemIcon} ${state.open ? toolbarStyles.menuItemIconActive : ""}`}
          aria-hidden="true"
        >
          <ReadAloud size={15} />
        </span>
        <span className={toolbarStyles.menuItemLabel}>Read aloud</span>
        <span className={toolbarStyles.menuItemTrailing} aria-hidden="true">
          <span
            className={`${toolbarStyles.switchTrack} ${state.open ? toolbarStyles.switchTrackChecked : ""}`}
          >
            <span className={toolbarStyles.switchThumb} />
          </span>
        </span>
      </button>
    );
  }

  return (
    <IconButton
      label={state.open ? "Close read aloud" : isPlaying ? "Read aloud (playing)" : "Read aloud"}
      title={state.open ? "Close read aloud" : "Read aloud"}
      size="small"
      tone={state.open ? "primary" : "neutral"}
      aria-pressed={state.open}
      disabled={!state.available}
      onClick={handleClick}
    >
      <ReadAloud size={14} />
    </IconButton>
  );
}
