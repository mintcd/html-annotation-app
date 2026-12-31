"use client";

import { useFindInPage } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { Search } from "./icons";
import toolbarStyles from "./styles/AnnotatorToolbar.module.css";

export type FindInPageToggleProps = {
  variant?: "icon" | "menu-item";
  onToggle?: () => void;
};

export function FindInPageToggle({
  variant = "icon",
  onToggle,
}: FindInPageToggleProps) {
  const state = useFindInPage();
  if (!state) return null;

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
        role="menuitem"
        disabled={!state.available}
        className={toolbarStyles.menuItem}
        onClick={handleClick}
      >
        <span
          className={`${toolbarStyles.menuItemIcon} ${state.open ? toolbarStyles.menuItemIconActive : ""}`}
          aria-hidden="true"
        >
          <Search size={15} />
        </span>
        <span className={toolbarStyles.menuItemLabel}>Find in page</span>
        <span className={toolbarStyles.menuItemTrailing} aria-hidden="true">
          <kbd className={toolbarStyles.shortcut}>Ctrl+F</kbd>
        </span>
      </button>
    );
  }

  return (
    <IconButton
      label={state.open ? "Close find in page" : "Find in page"}
      title={state.open ? "Close find in page" : "Find in page (Ctrl/⌘ + F)"}
      size="small"
      tone={state.open ? "primary" : "neutral"}
      aria-pressed={state.open}
      disabled={!state.available}
      onClick={handleClick}
    >
      <Search size={14} />
    </IconButton>
  );
}
