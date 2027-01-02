"use client";
import React, { useState, useEffect, useEffectEvent, useRef } from "react";
import ColorPicker from "./ColorPicker";
import {
  useAnnotationActions,
  useAnnotationRecords,
  useFrameSession,
  useHighlightPalette,
} from "./providers";
import {
  useOverlayActionsOptional,
  useOverlayContextualOptional,
} from "./overlay";
import { useCoarsePointer } from "../src/hooks";
import { Delete, Highlighter, Comment, Resize, Send } from "./icons";
import { IconButton } from "./design-system/icon-button";
import useMenuOnFocusStyles from "./styles/MenuOnFocus.styles";
import AnnotationResizeHandles from "./AnnotationResizeHandles";

export default function FocusedAnnotationToolbar() {
  const { activeAnnotationId, setFocusedId } = useActiveAnnotationId();

  if (!activeAnnotationId) return null;

  return (
    <FocusedHighlightMenu
      key={activeAnnotationId}
      activeAnnotationId={activeAnnotationId}
      setFocusedId={setFocusedId}
    />
  );
}

type FocusedHighlightMenuProps = {
  activeAnnotationId: string;
  setFocusedId: (id: string | null) => void;
};

function FocusedHighlightMenu({ activeAnnotationId, setFocusedId }: FocusedHighlightMenuProps) {
  const [fallbackSubmenu, setFallbackSubmenu] = useState<'none' | 'color' | 'comment'>('none');
  const [commentText, setCommentText] = useState("");
  const [textareaFocus, setTextareaFocus] = useState(false);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [colorPickerAnchor, setColorPickerAnchor] = useState<DOMRect | null>(null);
  const [commentAnchor, setCommentAnchor] = useState<DOMRect | null>(null);
  const [toolbarFocusIndex, setToolbarFocusIndex] = useState(0);
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const commentButtonRef = useRef<HTMLButtonElement>(null);
  const { session } = useFrameSession();
  const { annotations } = useAnnotationRecords();
  const { deleteAnnotation, updateAnnotation } = useAnnotationActions();
  const { highlightColors, setCurrentHighlightColor, resolveColorHex } = useHighlightPalette();
  const contextual = useOverlayContextualOptional();
  const overlayActions = useOverlayActionsOptional();
  const { isCoarsePointer } = useCoarsePointer();
  const showColorPicker = contextual
    ? contextual.type === 'color' && contextual.annotationId === activeAnnotationId
    : fallbackSubmenu === 'color';
  const showCommentInput = contextual
    ? contextual.type === 'comment' && contextual.annotationId === activeAnnotationId
    : fallbackSubmenu === 'comment';
  const isResizeMode = contextual?.type === 'resize'
    && contextual.annotationId === activeAnnotationId;
  const isTextareaFocused = showCommentInput && textareaFocus;

  useEffect(() => {
    if (showCommentInput && commentTextareaRef.current) {
      const textarea = commentTextareaRef.current;
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, [showCommentInput]);

  const measureAnchor = () => {
    if (!activeAnnotationId) {
      setAnchorRect(null);
      return;
    }

    setAnchorRect(session.getHighlightRect(activeAnnotationId));
  };

  const onMeasureAnchor = useEffectEvent(() => {
    measureAnchor();
  });

  useEffect(() => {
    const iframeWindow = session.frame?.contentWindow;
    const iframeDocument = session.document;
    const content = session.root;
    const visualViewport = window.visualViewport;
    const handleMeasure = () => onMeasureAnchor();
    const animationFrame = window.requestAnimationFrame(handleMeasure);
    iframeWindow?.addEventListener('scroll', handleMeasure, { passive: true });
    iframeDocument?.addEventListener('scroll', handleMeasure, { passive: true, capture: true });
    iframeWindow?.addEventListener('resize', handleMeasure);
    window.addEventListener('resize', handleMeasure);
    visualViewport?.addEventListener('resize', handleMeasure);
    visualViewport?.addEventListener('scroll', handleMeasure);
    const resizeObserver = content && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(handleMeasure)
      : null;
    if (content && resizeObserver) resizeObserver.observe(content);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      iframeWindow?.removeEventListener('scroll', handleMeasure);
      iframeDocument?.removeEventListener('scroll', handleMeasure, true);
      iframeWindow?.removeEventListener('resize', handleMeasure);
      window.removeEventListener('resize', handleMeasure);
      visualViewport?.removeEventListener('resize', handleMeasure);
      visualViewport?.removeEventListener('scroll', handleMeasure);
      resizeObserver?.disconnect();
    };
  }, [activeAnnotationId, session.document, session.frame, session.root]);

  const styles = useMenuOnFocusStyles(menuRef, anchorRect, isTextareaFocused, commentAnchor);
  const currentAnnotation = annotations.find((annotation) => annotation.id === activeAnnotationId);

  const handleColorSelect = (id: string, newColorId: string) => {
    void updateAnnotation({ id, color: newColorId });

    // Update current highlight color for future highlights
    setCurrentHighlightColor(newColorId);

    // Close color picker and menu
    setFallbackSubmenu('none');
    setFocusedId(null);
  };

  function handleChangeStyle(e: React.MouseEvent<HTMLButtonElement>) {
    if (!activeAnnotationId) return;
    if (highlightColors.length === 0) return;
    setColorPickerAnchor(e.currentTarget.getBoundingClientRect());
    if (overlayActions) overlayActions.openColorPicker(activeAnnotationId);
    else setFallbackSubmenu('color');
  }

  const closeColorPicker = () => {
    if (overlayActions) overlayActions.showHighlight(activeAnnotationId);
    else setFallbackSubmenu('none');
  };

  const closeCommentInput = () => {
    setTextareaFocus(false);
    if (overlayActions) overlayActions.showHighlight(activeAnnotationId);
    else setFallbackSubmenu('none');
  };

  const handleToolbarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      setFocusedId(null);
      return;
    }

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % buttons.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = currentIndex < 0 ? buttons.length - 1 : (currentIndex - 1 + buttons.length) % buttons.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = buttons.length - 1;
    }

    if (nextIndex !== null && buttons[nextIndex]) {
      event.preventDefault();
      setToolbarFocusIndex(nextIndex);
      buttons[nextIndex].focus();
    }
  };

  return (
    <>
      {anchorRect && (
        <>
          {!isResizeMode && (
            <div
              ref={menuRef}
              role="toolbar"
              aria-label="Highlight actions"
              onKeyDown={handleToolbarKeyDown}
              style={styles.menuContainer}
            >
              <IconButton
                ref={commentButtonRef}
                label={currentAnnotation?.comment ? "Edit comment" : "Add comment"}
                size={styles.controlSize}
                tone="neutral"
                aria-expanded={showCommentInput}
                aria-controls={showCommentInput ? "highlight-comment-editor" : undefined}
                tabIndex={toolbarFocusIndex === 0 ? 0 : -1}
                onFocus={() => setToolbarFocusIndex(0)}
                onClick={(event) => {
                  setCommentAnchor(event.currentTarget.getBoundingClientRect());
                  setCommentText(currentAnnotation?.comment || "");
                  if (overlayActions) overlayActions.openCommentEditor(activeAnnotationId);
                  else setFallbackSubmenu('comment');
                }}
                title={currentAnnotation?.comment ? "Edit comment" : "Add comment"}
              >
                <span style={styles.iconWrap}>
                  <Comment size={18} aria-hidden="true" />
                  {currentAnnotation?.comment && <span style={styles.commentIndicator} aria-hidden="true" />}
                </span>
              </IconButton>

              <IconButton
                label="Change highlight color"
                size={styles.controlSize}
                tone="neutral"
                disabled={highlightColors.length === 0}
                aria-expanded={showColorPicker}
                tabIndex={toolbarFocusIndex === 1 ? 0 : -1}
                onFocus={() => setToolbarFocusIndex(1)}
                onClick={handleChangeStyle}
                title="Change highlight color"
              >
                <span style={styles.highlightIcon(resolveColorHex(currentAnnotation?.color))}>
                  <Highlighter size={18} aria-hidden="true" />
                </span>
              </IconButton>

              {isCoarsePointer && (
                <IconButton
                  label="Resize highlight"
                  size={styles.controlSize}
                  tone="neutral"
                  tabIndex={toolbarFocusIndex === 2 ? 0 : -1}
                  onFocus={() => setToolbarFocusIndex(2)}
                  onClick={() => {
                    setTextareaFocus(false);
                    setFallbackSubmenu('none');
                    overlayActions?.enterResizeMode(activeAnnotationId);
                  }}
                  title="Resize highlight"
                >
                  <Resize size={18} aria-hidden="true" />
                </IconButton>
              )}

              <span style={styles.separator} aria-hidden="true" />

              <IconButton
                label="Delete highlight"
                size={styles.controlSize}
                tone="danger"
                tabIndex={toolbarFocusIndex === (isCoarsePointer ? 3 : 2) ? 0 : -1}
                onFocus={() => setToolbarFocusIndex(isCoarsePointer ? 3 : 2)}
                onClick={() => {
                  deleteAnnotation(activeAnnotationId);
                  setFocusedId(null);
                }}
                title="Delete highlight"
              >
                <Delete size={19} aria-hidden="true" />
              </IconButton>
            </div>
          )}

          {showColorPicker && (
            <ColorPicker
              colors={highlightColors}
              currentColor={currentAnnotation?.color}
              onColorSelect={(colorId) => handleColorSelect(activeAnnotationId, colorId)}
              onClose={closeColorPicker}
              anchorRect={colorPickerAnchor}
            />
          )}
          {showCommentInput && activeAnnotationId && anchorRect && (
            <div
              id="highlight-comment-editor"
              role="group"
              aria-labelledby="highlight-comment-label"
              style={styles.commentInputContainer as React.CSSProperties}
            >
              <div style={styles.commentHeader}>
                <label id="highlight-comment-label" htmlFor="highlight-comment-textarea" style={styles.commentLabel}>
                  Comment
                </label>
                <span style={styles.commentHint}>Saved to this highlight</span>
              </div>
              <textarea
                id="highlight-comment-textarea"
                ref={commentTextareaRef}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                onBlur={(e) => {
                  if (e.relatedTarget && (e.relatedTarget as HTMLElement).title === 'Save comment') {
                    return;
                  }
                  closeCommentInput();
                }}
                onFocus={() => setTextareaFocus(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    closeCommentInput();
                    commentButtonRef.current?.focus();
                  } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    void updateAnnotation({ id: activeAnnotationId, comment: commentText });
                    setTextareaFocus(false);
                    setFallbackSubmenu('none');
                    setFocusedId(null);
                  }
                }}
                placeholder="Add a note about this highlight…"
                style={styles.commentTextarea as React.CSSProperties}
                autoFocus
              />
              <IconButton
                label="Save comment"
                tone="primary"
                size="small"
                onClick={() => {
                  void updateAnnotation({ id: activeAnnotationId, comment: commentText });
                  setTextareaFocus(false);
                  setFallbackSubmenu('none');
                  setFocusedId(null);
                }}
                style={styles.saveCommentButton}
                title="Save comment"
              >
                <Send size={15} aria-hidden="true" />
              </IconButton>
              <span style={styles.saveHint}>Ctrl/⌘ + Enter to save</span>
            </div>
          )}
        </>
      )}
      {activeAnnotationId && <AnnotationResizeHandles annotationId={activeAnnotationId} onResize={measureAnchor} />}
    </>
  );
}


