"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import ActionDialog from "@/components/ActionDialog";
import { useAnnotatorOverlayOptional } from "@/components/AnnotatorOverlay.context";
import { OverlayFocusScope } from "@/components/overlay";
import annotationStyles from "@/components/styles/Annotator.styles";
import { navigateToFrameFragment } from "../../browser/fragments.ts";
import { useFrameHost, useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import { startExternalLinkInterceptor } from "./dom.ts";

export const EXTERNAL_LINKS_PLUGIN_ID = "external-links";

export type ExternalLinksPluginState = {
  readonly pendingHref: string | null;
  readonly promptHref: (href: string) => void;
  readonly close: () => void;
  readonly openInAnnotator: (href: string) => Promise<void>;
  readonly openOriginal: (href: string) => void;
};

function hrefFromPayload(payload: unknown): string | null {
  if (payload && typeof payload === "object" && "href" in payload) {
    const href = (payload as { href?: unknown }).href;
    return typeof href === "string" && href ? href : null;
  }
  return null;
}

function useExternalLinksPlugin(host: FrameHostContext): ExternalLinksPluginState {
  const overlay = useAnnotatorOverlayOptional();
  const [localHref, setLocalHref] = useState<string | null>(null);

  const pendingHref = overlay
    ? overlay.dialog.type === "plugin" && overlay.dialog.pluginId === EXTERNAL_LINKS_PLUGIN_ID
      ? hrefFromPayload(overlay.dialog.payload)
      : null
    : localHref;

  const promptHref = useCallback(
    (href: string) => {
      if (overlay) overlay.openPluginDialog(EXTERNAL_LINKS_PLUGIN_ID, { href });
      else setLocalHref(href);
    },
    [overlay],
  );

  const close = useCallback(() => {
    if (overlay) overlay.closeDialog();
    else setLocalHref(null);
  }, [overlay]);

  const openInAnnotator = useCallback(
    async (href: string) => {
      await host.openInAnnotator(href);
      close();
    },
    [close, host],
  );

  const openOriginal = useCallback(
    (href: string) => {
      host.openOriginal(href);
      close();
    },
    [close, host],
  );

  useEffect(() => {
    const doc = host.document;
    if (!doc) return;
    return startExternalLinkInterceptor(
      doc,
      (href) => {
        if (!navigateToFrameFragment(doc, href, host.pageUrl, window)) {
          promptHref(href);
        }
      },
      { sourcePageUrl: host.pageUrl },
    );
  }, [host.document, host.pageUrl, promptHref]);

  return useMemo(
    () => ({ pendingHref, promptHref, close, openInAnnotator, openOriginal }),
    [close, openInAnnotator, openOriginal, pendingHref, promptHref],
  );
}

export function ExternalLinkDialog() {
  const state = useFramePlugin(externalLinksPlugin);
  const host = useFrameHost();
  if (!state?.pendingHref || !host) return null;

  const href = state.pendingHref;
  return (
    <OverlayFocusScope>
      <ActionDialog
        message={(
          <>
            <div style={annotationStyles.promptTitle}>Where should this link open?</div>
            <div style={annotationStyles.promptDescription}>
              Keep working inside the annotation workspace, or open the original page in a new tab.
            </div>
            <em style={annotationStyles.externalUrl}>{href}</em>
          </>
        )}
        actions={[
          { label: "Open in Annotator", action: () => void state.openInAnnotator(href), variant: "primary" },
          { label: "Open original", action: () => state.openOriginal(href), variant: "secondary" },
          { label: "Cancel", action: state.close, variant: "neutral" },
        ]}
        onClose={state.close}
      />
    </OverlayFocusScope>
  );
}

export const externalLinksPlugin = defineFramePlugin<ExternalLinksPluginState>({
  id: EXTERNAL_LINKS_PLUGIN_ID,
  usePlugin: useExternalLinksPlugin,
  Dialog: ExternalLinkDialog,
});

export function useExternalLinks(): ExternalLinksPluginState | undefined {
  return useFramePlugin(externalLinksPlugin);
}

export { startExternalLinkInterceptor, type ExternalLinkInterceptorOptions } from "./dom.ts";
export {
  FRAME_SOURCE_BASE_META_NAME,
  resolveExternalLinkHref,
  type ExternalLinkResolutionOptions,
} from "./resolve.ts";
