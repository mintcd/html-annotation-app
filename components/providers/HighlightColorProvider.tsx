"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { FALLBACK_HIGHLIGHT_COLOR } from "../../src/core/domain/records";
import {
  useHighlightColorsQuery,
  useSeedDefaultHighlightColors,
} from "../../src/sync/useHighlightColors";

export type HighlightPaletteContextValue = {
  readonly highlightColors: HighlightColor[];
  readonly currentHighlightColor: string;
  readonly setCurrentHighlightColor: (color: string) => void;
};

const HighlightPaletteContext = createContext<HighlightPaletteContextValue | null>(null);

/**
 * Isolated leaf component that subscribes to `useSyncStatus()` to seed default
 * highlight colors once initial sync completes, without re-rendering consumers
 * of `HighlightColorProvider`.
 */
function HighlightColorSeeder() {
  useSeedDefaultHighlightColors();
  return null;
}

export function HighlightColorProvider({ children }: { readonly children: ReactNode }) {
  const { data: highlightColors } = useHighlightColorsQuery();
  const [selectedColor, setSelectedColor] = useState<string | null>(null);

  const currentHighlightColor = useMemo(() => {
    if (selectedColor && highlightColors.some((entry) => entry.color === selectedColor)) {
      return selectedColor;
    }
    return highlightColors[0]?.color ?? selectedColor ?? FALLBACK_HIGHLIGHT_COLOR;
  }, [highlightColors, selectedColor]);

  const setCurrentHighlightColor = useCallback((color: string) => {
    setSelectedColor(color);
  }, []);

  const value = useMemo<HighlightPaletteContextValue>(
    () => ({
      highlightColors,
      currentHighlightColor,
      setCurrentHighlightColor,
    }),
    [currentHighlightColor, highlightColors, setCurrentHighlightColor],
  );

  return (
    <HighlightPaletteContext.Provider value={value}>
      <HighlightColorSeeder />
      {children}
    </HighlightPaletteContext.Provider>
  );
}

export function useHighlightPalette(): HighlightPaletteContextValue {
  const ctx = useContext(HighlightPaletteContext);
  if (!ctx) {
    throw new Error("useHighlightPalette must be used within a HighlightColorProvider");
  }
  return ctx;
}

export function useHighlightPaletteOptional(): HighlightPaletteContextValue | null {
  return useContext(HighlightPaletteContext);
}
