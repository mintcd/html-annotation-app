"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AnnotationSession } from "../../src/browser/useAnnotationSession";
import { useDatabase, useLiveQuery } from "../../lib/sync";
import {
  annotationFromRow,
  pageNoteFromRow,
  resolveHighlightColorHex,
  selectLatestPageNote,
} from "../../src/core/domain/records";
import {
  createAnnotation,
  deleteAnnotation as deleteAnnotationRecord,
  deletePageNote,
  syncTimestamp,
  updateAnnotation as updateAnnotationRecord,
  upsertPageNote,
} from "../../src/sync/syncWrites";
import { FrameSessionProvider } from "./FrameSessionProvider";
import { useHighlightPaletteOptional } from "./HighlightColorProvider";

export type AnnotationUpdate = {
  readonly id: string;
  readonly comment?: string;
  readonly color?: string;
  readonly text?: string;
  readonly html?: string | null;
  readonly position?: TextAnchor;
};

export type AnnotationRecords = {
  readonly annotations: Annotation[];
  readonly pageNote: PageNote | null;
};

export type AnnotationActions = {
  readonly addAnnotation: (payload: {
    id?: string;
    text: string;
    html: string;
    color: string;
    position: TextAnchor;
  }) => Promise<Annotation>;
  readonly deleteAnnotation: (id: string) => Promise<void>;
  readonly updateAnnotation: (params: AnnotationUpdate) => Promise<boolean>;
  readonly updatePageNote: (content: string) => Promise<boolean>;
};

export type AnnotationDataProviderProps = {
  readonly children: ReactNode;
  readonly initialAnnotations?: Annotation[];
  readonly pageId: string;
  readonly pageUrl: string;
  readonly session: AnnotationSession;
};

const EMPTY_ANNOTATIONS: Annotation[] = [];
const EMPTY_HIGHLIGHT_COLORS: HighlightColor[] = [];

const AnnotationRecordsContext = createContext<AnnotationRecords | null>(null);
const AnnotationActionsContext = createContext<AnnotationActions | null>(null);

