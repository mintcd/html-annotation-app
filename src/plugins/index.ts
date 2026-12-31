export {
  defineFramePlugin,
  type FrameDialogController,
  type FrameErrorKind,
  type FrameHostContext,
  type FrameHtmlTransform,
  type FramePlugin,
  type FrameStorageIdentity,
} from "./types.ts";

export {
  FramePluginProvider,
  useFrameHost,
  useFramePlugin,
  useHasFramePlugin,
  type FramePluginProviderProps,
} from "./FramePluginProvider.tsx";

export {
  darkModePlugin,
  useDarkMode,
  type DarkModePluginState,
} from "./dark-mode/index.ts";

export {
  readingModePlugin,
  useReadingMode,
  type ReadingModePluginState,
} from "./reading-mode/index.ts";

export {
  HREF_CLICK_PLUGIN_ID,
  hrefClickPlugin,
  useHrefClick,
  type HrefClickPluginState,
} from "./href-click/index.ts";

export {
  PASTE_HTML_PLUGIN_ID,
  pasteHtmlPlugin,
  usePasteHtml,
  type PasteHtmlPluginState,
} from "./paste-html/index.ts";

export {
  tableOfContentsPlugin,
  useTableOfContents,
  type TableOfContentsPluginState,
  type TocHeading,
} from "./table-of-contents/index.ts";

export {
  offlineModePlugin,
  useOfflineMode,
  type OfflineModePluginState,
} from "./offline-mode/index.ts";

export {
  readAloudPlugin,
  useReadAloud,
  formatTtsVoiceLabel,
  formatTtsVoiceName,
  MAX_TTS_PAUSE_MS,
  MIN_TTS_PAUSE_MS,
  TTS_SPEED_OPTIONS,
  type ReadAloudPluginState,
  type ReadAloudSentenceItem,
  type ReadAloudStatus,
  type TtsServerConfig,
  type TtsVoice,
  type UpdateTtsServerResult,
} from "./read-aloud/index.ts";

export {
  findInPagePlugin,
  useFindInPage,
  type FindInPagePluginState,
} from "./find-in-page/index.ts";

export { cookieCleanupPlugin } from "./cookie-cleanup/index.ts";

import { cookieCleanupPlugin } from "./cookie-cleanup/index.ts";
import { darkModePlugin } from "./dark-mode/index.ts";
import { findInPagePlugin } from "./find-in-page/index.ts";
import { hrefClickPlugin } from "./href-click/index.ts";
import { offlineModePlugin } from "./offline-mode/index.ts";
import { pasteHtmlPlugin } from "./paste-html/index.ts";
import { readAloudPlugin } from "./read-aloud/index.ts";
import { readingModePlugin } from "./reading-mode/index.ts";
import { tableOfContentsPlugin } from "./table-of-contents/index.ts";
import type { FramePlugin } from "./types.ts";

export const DEFAULT_FRAME_PLUGINS: readonly FramePlugin<unknown>[] = [
  darkModePlugin,
  readingModePlugin,
  tableOfContentsPlugin,
  findInPagePlugin,
  offlineModePlugin,
  readAloudPlugin,
  hrefClickPlugin,
  pasteHtmlPlugin,
  cookieCleanupPlugin,
];
