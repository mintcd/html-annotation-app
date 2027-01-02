"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useFramePlugin } from "../FramePluginProvider.tsx";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import { startHrefClickInterceptor } from "./dom.ts";

export const HREF_CLICK_PLUGIN_ID = "href-click";

export type HrefClickPluginState = {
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

function useHrefClickPlugin(host: FrameHostContext): HrefClickPluginState {
  const {
    dialog,
    document: frameDocument,
    pageUrl,
    openInAnnotator: hostOpenInAnnotator,
    openOriginal: hostOpenOriginal,
  } = host;
  const openDialog = dialog?.open;
  const closeDialog = dialog?.close;
  const [localHref, setLocalHref] = useState<string | null>(null);

  const pendingHref = dialog
    ? dialog.activePluginId === HREF_CLICK_PLUGIN_ID
      ? hrefFromPayload(dialog.payload)
      : null
    : localHref;

  const promptHref = (href: string) => {
    if (openDialog) openDialog(HREF_CLICK_PLUGIN_ID, { href });
    else setLocalHref(href);
  };

  const onPromptHref = useEffectEvent((href: string) => {
    promptHref(href);
  });

  const close = () => {
    if (closeDialog) closeDialog();
    else setLocalHref(null);
  };

  const openInAnnotator = async (href: string) => {
    await hostOpenInAnnotator(href);
    close();
  };

  const openOriginal = (href: string) => {
    hostOpenOriginal(href);
    close();
  };

  useEffect(() => {
    if (!frameDocument) return;
    return startHrefClickInterceptor(frameDocument, (href) => onPromptHref(href), { sourcePageUrl: pageUrl });
  }, [frameDocument, pageUrl]);

  return { pendingHref, promptHref, close, openInAnnotator, openOriginal };
}

export const hrefClickPlugin = defineFramePlugin<HrefClickPluginState>({
  id: HREF_CLICK_PLUGIN_ID,
  usePlugin: useHrefClickPlugin,
});

export function useHrefClick(): HrefClickPluginState | undefined {
  return useFramePlugin(hrefClickPlugin);
}

export { startHrefClickInterceptor, type HrefClickInterceptorOptions } from "./dom.ts";
export {
  FRAME_SOURCE_BASE_META_NAME,
  resolveHref,
  type HrefResolutionOptions,
} from "./resolve.ts";
