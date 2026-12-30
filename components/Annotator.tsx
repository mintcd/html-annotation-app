"use client";

import { useMemo } from "react";
import { useAnnotationSession } from "../src/browser/useAnnotationSession";
import {
  DEFAULT_FRAME_PLUGINS,
  FramePluginProvider,
  type FrameDialogController,
  type FrameHostContext,
  type FramePlugin,
} from "../src/plugins";
import { AnnotationContext } from "./Annotator.context";
import {
  AnnotatorOverlayProvider,
  useAnnotatorOverlay,
} from "./AnnotatorOverlay.context";
import {
  ContextualLayer,
  DialogLayer,
  FeedbackLayer,
  OverlayRoot,
  WorkspaceLayer,
} from "./overlay";
import AnnotationsPanel from "./AnnotationsPanel";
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
  const overlay = useAnnotatorOverlay();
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

  const dialog = useMemo<FrameDialogController>(
    () => ({
      activePluginId: overlay.dialog.type === "plugin" ? overlay.dialog.pluginId : null,
      payload: overlay.dialog.type === "plugin" ? overlay.dialog.payload : undefined,
      open: overlay.openPluginDialog,
      close: overlay.closeDialog,
    }),
    [overlay.closeDialog, overlay.dialog, overlay.openPluginDialog],
  );

  const frameHost = useMemo<FrameHostContext>(
    () => ({
      frame,
      document: frameDocument,
      root,
      ready,
      error,
      errorKind,
      pageUrl,
      frameStorage: {
        siteId: frameSiteId,
        path: frameStoragePath,
        search: frameStorageSearch,
      },
      dialog,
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
      frameSiteId,
      frameStoragePath,
      frameStorageSearch,
      dialog,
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

      <FramePluginProvider host={frameHost} plugins={plugins}>
        <AnnotationContext
          initialAnnotations={initialAnnotations}
          pageId={pageId}
          pageUrl={pageUrl}
          session={session}
        >
          <OverlayRoot>
            <WorkspaceLayer>
              <AnnotationsPanel
                open={overlay.panel.type === "annotations"}
                onOpenChange={(open) => {
                  if (open) overlay.openAnnotations();
                  else overlay.closePanel();
                }}
              />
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
        </AnnotationContext>
      </FramePluginProvider>
    </>
  );
}
