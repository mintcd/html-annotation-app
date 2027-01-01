"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import ColorPicker from "./ColorPicker";
import { Comment, Highlighter } from "./icons";
import { IconButton } from "./design-system/icon-button";
import useMenuOnRangeStyles from "./styles/MenuOnRange.styles";
import {
  useAnnotationActions,
  useFrameSession,
  useHighlightPalette,
} from "./providers";
import { useDebouncedCallback, useMobile } from "@/src/hooks";
import {
  useOverlayActionsOptional,
  useOverlayContextualOptional,
} from "./overlay";
import {
  cleanHtml,
  convertRangeToHtml,
  createTextAnchor,
  getCachedTextIndex,
  highlightRange,
} from "@/src/browser";

type CreateHighlightOptions = {
  readonly colorId?: string;
  readonly openComment?: boolean;
};

export default function SelectionToolbar() {
  const {
    highlightColors,
    currentHighlightColor,
    currentHighlightColorId,
    setCurrentHighlightColor,
  } = useHighlightPalette();
  const { session } = useFrameSession();
  const menuRef = useRef<HTMLDivElement>(null);
  const colorButtonRef = useRef<HTMLButtonElement>(null);
  const [colorPickerForRange, setColorPickerForRange] = useState<Range | null>(null);
  const [colorPickerAnchor, setColorPickerAnchor] = useState<DOMRect | null>(null);
  const [toolbarFocusIndex, setToolbarFocusIndex] = useState(0);
  const colorPickerOpenRef = useRef(false);

  const { range, createHighlight, dismissSelection } = useAnnotationSelection(
    menuRef,
    colorPickerOpenRef,
  );
  const styles = useMenuOnRangeStyles(menuRef, range, session.frame, session.root);
  const isColorPickerOpen = Boolean(range && colorPickerForRange === range);

  useEffect(() => {
    colorPickerOpenRef.current = isColorPickerOpen;
  }, [isColorPickerOpen]);

  const closeColorPicker = useCallback(() => {
    setColorPickerForRange(null);
    colorButtonRef.current?.focus();
  }, []);

  const handleOpenColorPicker = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!range || highlightColors.length === 0) return;
    setColorPickerAnchor(event.currentTarget.getBoundingClientRect());
    setColorPickerForRange((previous) => (previous === range ? null : range));
  };

  const handleColorSelect = (colorId: string) => {
    setCurrentHighlightColor(colorId);
    setColorPickerForRange(null);
    createHighlight({ colorId });
  };

  const handleToolbarKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === "Escape") {
      event.preventDefault();
      if (isColorPickerOpen) {
        closeColorPicker();
      } else {
        dismissSelection();
      }
      return;
    }

    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % buttons.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = currentIndex < 0
        ? buttons.length - 1
        : (currentIndex - 1 + buttons.length) % buttons.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = buttons.length - 1;
    }

    if (nextIndex !== null && buttons[nextIndex]) {
      event.preventDefault();
      setToolbarFocusIndex(nextIndex);
      buttons[nextIndex].focus();
    }
  };

  if (!range || !styles.visible) return null;

  return (
    <>
      <div
        ref={menuRef}
        role="toolbar"
        aria-label="Selection actions"
        onKeyDown={handleToolbarKeyDown}
        style={styles.menuContainer}
      >
        <IconButton
          label="Highlight selected text"
          size={styles.controlSize}
          tone="neutral"
          tabIndex={toolbarFocusIndex === 0 ? 0 : -1}
          onFocus={() => setToolbarFocusIndex(0)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setColorPickerForRange(null);
            createHighlight();
          }}
          title="Highlight selected text"
        >
          <span style={styles.highlightIcon(currentHighlightColor)}>
            <Highlighter size={18} aria-hidden="true" />
          </span>
        </IconButton>

        <IconButton
          ref={colorButtonRef}
          label="Choose highlight color"
          size={styles.controlSize}
          tone="neutral"
          disabled={highlightColors.length === 0}
          aria-expanded={isColorPickerOpen}
          tabIndex={toolbarFocusIndex === 1 ? 0 : -1}
          onFocus={() => setToolbarFocusIndex(1)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleOpenColorPicker}
          title="Choose highlight color"
        >
          <span style={styles.colorSwatch(currentHighlightColor)} aria-hidden="true" />
        </IconButton>

        <span style={styles.separator} aria-hidden="true" />

        <IconButton
          label="Highlight and add comment"
          size={styles.controlSize}
          tone="neutral"
          tabIndex={toolbarFocusIndex === 2 ? 0 : -1}
          onFocus={() => setToolbarFocusIndex(2)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setColorPickerForRange(null);
            createHighlight({ openComment: true });
          }}
          title="Highlight and add comment"
        >
          <span style={styles.iconWrap}>
            <Comment size={18} aria-hidden="true" />
          </span>
        </IconButton>
      </div>

      {isColorPickerOpen && (
        <ColorPicker
          colors={highlightColors}
          currentColor={currentHighlightColorId}
          onColorSelect={handleColorSelect}
          onClose={closeColorPicker}
          anchorRect={colorPickerAnchor}
        />
      )}
    </>
  );
}

