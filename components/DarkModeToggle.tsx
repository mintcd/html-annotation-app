"use client";

import { useDarkMode } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { DarkMode, LightMode } from "./icons";
import toolbarStyles from "./styles/AnnotatorToolbar.module.css";

export type DarkModeToggleProps = {
  variant?: "icon" | "menu-item";
  onToggle?: () => void;
};

export function DarkModeToggle({
  variant = "icon",
  onToggle,
}: DarkModeToggleProps) {
  const state = useDarkMode();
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
          {state.enabled ? <LightMode size={15} /> : <DarkMode size={15} />}
        </span>
        <span className={toolbarStyles.menuItemLabel}>Dark mode</span>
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
      label={state.enabled ? "Turn off dark mode" : "Turn on dark mode"}
      title={state.enabled ? "Turn off dark mode" : "Turn on dark mode"}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available}
      onClick={handleClick}
    >
      {state.enabled ? <LightMode size={14} /> : <DarkMode size={14} />}
    </IconButton>
  );
}
