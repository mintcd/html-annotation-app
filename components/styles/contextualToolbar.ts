import type React from "react";

export type ViewportBounds = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
};

export type AnchorBox = {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly width: number;
};

export function getVisualViewport(): ViewportBounds {
  const visualViewport = typeof window !== "undefined" ? window.visualViewport : null;
  const left = visualViewport?.offsetLeft ?? 0;
  const top = visualViewport?.offsetTop ?? 0;
  const width = visualViewport?.width ?? (typeof window !== "undefined" ? window.innerWidth : 0);
  const height = visualViewport?.height ?? (typeof window !== "undefined" ? window.innerHeight : 0);
  return { left, top, right: left + width, bottom: top + height, width, height };
}

export function clampedFloatingPosition(
  anchor: AnchorBox,
  elementWidth: number,
  elementHeight: number,
  gap: number,
): { top: number; left: number } {
  const viewport = getVisualViewport();
  const margin = 12;
  const below = anchor.bottom + gap;
  const above = anchor.top - elementHeight - gap;

  return {
    top: below + elementHeight <= viewport.bottom - margin
      ? below
      : Math.max(viewport.top + margin, above),
    left: Math.min(
      Math.max(anchor.left + (anchor.width / 2) - (elementWidth / 2), viewport.left + margin),
      Math.max(viewport.left + margin, viewport.right - elementWidth - margin),
    ),
  };
}

export function createContextualToolbarBaseStyles(isMobile: boolean) {
  return {
    controlSize: (isMobile ? "large" : "medium") as "large" | "medium",

    menuSurface: {
      position: "fixed" as const,
      zIndex: 1,
      display: "flex",
      alignItems: "center",
      gap: isMobile ? 6 : 4,
      padding: isMobile ? 6 : 5,
      border: "1px solid rgba(217, 226, 239, 0.9)",
      borderRadius: "var(--ds-radius-xl)",
      color: "var(--ds-color-text-secondary)",
      background: "rgba(255, 255, 255, 0.96)",
      boxShadow: "0 16px 42px rgba(21, 32, 51, 0.18)",
      backdropFilter: "blur(20px)",
      fontFamily: "var(--ds-font-family-sans)",
      WebkitTapHighlightColor: "transparent",
    } satisfies React.CSSProperties,

    iconWrap: {
      position: "relative" as const,
      display: "inline-grid",
      placeItems: "center",
    } satisfies React.CSSProperties,

    highlightIcon: (color: string): React.CSSProperties => ({
      display: "inline-grid",
      placeItems: "center",
      paddingBottom: 2,
      color: "var(--ds-color-text-secondary)",
      boxShadow: `inset 0 -3px 0 ${color}`,
    }),

    colorSwatch: (color: string): React.CSSProperties => ({
      width: isMobile ? 20 : 18,
      height: isMobile ? 20 : 18,
      borderRadius: "var(--ds-radius-full)",
      background: color,
      border: "2px solid var(--ds-color-surface)",
      boxShadow: "0 0 0 1px rgba(21, 32, 51, 0.22), 0 1px 2px rgba(21, 32, 51, 0.14)",
      boxSizing: "border-box",
    }),

    separator: {
      width: 1,
      height: isMobile ? 28 : 24,
      margin: "0 1px",
      background: "var(--ds-color-border)",
    } satisfies React.CSSProperties,
  };
}
