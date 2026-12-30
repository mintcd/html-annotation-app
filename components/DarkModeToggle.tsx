"use client";

import { useDarkMode } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { DarkMode, LightMode } from "./icons";

export function DarkModeToggle() {
  const state = useDarkMode();
  if (!state) return null;

  return (
    <IconButton
      label={state.enabled ? "Turn off dark mode" : "Turn on dark mode"}
      title={state.enabled ? "Turn off dark mode" : "Turn on dark mode"}
      size="small"
      tone={state.enabled ? "primary" : "neutral"}
      aria-pressed={state.enabled}
      disabled={!state.available}
      onClick={state.toggle}
    >
      {state.enabled ? <LightMode size={13} /> : <DarkMode size={13} />}
    </IconButton>
  );
}
