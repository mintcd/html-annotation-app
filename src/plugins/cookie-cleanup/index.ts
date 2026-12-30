"use client";

import { useEffect } from "react";
import { defineFramePlugin, type FrameHostContext } from "../types.ts";
import { startCookieBannerCleanup } from "./dom.ts";

function useCookieCleanupPlugin(host: FrameHostContext): void {
  useEffect(() => {
    if (!host.document || !host.root) return;
    return startCookieBannerCleanup(host.document, host.root);
  }, [host.document, host.root]);
}

export const cookieCleanupPlugin = defineFramePlugin({
  id: "cookie-cleanup",
  usePlugin: useCookieCleanupPlugin,
});

export { startCookieBannerCleanup } from "./dom.ts";
