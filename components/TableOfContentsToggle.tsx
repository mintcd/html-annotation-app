"use client";

import { useTableOfContents } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { TableOfContents } from "./icons";
import toolbarStyles from "./styles/AnnotatorToolbar.module.css";

export type TableOfContentsToggleProps = {
  variant?: "icon" | "menu-item";
  onToggle?: () => void;
};

export function TableOfContentsToggle({
  variant = "icon",
  onToggle,
}: TableOfContentsToggleProps) {
  const state = useTableOfContents();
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
          <TableOfContents size={15} />
        </span>
        <span className={toolbarStyles.menuItemLabel}>Table of contents</span>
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
      label={state.enabled ? "Hide table of contents" : "Show table of contents"}
      title={state.enabled ? "Hide table of contents" : "Show table of contents"}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available}
      onClick={handleClick}
    >
      <TableOfContents size={14} />
    </IconButton>
  );
}
