"use client";

import { useMemo, type ReactNode } from "react";
import { useAnnotationSession } from "../src/browser/useAnnotationSession";
import { annotatorRouteUrlForPage } from "../src/core/frame/cacheScope";
import {
  DEFAULT_FRAME_PLUGINS,
  FramePluginProvider,
  type FrameDialogController,
  type FrameHostContext,
  type FramePlugin,
} from "../src/plugins";
import {
  AnnotationDataProvider,
  HighlightColorProvider,
} from "./providers";
import {
  AnnotatorOverlayProvider,
  ContextualLayer,
  DialogLayer,
  FeedbackLayer,
  OverlayRoot,
  WorkspaceLayer,
  useOverlayActions,
  useOverlayDialog,
} from "./overlay";
import AnnotatorToolbar from "./AnnotatorToolbar";
import { FindInPageBar } from "./FindInPageBar";
import { ReadAloudBar } from "./ReadAloudBar";
import { TableOfContentsBar } from "./TableOfContentsBar";
import SelectionToolbar from "./SelectionToolbar";
import FocusedAnnotationToolbar from "./FocusedAnnotationToolbar";
import { HrefClickDialog } from "./HrefClickDialog";
import Loader from "./Loader";
import { PasteHtmlDialog } from "./PasteHtmlDialog";
import { PasteHtmlErrorToast } from "./PasteHtmlErrorToast";

export type AnnotatorProps = {
  pageId: string;
  pageUrl: string;
  iframeUrl: string;
  frameSiteId: string;
  frameStoragePath: string;
  frameStorageSearch: string;
  initialAnnotations?: Annotation[];
  initialTitle?: string;
  plugins?: readonly FramePlugin<unknown>[];
};

type BaseFrameHost = Omit<FrameHostContext, "dialog">;

/**
 * Isolates `useOverlayDialog()` subscription so dialog open/close transitions
 * never re-render `AnnotatorWorkspace`, the `<iframe>`, or the annotation data
 * subtree passed in as `children`.
 */
function AnnotatorPluginBridge({
  baseHost,
  plugins,
  children,
}: {
  readonly baseHost: BaseFrameHost;
  readonly plugins: readonly FramePlugin<unknown>[];
  readonly children: ReactNode;
}) {
  const overlayDialog = useOverlayDialog();
  const overlayActions = useOverlayActions();

  const dialog = useMemo<FrameDialogController>(
    () => ({
      activePluginId: overlayDialog.type === "plugin" ? overlayDialog.pluginId : null,
      payload: overlayDialog.type === "plugin" ? overlayDialog.payload : undefined,
      open: overlayActions.openPluginDialog,
      close: overlayActions.closeDialog,
    }),
    [overlayActions.closeDialog, overlayActions.openPluginDialog, overlayDialog],
  );

  const frameHost = useMemo<FrameHostContext>(
    () => ({ ...baseHost, dialog }),
    [baseHost, dialog],
  );

  return (
    <FramePluginProvider host={frameHost} plugins={plugins}>
      {children}
    </FramePluginProvider>
  );
}

export default function Annotator(props: AnnotatorProps) {
  return (
    <AnnotatorOverlayProvider>
      <AnnotatorWorkspace {...props} />
    </AnnotatorOverlayProvider>
  );
}

function AnnotatorWorkspace(props: AnnotatorProps) {
  const {
    pageId,
    pageUrl,
    iframeUrl,
    frameSiteId,
    frameStoragePath,
    frameStorageSearch,
    initialAnnotations,
    initialTitle,
    plugins = DEFAULT_FRAME_PLUGINS,
  } = props;

  const session = useAnnotationSession({
    pageId,
    pageUrl,
    iframeUrl,
    initialTitle,
  });
  const {
    frame,
    document: frameDocument,
    root,
    attachFrame,
    ready,
    error,
    errorKind,
    title,
    frameSourceUrl,
    reportFrameError,
    reloadFrame,
    openInAnnotator,
    openOriginal,
  } = session;

  const baseHost = useMemo<BaseFrameHost>(
    () => ({
      frame,
      document: frameDocument,
      root,
      ready,
      error,
      errorKind,
      pageUrl,
      frameUrl: iframeUrl,
      routeUrl: annotatorRouteUrlForPage(frameSiteId, pageUrl),
      frameStorage: {
        siteId: frameSiteId,
        path: frameStoragePath,
        search: frameStorageSearch,
      },
      reloadFrame,
      openInAnnotator,
      openOriginal,
    }),
    [
      frame,
      frameDocument,
      root,
      ready,
      error,
      errorKind,
      pageUrl,
      iframeUrl,
      frameSiteId,
      frameStoragePath,
      frameStorageSearch,
      reloadFrame,
      openInAnnotator,
      openOriginal,
    ],
  );

  return (
    <>
      <iframe
        ref={attachFrame}
        id="annotated-frame"
        title={title || "Page being annotated"}
        src={frameSourceUrl}
        sandbox="allow-scripts allow-same-origin allow-forms"
        onError={() => {
          reportFrameError("The proxied page could not be loaded.", "frameLoad");
        }}
        style={{ width: "100%", height: "100dvh", border: "none", display: "block" }}
      />

      <AnnotatorPluginBridge baseHost={baseHost} plugins={plugins}>
        <HighlightColorProvider>
          <AnnotationDataProvider
            initialAnnotations={initialAnnotations}
            pageId={pageId}
            pageUrl={pageUrl}
            session={session}
          >
            <OverlayRoot>
              <WorkspaceLayer>
                <TableOfContentsBar />
                <FindInPageBar />
                <ReadAloudBar />
                <AnnotatorToolbar />
              </WorkspaceLayer>

              <ContextualLayer>
                <SelectionToolbar />
                <FocusedAnnotationToolbar />
              </ContextualLayer>

              <FeedbackLayer>
                {!ready && <Loader />}
                <PasteHtmlErrorToast />
              </FeedbackLayer>

              <DialogLayer>
                <HrefClickDialog />
                <PasteHtmlDialog />
              </DialogLayer>
            </OverlayRoot>
          </AnnotationDataProvider>
        </HighlightColorProvider>
      </AnnotatorPluginBridge>
    </>
  );
}
