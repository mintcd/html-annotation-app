import type * as cheerio from "cheerio";

export type FrameHtmlTransform = ($: cheerio.CheerioAPI) => void;

export type FrameStorageIdentity = {
  readonly siteId: string;
  readonly path: string;
  readonly search: string;
};

export type FrameErrorKind = "document" | "frameLoad" | null;

export type FrameDialogController = {
  readonly activePluginId: string | null;
  readonly payload?: unknown;
  readonly open: (pluginId: string, payload?: unknown) => void;
  readonly close: () => void;
};

export type FrameHostContext = {
  readonly frame: HTMLIFrameElement | null;
  readonly document: Document | null;
  readonly root: HTMLElement | null;
  readonly ready: boolean;
  readonly error: string;
  readonly errorKind: FrameErrorKind;
  readonly pageUrl: string;
  readonly frameUrl?: string;
  readonly routeUrl?: string;
  readonly frameStorage: FrameStorageIdentity;
  readonly dialog?: FrameDialogController;
  readonly reloadFrame: () => Promise<void>;
  readonly openInAnnotator: (href: string) => Promise<void>;
  readonly openOriginal: (href: string) => void;
};

export type FramePlugin<TState = void> = {
  readonly id: string;
  /** Optional React hook managing plugin state and live iframe side effects. */
  readonly usePlugin?: (host: FrameHostContext) => TState;
};

export function defineFramePlugin<TState = void>(
  plugin: FramePlugin<TState>,
): FramePlugin<TState> {
  return plugin;
}
