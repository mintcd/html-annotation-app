import type React from "react";
import { useElementWidth, useMobile } from "../../src/hooks";
import {
  clampedFloatingPosition,
  createContextualToolbarBaseStyles,
  getVisualViewport,
} from "./contextualToolbar";

export default function useMenuOnFocusStyles(
  ref: React.RefObject<HTMLElement | null>,
  rect: DOMRect | null,
  textareaFocus: boolean,
  commentAnchor: DOMRect | null,
) {
  const { isMobile } = useMobile();
  const menuWidth = useElementWidth(ref, rect);
  const viewport = getVisualViewport();
  const estimatedMenuWidth = menuWidth || (isMobile ? 170 : 150);
  const menuHeight = isMobile ? 58 : 50;
  const commentWidth = Math.min(320, Math.max(240, viewport.width - 24));
  const commentHeight = 174;

  const position = rect
    ? clampedFloatingPosition(rect, estimatedMenuWidth, menuHeight, 10)
    : { top: 0, left: 0 };
  const commentPosition = commentAnchor
    ? clampedFloatingPosition(commentAnchor, commentWidth, commentHeight, 10)
    : rect
      ? clampedFloatingPosition(rect, commentWidth, commentHeight, menuHeight + 18)
      : { top: 0, left: 0 };

  const base = createContextualToolbarBaseStyles(isMobile);

  return {
    controlSize: base.controlSize,

    menuContainer: {
      ...base.menuSurface,
      ...position,
    },

    iconWrap: base.iconWrap,

    commentIndicator: {
      position: "absolute" as const,
      top: -4,
      right: -5,
      width: 7,
      height: 7,
      border: "1.5px solid var(--ds-color-surface)",
      borderRadius: "var(--ds-radius-full)",
      background: "var(--ds-color-primary)",
    },

    highlightIcon: base.highlightIcon,

    separator: base.separator,

    commentInputContainer: {
      position: "fixed" as const,
      zIndex: 2,
      width: commentWidth,
      boxSizing: "border-box" as const,
      border: "1px solid rgba(217, 226, 239, 0.92)",
      borderRadius: "var(--ds-radius-xl)",
      color: "var(--ds-color-text)",
      background: "rgba(255, 255, 255, 0.98)",
      boxShadow: "0 20px 48px rgba(21, 32, 51, 0.2)",
      backdropFilter: "blur(20px)",
      padding: "var(--ds-space-3)",
      fontFamily: "var(--ds-font-family-sans)",
      ...commentPosition,
    },

    commentHeader: {
      display: "flex",
      alignItems: "baseline",
      justifyContent: "space-between",
      gap: "var(--ds-space-2)",
      marginBottom: "var(--ds-space-2)",
    },

    commentLabel: {
      color: "var(--ds-color-text)",
      fontSize: "var(--ds-font-size-xs)",
      fontWeight: "var(--ds-font-weight-bold)",
    },

    commentHint: {
      color: "var(--ds-color-text-tertiary)",
      fontSize: "0.625rem",
    },

    commentTextarea: {
      display: "block",
      width: "100%",
      height: isMobile ? 84 : 78,
      boxSizing: "border-box" as const,
      padding: "var(--ds-space-3)",
      paddingRight: 44,
      border: `1px solid ${textareaFocus ? "var(--ds-color-focus)" : "var(--ds-color-border)"}`,
      borderRadius: "var(--ds-radius-lg)",
      outline: "none",
      color: "var(--ds-color-text)",
      background: "var(--ds-color-slate-25)",
      boxShadow: textareaFocus ? "var(--ds-focus-ring)" : "inset 0 1px 2px rgba(21, 32, 51, 0.04)",
      fontFamily: "inherit",
      fontSize: "var(--ds-font-size-sm)",
      lineHeight: "var(--ds-line-height-normal)",
      resize: "none",
    },

    saveCommentButton: {
      position: "absolute" as const,
      right: 18,
      bottom: 42,
      borderRadius: "var(--ds-radius-md)",
    },

    saveHint: {
      display: "block",
      marginTop: "var(--ds-space-2)",
      color: "var(--ds-color-text-tertiary)",
      fontSize: "0.625rem",
      textAlign: "right" as const,
    },
  };
}
