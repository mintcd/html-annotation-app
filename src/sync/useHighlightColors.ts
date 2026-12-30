"use client";

import { useEffect, useMemo, useRef } from "react";
import { useDatabase, useLiveQuery, useSyncStatus } from "../../lib/sync.ts";
import { highlightColorFromRow } from "../core/domain/records.ts";
import { seedDefaultHighlightColors } from "./syncWrites.ts";

export type HighlightColorsQueryResult = {
  readonly data: HighlightColor[];
  readonly loading: boolean;
  readonly complete: boolean;
  readonly error: string | undefined;
};

/**
 * Pure reactive highlight-color query without subscribing to `useSyncStatus()`.
 */
export function useHighlightColorsQuery(): HighlightColorsQueryResult {
  const query = useLiveQuery((q) => q.from("HighlightColor").select());

  const data = useMemo(
    () => query.rows.map(highlightColorFromRow),
    [query.rows],
  );

  return {
    data,
    loading: query.status === "loading",
    complete: query.complete,
    error: query.error?.message,
  };
}

/**
 * Seeds the default highlight palette once the initial sync finishes and the
 * local replica has no highlight colors. Mount in a leaf component to isolate
 * `useSyncStatus()` re-renders from the rest of the workspace.
 */
export function useSeedDefaultHighlightColors(): void {
  const db = useDatabase();
  const { ready, status } = useSyncStatus();
  const query = useLiveQuery((q) => q.from("HighlightColor").select());
  const seedingRef = useRef(false);

  useEffect(() => {
    if (
      !ready
      || status.state === "syncing"
      || query.status !== "ready"
      || !query.complete
      || query.rows.length > 0
      || seedingRef.current
    ) {
      return;
    }

    seedingRef.current = true;
    void seedDefaultHighlightColors(db)
      .catch((error: unknown) => {
        console.warn("Failed to seed highlight colors", error);
      })
      .finally(() => {
        seedingRef.current = false;
      });
  }, [db, query.complete, query.rows.length, query.status, ready, status.state]);
}

export function useHighlightColors(): {
  readonly data: HighlightColor[];
  readonly loading: boolean;
  readonly error: string | undefined;
} {
  useSeedDefaultHighlightColors();
  const { data, loading, error } = useHighlightColorsQuery();
  return { data, loading, error };
}
