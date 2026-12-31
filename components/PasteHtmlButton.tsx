"use client";

import { usePasteHtml } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { PasteHtml } from "./icons";
import toolbarStyles from "./styles/AnnotatorToolbar.module.css";

export type PasteHtmlButtonProps = {
  variant?: "icon" | "menu-item";
  onOpen?: () => void;
};

export function PasteHtmlButton({
  variant = "icon",
  onOpen,
}: PasteHtmlButtonProps) {
  const state = usePasteHtml();
  if (!state) return null;

  const handleClick = () => {
    onOpen?.();
    state.open();
  };

  if (variant === "menu-item") {
    return (
      <button
        type="button"
        role="menuitem"
        className={toolbarStyles.menuItem}
        onClick={handleClick}
      >
        <span className={toolbarStyles.menuItemIcon} aria-hidden="true">
          <PasteHtml size={15} />
        </span>
        <span className={toolbarStyles.menuItemLabel}>Paste HTML</span>
      </button>
    );
  }

  return (
    <IconButton
      label="Paste page HTML"
      title="Paste HTML when page content is blocked"
      size="small"
      onClick={handleClick}
    >
      <PasteHtml size={14} />
    </IconButton>
  );
}