export function AnnotationDataProvider({
  children,
  initialAnnotations,
  pageId,
  pageUrl,
  session,
}: AnnotationDataProviderProps) {
  const db = useDatabase();
  const palette = useHighlightPaletteOptional();
  const highlightColors = palette?.highlightColors ?? EMPTY_HIGHLIGHT_COLORS;
  const resolveColorHex = useCallback(
    (colorRef: string | null | undefined) =>
      resolveHighlightColorHex(colorRef, highlightColors),
    [highlightColors],
  );
  const resolveColorHexRef = useRef(resolveColorHex);
  useEffect(() => {
    resolveColorHexRef.current = resolveColorHex;
  }, [resolveColorHex]);

  const liveAnnotations = useLiveQuery((q) =>
    q.from("Annotation").select().where("page", "=", pageId),
  );
  const livePageNotes = useLiveQuery((q) =>
    q.from("PageNote").select().where("page", "=", pageId),
  );

  const annotations = useMemo(
    () =>
      liveAnnotations.status === "ready"
        ? liveAnnotations.rows.map(annotationFromRow)
        : (initialAnnotations ?? EMPTY_ANNOTATIONS),
    [initialAnnotations, liveAnnotations.rows, liveAnnotations.status],
  );

  const pageNote = useMemo(
    () =>
      selectLatestPageNote(
        livePageNotes.rows.map(pageNoteFromRow),
        pageId,
      ),
    [livePageNotes.rows, pageId],
  );

  const pageNoteRef = useRef<PageNote | null>(pageNote);
  useEffect(() => {
    pageNoteRef.current = pageNote;
  }, [pageNote]);

  const [matchedDocument, setMatchedDocument] = useState<Document | null>(null);
  const startedForDocumentRef = useRef<Document | null>(null);
  const matchingGeneration = useRef(0);

  const initialMatchingComplete = Boolean(
    session.ready && session.document && matchedDocument === session.document,
  );

  useEffect(() => {
    if (!session.ready || !session.document || !session.root) {
      matchingGeneration.current++;
      startedForDocumentRef.current = null;
      return;
    }

    if (
      liveAnnotations.status !== "ready"
      || !liveAnnotations.complete
      || startedForDocumentRef.current === session.document
    ) {
      return;
    }

    const targetDocument = session.document;
    startedForDocumentRef.current = targetDocument;
    const generation = ++matchingGeneration.current;

    void session
      .applyAnnotations(annotations, (color) => resolveColorHexRef.current(color))
      .finally(() => {
        if (matchingGeneration.current === generation) {
          setMatchedDocument(targetDocument);
        }
      });
  }, [annotations, liveAnnotations.complete, liveAnnotations.status, session]);

  useEffect(() => {
    if (!initialMatchingComplete) return;
    for (const annotation of annotations) {
      session.updateHighlightColor(annotation.id, resolveColorHex(annotation.color));
    }
  }, [annotations, initialMatchingComplete, resolveColorHex, session]);

  const contentSession = useMemo<AnnotationSession>(
    () => ({
      ...session,
      ready: session.ready && initialMatchingComplete,
      root: initialMatchingComplete ? session.root : null,
    }),
    [initialMatchingComplete, session],
  );

  const addAnnotation = useCallback(
    async (payload: {
      id?: string;
      text: string;
      html: string;
      color: string;
      position: TextAnchor;
    }): Promise<Annotation> => {
      const { id, text, html, color, position } = payload;
      const now = syncTimestamp();

      try {
        return await createAnnotation(db, {
          id,
          pageId,
          text,
          html: html || null,
          color,
          comment: null,
          createdAt: now,
          updatedAt: now,
          position,
        });
      } catch (error) {
        console.error("Failed to queue annotation:", error);
        throw error;
      }
    },
    [db, pageId],
  );

  const deleteAnnotation = useCallback(
    async (id: string) => {
      session.removeHighlight(id);

      try {
        await deleteAnnotationRecord(db, id);
      } catch (error) {
        console.error("Failed to queue delete annotation:", error);
      }
    },
    [db, session],
  );

  const updateAnnotation = useCallback(
    async (params: AnnotationUpdate) => {
      const { id, comment, color, text, html, position } = params;

      if (color !== undefined) {
        session.updateHighlightColor(id, resolveColorHexRef.current(color));
      }

      try {
        await updateAnnotationRecord(db, id, {
          text,
          html,
          position,
          color,
          comment: comment !== undefined ? comment.trim() || null : undefined,
          updatedAt: syncTimestamp(),
        });
        return true;
      } catch (error) {
        console.error("Failed to queue annotation update:", error);
        return false;
      }
    },
    [db, session],
  );

  const updatePageNote = useCallback(
    async (content: string) => {
      const currentNote = pageNoteRef.current;
      try {
        const hasContent = content.trim().length > 0;

        if (!hasContent) {
          if (currentNote) {
            await deletePageNote(db, currentNote.id);
          }
          return true;
        }

        await upsertPageNote(db, {
          id: currentNote?.id,
          pageId,
          content,
          format: currentNote?.format,
        });
        return true;
      } catch (error) {
        console.error("Failed to queue page note update:", error);
        return false;
      }
    },
    [db, pageId],
  );

  const records = useMemo<AnnotationRecords>(
    () => ({ annotations, pageNote }),
    [annotations, pageNote],
  );

  const actions = useMemo<AnnotationActions>(
    () => ({
      addAnnotation,
      deleteAnnotation,
      updateAnnotation,
      updatePageNote,
    }),
    [addAnnotation, deleteAnnotation, updateAnnotation, updatePageNote],
  );

  return (
    <FrameSessionProvider
      session={contentSession}
      pageUrl={pageUrl}
      title={contentSession.title}
    >
      <AnnotationActionsContext.Provider value={actions}>
        <AnnotationRecordsContext.Provider value={records}>
          {children}
        </AnnotationRecordsContext.Provider>
      </AnnotationActionsContext.Provider>
    </FrameSessionProvider>
  );
}

export function useAnnotationRecords(): AnnotationRecords {
  const ctx = useContext(AnnotationRecordsContext);
  if (!ctx) {
    throw new Error("useAnnotationRecords must be used within an AnnotationDataProvider");
  }
  return ctx;
}

export function useAnnotationRecordsOptional(): AnnotationRecords | null {
  return useContext(AnnotationRecordsContext);
}

export function useAnnotationActions(): AnnotationActions {
  const ctx = useContext(AnnotationActionsContext);
  if (!ctx) {
    throw new Error("useAnnotationActions must be used within an AnnotationDataProvider");
  }
  return ctx;
}

export function useAnnotationActionsOptional(): AnnotationActions | null {
  return useContext(AnnotationActionsContext);
}
