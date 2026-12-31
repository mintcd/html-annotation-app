"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  FALLBACK_HIGHLIGHT_COLOR_ID,
  resolveHighlightColorHex,
} from "../../src/core/domain/records";
import {
  useHighlightColorsQuery,
  useSeedDefaultHighlightColors,
} from "../../src/sync/useHighlightColors";

export type HighlightPaletteContextValue = {
  readonly highlightColors: HighlightColor[];
  readonly highlightColorsComplete: boolean;
  readonly currentHighlightColorId: string;
  readonly currentHighlightColor: string;
  readonly setCurrentHighlightColor: (colorId: string) => void;
  readonly resolveColorHex: (colorRef: string | null | undefined) => string;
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
  const { data: highlightColors, complete: highlightColorsComplete } = useHighlightColorsQuery();
  const [selectedColorId, setSelectedColorId] = useState<string | null>(null);

  const currentHighlightColorId = useMemo(() => {
    if (selectedColorId && highlightColors.some((entry) => entry.id === selectedColorId)) {
      return selectedColorId;
    }
    return (
      highlightColors.find((entry) => entry.id === FALLBACK_HIGHLIGHT_COLOR_ID)?.id
      ?? highlightColors[0]?.id
      ?? selectedColorId
      ?? FALLBACK_HIGHLIGHT_COLOR_ID
    );
  }, [highlightColors, selectedColorId]);

  const resolveColorHex = useCallback(
    (colorRef: string | null | undefined) =>
      resolveHighlightColorHex(colorRef, highlightColors),
    [highlightColors],
  );

  const currentHighlightColor = useMemo(
    () => resolveColorHex(currentHighlightColorId),
    [currentHighlightColorId, resolveColorHex],
  );

  const setCurrentHighlightColor = useCallback((colorId: string) => {
    setSelectedColorId(colorId);
  }, []);

  const value = useMemo<HighlightPaletteContextValue>(
    () => ({
      highlightColors,
      highlightColorsComplete,
      currentHighlightColorId,
      currentHighlightColor,
      setCurrentHighlightColor,
      resolveColorHex,
    }),
    [
      currentHighlightColor,
      currentHighlightColorId,
      highlightColors,
      highlightColorsComplete,
      resolveColorHex,
      setCurrentHighlightColor,
    ],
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