export function useActiveAnnotationId() {
  const [fallbackId, setFallbackId] = useState<string | null>(null);
  const { session } = useFrameSession();
  const contextual = useOverlayContextualOptional();
  const overlayActions = useOverlayActionsOptional();

  const overlayAnnotationId = contextual && 'annotationId' in contextual
    ? contextual.annotationId
    : null;
  const activeAnnotationId = overlayActions ? overlayAnnotationId : fallbackId;

  const contextualRef = useRef(contextual);
  const activeAnnotationIdRef = useRef(activeAnnotationId);

  useEffect(() => {
    contextualRef.current = contextual;
    activeAnnotationIdRef.current = activeAnnotationId;
  }, [activeAnnotationId, contextual]);

  const updateFocusedId = (id: string | null) => {
    if (overlayActions) {
      if (id) overlayActions.showHighlight(id);
      else overlayActions.clearContextual();
    } else {
      setFallbackId(id);
    }
  };

  const onUpdateFocusedId = useEffectEvent((id: string | null) => {
    updateFocusedId(id);
  });

  useEffect(() => {
    if (!session.ready) return;
    const iDoc = session.document;
    if (!iDoc) return;

    const handleInteraction = (e: Event) => {
      const target = e.target as Element;
      const currentContextual = contextualRef.current;
      const currentId = activeAnnotationIdRef.current;

      // Native selection handles are used to resize an existing annotation on
      // coarse-pointer devices. Their pointerup can land outside the original
      // highlight, so keep the focused menu open while that managed selection
      // is active.
      if (
        (
          (currentContextual?.type === 'resize'
            && currentContextual.annotationId === currentId)
          || (currentId !== null && iDoc.documentElement.dataset.annotationResizeId === currentId)
        )
      ) {
        const selection = iDoc.getSelection();
        if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
          return;
        }
      }

      const activeSelection = iDoc.getSelection();
      if (activeSelection && activeSelection.rangeCount > 0 && !activeSelection.isCollapsed) {
        return;
      }

      // Don't handle clicks on the menu itself
      if (target.closest('[role="toolbar"][aria-label="Highlight actions"]')) {
        return;
      }

      // Check if clicked element is a highlighted span
      if (target.matches?.('span.highlighted-text[data-highlight-id]')) {
        const span = target as HTMLSpanElement;
        const id = span.dataset.highlightId;
        if (id) {
          onUpdateFocusedId(currentId === id ? null : id);
          return;
        }
      }

      // Check if clicked inside a highlighted span (for nested elements)
      const highlightedSpan = target.closest?.('span.highlighted-text[data-highlight-id]');
      if (highlightedSpan) {
        const span = highlightedSpan as HTMLSpanElement;
        const id = span.dataset.highlightId;
        if (id) {
          onUpdateFocusedId(currentId === id ? null : id);
          return;
        }
      }

      // Click/touch outside any highlight - close menu
      onUpdateFocusedId(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onUpdateFocusedId(null);
      }
    };

    iDoc.addEventListener('pointerup', handleInteraction);
    iDoc.addEventListener('keydown', handleKeyDown as EventListener);

    return () => {
      iDoc.removeEventListener('pointerup', handleInteraction);
      iDoc.removeEventListener('keydown', handleKeyDown as EventListener);
    };
  }, [session.document, session.ready]);

  return { activeAnnotationId, setFocusedId: updateFocusedId };
}
