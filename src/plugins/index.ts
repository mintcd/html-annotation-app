export {
  defineFramePlugin,
  type FrameErrorKind,
  type FrameHostContext,
  type FrameHtmlTransform,
  type FramePlugin,
  type FrameStorageIdentity,
} from "./types.ts";

export {
  FramePluginDialogs,
  FramePluginFeedback,
  FramePluginProvider,
  FramePluginToolbarActions,
  useFrameHost,
  useFramePlugin,
  useHasFramePlugin,
  type FramePluginProviderProps,
} from "./FramePluginProvider.tsx";

export {
  DarkModeToggle,
  darkModePlugin,
  useDarkMode,
  type DarkModePluginState,
} from "./dark-mode/index.tsx";

export {
  ReadingModeToggle,
  readingModePlugin,
  useReadingMode,
  type ReadingModePluginState,
} from "./reading-mode/index.tsx";

export {
  ExternalLinkDialog,
  externalLinksPlugin,
  useExternalLinks,
  type ExternalLinksPluginState,
} from "./external-links/index.tsx";

export {
  PasteHtmlButton,
  PasteHtmlErrorToast,
  PasteHtmlOverlayDialog,
  pasteHtmlPlugin,
  usePasteHtml,
  type PasteHtmlPluginState,
} from "./paste-html/index.tsx";

export { cookieCleanupPlugin } from "./cookie-cleanup/index.ts";

import { cookieCleanupPlugin } from "./cookie-cleanup/index.ts";
import { darkModePlugin } from "./dark-mode/index.tsx";
import { externalLinksPlugin } from "./external-links/index.tsx";
import { pasteHtmlPlugin } from "./paste-html/index.tsx";
import { readingModePlugin } from "./reading-mode/index.tsx";
import type { FramePlugin } from "./types.ts";

export const DEFAULT_FRAME_PLUGINS: readonly FramePlugin<unknown>[] = [
  darkModePlugin,
  readingModePlugin,
  externalLinksPlugin,
  pasteHtmlPlugin,
  cookieCleanupPlugin,
];