function rangeInsideRoot(range: Range, root: HTMLElement): boolean {
  return root.contains(range.startContainer) && root.contains(range.endContainer);
}

export function useAnnotationSelection(
  menuRef: React.RefObject<HTMLElement | null>,
  suspendSelectionClearRef?: React.RefObject<boolean>,
) {
  const [range, setRange] = useState<Range | null>(null);
  const { isMobile } = useMobile();
  const { session } = useFrameSession();
  const { addAnnotation } = useAnnotationActions();
  const { currentHighlightColorId, resolveColorHex } = useHighlightPalette();
  const contextual = useOverlayContextualOptional();
  const overlayActions = useOverlayActionsOptional();
  const contextualRef = useRef(contextual);

  useEffect(() => {
    contextualRef.current = contextual;
  }, [contextual]);

  const updateRange = useCallback((nextRange: Range | null) => {
    setRange(nextRange);
    if (nextRange) overlayActions?.showSelection();
    else if (contextualRef.current?.type === "selection") overlayActions?.clearContextual();
  }, [overlayActions]);

  const visibleRange = contextual
    ? contextual.type === "selection" ? range : null
    : range;

  const finalizeFromSelection = useCallback(() => {
    if (suspendSelectionClearRef?.current) return;
    const iframeDoc = session.document;
    if (
      contextualRef.current?.type === "resize"
      || iframeDoc?.documentElement.dataset.annotationResizeId
    ) return;

    const iframeWin = session.frame?.contentWindow;
    const sel = iframeWin?.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      updateRange(null);
      return;
    }

    const r = sel.getRangeAt(0).cloneRange();
    const contentRoot = session.root;
    if (!iframeDoc || !contentRoot) {
      updateRange(null);
      return;
    }

    if (!rangeInsideRoot(r, contentRoot)) {
      updateRange(null);
      return;
    }

    updateRange(r);
  }, [session.document, session.frame, session.root, suspendSelectionClearRef, updateRange]);

  // Debounced fallback used for selection handle drags on mobile
  const debouncedFinalize = useDebouncedCallback(
    finalizeFromSelection as (...args: unknown[]) => void,
    100,
  );

  // While selection is changing, hide the menu immediately
  const handleSelectionChanging = useCallback(() => {
    if (suspendSelectionClearRef?.current) return;
    const iframeDoc = session.document;
    if (
      contextualRef.current?.type === "resize"
      || iframeDoc?.documentElement.dataset.annotationResizeId
    ) return;
    updateRange(null);
  }, [session.document, suspendSelectionClearRef, updateRange]);

  const handlePointerUp = useCallback(() => {
    window.requestAnimationFrame(finalizeFromSelection);
  }, [finalizeFromSelection]);

  const handlePointerDown = useCallback((e: PointerEvent) => {
    if (suspendSelectionClearRef?.current) return;
    const target = e.target as Element;
    if (menuRef.current && menuRef.current.contains(target)) {
      return;
    }
    updateRange(null);
  }, [menuRef, suspendSelectionClearRef, updateRange]);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === "Escape") {
      updateRange(null);
    }
  }, [updateRange]);

  useEffect(() => {
    if (!session.ready) return;
    const iDoc = session.document;
    if (!iDoc) return;

    iDoc.addEventListener("pointerdown", handlePointerDown as EventListener, { capture: true });
    iDoc.addEventListener("pointerup", handlePointerUp as EventListener, { capture: true });
    iDoc.addEventListener("keydown", handleKeyDown as EventListener);
    if (isMobile) {
      iDoc.addEventListener("selectionchange", debouncedFinalize);
      iDoc.addEventListener("selectionchange", handleSelectionChanging);
    }

    return () => {
      iDoc.removeEventListener("pointerdown", handlePointerDown as EventListener, { capture: true });
      iDoc.removeEventListener("pointerup", handlePointerUp as EventListener, { capture: true });
      iDoc.removeEventListener("keydown", handleKeyDown as EventListener);
      if (isMobile) {
        iDoc.removeEventListener("selectionchange", debouncedFinalize);
        iDoc.removeEventListener("selectionchange", handleSelectionChanging);
      }
    };
  }, [
    session.document,
    session.ready,
    isMobile,
    handlePointerUp,
    handlePointerDown,
    handleKeyDown,
    debouncedFinalize,
    handleSelectionChanging,
  ]);

  const dismissSelection = useCallback(() => {
    const iframeWin = session.frame?.contentWindow;
    iframeWin?.getSelection()?.removeAllRanges();
    updateRange(null);
  }, [session.frame, updateRange]);

  function createHighlight(options: CreateHighlightOptions = {}) {
    if (!range) return;
    const contentRoot = session.root;
    if (!contentRoot || !rangeInsideRoot(range, contentRoot)) {
      updateRange(null);
      return;
    }

    const iframeDoc = session.document;
    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as Element)
        : range.startContainer.parentElement;
    const endEl =
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as Element)
        : range.endContainer.parentElement;
    if (!iframeDoc || !startEl || !endEl || !iframeDoc.contains(startEl) || !iframeDoc.contains(endEl)) {
      return;
    }

    const { html } = cleanHtml(convertRangeToHtml(range));
    // Capture a durable anchor from the warm cached TextIndex before
    // highlightRange splits and wraps text nodes.
    const position = createTextAnchor(contentRoot, range, getCachedTextIndex(contentRoot));
    if (!position) {
      updateRange(null);
      return;
    }

    // Range#toString() can include MathJax's visual, assistive, and TeX source
    // text. Use the anchor's canonical, single-representation quote.
    const text = position.exact;
    const id = crypto.randomUUID();
    const colorId = options.colorId ?? currentHighlightColorId;
    const optimisticHex = resolveColorHex(colorId);

    // Clear the live selection and paint the highlight synchronously before
    // awaiting IndexedDB persistence (ADR009) so there is zero blank flash.
    const iframeWin = session.frame?.contentWindow;
    const sel = (iframeWin ?? window).getSelection();
    if (sel) sel.removeAllRanges();

    highlightRange(range, optimisticHex, id);
    if (options.openComment && overlayActions) {
      setRange(null);
      overlayActions.openCommentEditor(id);
    } else {
      updateRange(null);
    }

    void addAnnotation({
      id,
      text,
      html,
      color: colorId,
      position,
    }).then(
      (annotation) => {
        const persistedHex = resolveColorHex(annotation.color);
        if (persistedHex !== optimisticHex) {
          session.updateHighlightColor(id, persistedHex);
        }
      },
      () => {
        session.removeHighlight(id);
        if (options.openComment && overlayActions) {
          overlayActions.clearContextual();
        }
      },
    );
  }

  return { range: visibleRange, createHighlight, dismissSelection };
}
