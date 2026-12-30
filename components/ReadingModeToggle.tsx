"use client";

import { useReadingMode } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { ReadingMode } from "./icons";

export function ReadingModeToggle() {
  const state = useReadingMode();
  if (!state) return null;

  return (
    <IconButton
      label={state.enabled ? "Turn off reading mode" : "Turn on reading mode"}
      title={state.enabled ? "Turn off reading mode" : "Turn on reading mode"}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available}
      onClick={state.toggle}
    >
      <ReadingMode size={13} />
    </IconButton>
  );
}
