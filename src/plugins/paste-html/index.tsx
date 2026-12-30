"use client";

import { useCallback, useMemo, useState } from "react";
import { useAnnotatorOverlayOptional } from "@/components/AnnotatorOverlay.context";
import { Button } from "@/components/design-system/button";
import { IconButton } from "@/components/design-system/icon-button";
import { PasteHtml } from "@/components/icons";
import { OverlayFocusScope } from "@/components/overlay";
import PasteHtmlDialog from "@/components/PasteHtmlDialog";
import annotationStyles from "@/components/styles/Annotator.styles";
import { useFrameHost, useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";

export const PASTE_HTML_PLUGIN_ID = "paste-html";

export type PasteHtmlPluginState = {
  readonly isOpen: boolean;
  readonly dialogError?: string;
  readonly frameError: string;
  readonly open: (error?: string) => void;
  readonly close: () => void;
};

function errorFromPayload(payload: unknown): string | undefined {
  if (payload && typeof payload === "object" && "error" in payload) {
    const error = (payload as { error?: unknown }).error;
    return typeof error === "string" ? error : undefined;
  }
  return undefined;
}

function usePasteHtmlPlugin(host: FrameHostContext): PasteHtmlPluginState {
  const overlay = useAnnotatorOverlayOptional();
  const [localDialog, setLocalDialog] = useState<{ open: boolean; error?: string }>({
    open: false,
  });
  const [dismissedFrameError, setDismissedFrameError] = useState<string>("");

  const explicitlyOpen = overlay
    ? overlay.dialog.type === "plugin" && overlay.dialog.pluginId === PASTE_HTML_PLUGIN_ID
    : localDialog.open;

  const autoOpenOnFrameLoadError =
    host.errorKind === "frameLoad"
    && Boolean(host.error)
    && dismissedFrameError !== host.error
    && (!overlay || overlay.dialog.type === "none");

  const isOpen = explicitlyOpen || autoOpenOnFrameLoadError;

  const dialogError = explicitlyOpen
    ? overlay
      ? overlay.dialog.type === "plugin" && overlay.dialog.pluginId === PASTE_HTML_PLUGIN_ID
        ? errorFromPayload(overlay.dialog.payload)
        : undefined
      : localDialog.error
    : host.error || undefined;

  const open = useCallback(
    (error?: string) => {
      const resolvedError = error ?? (host.error || undefined);
      setDismissedFrameError("");
      if (overlay) {
        overlay.openPluginDialog(
          PASTE_HTML_PLUGIN_ID,
          resolvedError === undefined ? undefined : { error: resolvedError },
        );
      } else {
        setLocalDialog({ open: true, error: resolvedError });
      }
    },
    [host.error, overlay],
  );

  const close = useCallback(() => {
    if (host.errorKind === "frameLoad" && host.error) {
      setDismissedFrameError(host.error);
    }
    if (overlay) overlay.closeDialog();
    else setLocalDialog({ open: false });
  }, [host.error, host.errorKind, overlay]);

  return useMemo(
    () => ({
      isOpen,
      dialogError,
      frameError: host.error,
      open,
      close,
    }),
    [close, dialogError, host.error, isOpen, open],
  );
}

export function PasteHtmlButton() {
  const state = useFramePlugin(pasteHtmlPlugin);
  if (!state) return null;

  return (
    <IconButton
      label="Paste page HTML"
      title="Paste HTML when page content is blocked"
      size="small"
      onClick={() => state.open()}
    >
      <PasteHtml size={13} />
    </IconButton>
  );
}

export function PasteHtmlErrorToast() {
  const state = useFramePlugin(pasteHtmlPlugin);
  if (!state || !state.frameError || state.isOpen) return null;

  return (
    <div role="alert" style={annotationStyles.errorToast}>
      <span style={annotationStyles.errorCopy}>
        <strong style={annotationStyles.errorTitle}>Page unavailable</strong>
        <span style={annotationStyles.errorDescription}>
          Load a saved copy of the page source to continue.
        </span>
      </span>
      <Button variant="secondary" size="small" onClick={() => state.open()}>
        Paste HTML
      </Button>
    </div>
  );
}

export function PasteHtmlOverlayDialog() {
  const state = useFramePlugin(pasteHtmlPlugin);
  const host = useFrameHost();
  if (!state?.isOpen || !host) return null;

  return (
    <OverlayFocusScope>
      <PasteHtmlDialog
        error={state.dialogError ?? state.frameError}
        siteId={host.frameStorage.siteId}
        path={host.frameStorage.path}
        search={host.frameStorage.search}
        onSuccess={() => {
          state.close();
          void host.reloadFrame();
        }}
        onClose={state.close}
      />
    </OverlayFocusScope>
  );
}

export const pasteHtmlPlugin = defineFramePlugin<PasteHtmlPluginState>({
  id: PASTE_HTML_PLUGIN_ID,
  usePlugin: usePasteHtmlPlugin,
  ToolbarAction: PasteHtmlButton,
  Feedback: PasteHtmlErrorToast,
  Dialog: PasteHtmlOverlayDialog,
});

export function usePasteHtml(): PasteHtmlPluginState | undefined {
  return useFramePlugin(pasteHtmlPlugin);
}
