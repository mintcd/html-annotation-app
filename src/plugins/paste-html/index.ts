"use client";

import { useCallback, useMemo, useState } from "react";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import {
  defineFramePlugin,
  type FrameHostContext,
  type FrameStorageIdentity,
} from "../types.ts";

export const PASTE_HTML_PLUGIN_ID = "paste-html";

export type PasteHtmlPluginState = {
  readonly isOpen: boolean;
  readonly dialogError?: string;
  readonly frameError: string;
  readonly frameStorage: FrameStorageIdentity;
  readonly open: (error?: string) => void;
  readonly close: () => void;
  readonly reloadFrame: () => Promise<void>;
};

function errorFromPayload(payload: unknown): string | undefined {
  if (payload && typeof payload === "object" && "error" in payload) {
    const error = (payload as { error?: unknown }).error;
    return typeof error === "string" ? error : undefined;
  }
  return undefined;
}

function usePasteHtmlPlugin(host: FrameHostContext): PasteHtmlPluginState {
  const {
    dialog,
    error: frameError,
    errorKind,
    frameStorage,
    reloadFrame,
  } = host;
  const openDialog = dialog?.open;
  const closeDialog = dialog?.close;
  const [localDialog, setLocalDialog] = useState<{ open: boolean; error?: string }>({
    open: false,
  });
  const [dismissedFrameError, setDismissedFrameError] = useState<string>("");

  const explicitlyOpen = dialog
    ? dialog.activePluginId === PASTE_HTML_PLUGIN_ID
    : localDialog.open;

  const autoOpenOnFrameLoadError =
    errorKind === "frameLoad"
    && Boolean(frameError)
    && dismissedFrameError !== frameError
    && (!dialog || dialog.activePluginId === null);

  const isOpen = explicitlyOpen || autoOpenOnFrameLoadError;

  const dialogError = explicitlyOpen
    ? dialog
      ? dialog.activePluginId === PASTE_HTML_PLUGIN_ID
        ? errorFromPayload(dialog.payload)
        : undefined
      : localDialog.error
    : frameError || undefined;

  const open = useCallback(
    (error?: string) => {
      const resolvedError = error ?? (frameError || undefined);
      setDismissedFrameError("");
      if (openDialog) {
        openDialog(
          PASTE_HTML_PLUGIN_ID,
          resolvedError === undefined ? undefined : { error: resolvedError },
        );
      } else {
        setLocalDialog({ open: true, error: resolvedError });
      }
    },
    [frameError, openDialog],
  );

  const close = useCallback(() => {
    if (errorKind === "frameLoad" && frameError) {
      setDismissedFrameError(frameError);
    }
    if (closeDialog) closeDialog();
    else setLocalDialog({ open: false });
  }, [closeDialog, errorKind, frameError]);

  return useMemo(
    () => ({
      isOpen,
      dialogError,
      frameError,
      frameStorage,
      open,
      close,
      reloadFrame,
    }),
    [close, dialogError, frameError, frameStorage, isOpen, open, reloadFrame],
  );
}

export const pasteHtmlPlugin = defineFramePlugin<PasteHtmlPluginState>({
  id: PASTE_HTML_PLUGIN_ID,
  usePlugin: usePasteHtmlPlugin,
});

export function usePasteHtml(): PasteHtmlPluginState | undefined {
  return useFramePlugin(pasteHtmlPlugin);
}
