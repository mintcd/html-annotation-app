import type * as cheerio from "cheerio";
import type { ComponentType } from "react";

export type FrameHtmlTransform = ($: cheerio.CheerioAPI) => void;

export type FrameStorageIdentity = {
  readonly siteId: string;
  readonly path: string;
  readonly search: string;
};

export type FrameErrorKind = "document" | "frameLoad" | null;

export type FrameHostContext = {
  readonly frame: HTMLIFrameElement | null;
  readonly document: Document | null;
  readonly root: HTMLElement | null;
  readonly ready: boolean;
  readonly error: string;
  readonly errorKind: FrameErrorKind;
  readonly pageUrl: string;
  readonly frameStorage: FrameStorageIdentity;
  readonly reloadFrame: () => Promise<void>;
  readonly openInAnnotator: (href: string) => Promise<void>;
  readonly openOriginal: (href: string) => void;
};

export type FramePlugin<TState = void> = {
  readonly id: string;
  /** Optional React hook managing plugin state and live iframe side effects. */
  readonly usePlugin?: (host: FrameHostContext) => TState;
  /** Optional UI rendered inside the FeedbackLayer (e.g., error recovery toast). */
  readonly Feedback?: ComponentType;
  /** Optional UI rendered inside the DialogLayer (e.g., modal dialogs). */
  readonly Dialog?: ComponentType;
  /** Optional toolbar action rendered when using <FramePluginToolbarActions />. */
  readonly ToolbarAction?: ComponentType;
};

export function defineFramePlugin<TState = void>(
  plugin: FramePlugin<TState>,
): FramePlugin<TState> {
  return plugin;
}
