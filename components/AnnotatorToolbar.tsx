"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useSyncStatus } from "../lib/sync";
import { useClickOutside, useHotkey, useMobile } from "../src/hooks";
import { useDarkMode } from "../src/plugins";
import AnnotationList from "./AnnotationList";
import { DarkModeToggle } from "./DarkModeToggle";
import Dropdown from "./Dropdown";
import { FindInPageToggle } from "./FindInPageToggle";
import { OfflineModeToggle } from "./OfflineModeToggle";
import PageNoteEditor from "./PageNoteEditor";
import { PasteHtmlButton } from "./PasteHtmlButton";
import { ReadAloudToggle } from "./ReadAloudToggle";
import { ReadingModeToggle } from "./ReadingModeToggle";
import { TableOfContentsToggle } from "./TableOfContentsToggle";
import { Badge } from "./design-system/badge";
import { IconButton } from "./design-system/icon-button";
import {
  ChevronRight,
  Dashboard,
  Highlighter,
  PageNote,
  Refresh,
  Sort,
  Times,
  ToolbarLayers,
} from "./icons";
import {
  OverlayFocusScope,
  useOverlayActionsOptional,
  useOverlayPanelOptional,
  type AnnotatorPanel,
} from "./overlay";
import {
  useAnnotationActions,
  useAnnotationRecords,
  useFrameSession,
} from "./providers";
import styles from "./styles/AnnotatorToolbar.module.css";

type SortOption =
  | "created-asc"
  | "created-desc"
  | "modified-asc"
  | "modified-desc"
  | "dom-order";

const sortOptions = [
  { value: "dom-order" as SortOption, label: "Page Order" },
  { value: "created-desc" as SortOption, label: "Newest First" },
  { value: "created-asc" as SortOption, label: "Oldest First" },
  { value: "modified-desc" as SortOption, label: "Recently Modified" },
  { value: "modified-asc" as SortOption, label: "Least Recently Modified" },
];

function SyncStatusBadge() {
  const { ready, status } = useSyncStatus();
  const syncStatus = !ready || status.state === "syncing"
    ? "syncing"
    : status.state === "error" || status.state === "offline" || status.pendingCount > 0
      ? "pending"
      : "synced";

  const syncLabel = syncStatus === "syncing"
    ? "Syncing"
    : syncStatus === "synced"
      ? "Synced"
      : "Changes pending";
  const syncTone = syncStatus === "synced"
    ? "success"
    : syncStatus === "syncing"
      ? "blue"
      : "warning";

  return <Badge tone={syncTone} size="small" dot>{syncLabel}</Badge>;
}

type AnnotationsModalProps = {
  annotations: Annotation[];
  pageHeading: string;
  pageDetail: string;
  pageUrl?: string;
  darkMode: boolean;
  sortOption: SortOption;
  onSortChange: (option: SortOption) => void;
  onLocateAnnotation: (id: string) => void;
  onClose: () => void;
};

function AnnotationsModal({
  annotations,
  pageHeading,
  pageDetail,
  pageUrl,
  darkMode,
  sortOption,
  onSortChange,
  onLocateAnnotation,
  onClose,
}: AnnotationsModalProps) {
  const items = useMemo(() => {
    if (sortOption === "dom-order") return annotations;

    const timestamp = (annotation: Annotation, field: "created_at" | "updated_at") => {
      const parsed = Date.parse(annotation[field] || "");
      return Number.isNaN(parsed) ? 0 : parsed;
    };
    const sorted = [...annotations];
    switch (sortOption) {
      case "created-asc":
        return sorted.sort((left, right) => timestamp(left, "created_at") - timestamp(right, "created_at"));
      case "created-desc":
        return sorted.sort((left, right) => timestamp(right, "created_at") - timestamp(left, "created_at"));
      case "modified-asc":
        return sorted.sort((left, right) => timestamp(left, "updated_at") - timestamp(right, "updated_at"));
      case "modified-desc":
        return sorted.sort((left, right) => timestamp(right, "updated_at") - timestamp(left, "updated_at"));
      default:
        return sorted;
    }
  }, [annotations, sortOption]);

  const activeSortLabel = sortOptions.find((option) => option.value === sortOption)?.label ?? "Sort";

  return (
    <motion.div
      className={styles.modalBackdrop}
      data-theme={darkMode ? "dark" : undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close annotations modal"
        className={styles.modalOverlay}
        onClick={onClose}
      />

      <OverlayFocusScope>
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="annotator-annotations-modal-title"
          className={styles.modalCard}
          initial={{ opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
        >
          <header className={styles.modalHeader}>
            <div className={styles.modalHeaderIdentity}>
              <span className={styles.modalBrandMark} aria-hidden="true">
                <Highlighter size={17} />
              </span>
              <div className={styles.modalTitleBlock}>
                <div className={styles.modalTitleRow}>
                  <h2 id="annotator-annotations-modal-title" className={styles.modalTitle}>
                    Annotations
                  </h2>
                  <Badge tone="neutral" size="small">
                    {annotations.length}
                  </Badge>
                </div>
                <span className={styles.modalSubtitle} title={pageUrl}>
                  {pageHeading} · {pageDetail}
                </span>
              </div>
            </div>

            <div className={styles.modalHeaderActions}>
              <Dropdown
                options={sortOptions}
                value={sortOption}
                onChange={onSortChange}
                align="end"
                ariaLabel="Sort annotations"
                buttonContent={(
                  <span className={styles.sortTriggerContent}>
                    <Sort size={13} aria-hidden="true" />
                    <span>{activeSortLabel}</span>
                  </span>
                )}
              />
              <IconButton
                label="Close annotations"
                title="Close"
                size="small"
                onClick={onClose}
              >
                <Times size={15} />
              </IconButton>
            </div>
          </header>

          <div className={styles.modalBody}>
            <AnnotationList
              scrollToAnnotation={onLocateAnnotation}
              mode="compact"
              annotations={items}
            />
          </div>

          <footer className={styles.modalFooter}>
            <span>Select a highlight to locate it on the page</span>
            <kbd className={styles.shortcut}>Esc</kbd>
          </footer>
        </motion.div>
      </OverlayFocusScope>
    </motion.div>
  );
}

type PageNoteModalProps = {
  note: PageNote | null;
  onSave: (content: string) => Promise<boolean>;
  pageHeading: string;
  pageDetail: string;
  pageUrl?: string;
  darkMode: boolean;
  onClose: () => void;
};

function PageNoteModal({
  note,
  onSave,
  pageHeading,
  pageDetail,
  pageUrl,
  darkMode,
  onClose,
}: PageNoteModalProps) {
  return (
    <motion.div
      className={styles.modalBackdrop}
      data-theme={darkMode ? "dark" : undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close page note modal"
        className={styles.modalOverlay}
        onClick={onClose}
      />

      <OverlayFocusScope>
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="annotator-page-note-modal-title"
          className={`${styles.modalCard} ${styles.modalCardNote}`}
          initial={{ opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
        >
          <header className={styles.modalHeader}>
            <div className={styles.modalHeaderIdentity}>
              <span className={styles.modalBrandMark} aria-hidden="true">
                <PageNote size={17} />
              </span>
              <div className={styles.modalTitleBlock}>
                <h2 id="annotator-page-note-modal-title" className={styles.modalTitle}>
                  Page note
                </h2>
                <span className={styles.modalSubtitle} title={pageUrl}>
                  {pageHeading} · {pageDetail}
                </span>
              </div>
            </div>

            <div className={styles.modalHeaderActions}>
              <IconButton
                label="Close page note"
                title="Close"
                size="small"
                onClick={onClose}
              >
                <Times size={15} />
              </IconButton>
            </div>
          </header>

          <div className={`${styles.modalBody} ${styles.modalBodyNote}`}>
            <PageNoteEditor
              mode="modal"
              note={note}
              onSave={onSave}
            />
          </div>

          <footer className={styles.modalFooter}>
            <span>Ctrl/⌘ Enter to save</span>
            <kbd className={styles.shortcut}>Esc</kbd>
          </footer>
        </motion.div>
      </OverlayFocusScope>
    </motion.div>
  );
}

export function AnnotatorToolbar() {
  const { annotations, pageNote } = useAnnotationRecords();
  const { updatePageNote } = useAnnotationActions();
  const { session, pageUrl, title } = useFrameSession();
  const overlayPanel = useOverlayPanelOptional();
  const overlayActions = useOverlayActionsOptional();
  const darkMode = useDarkMode()?.enabled ?? false;
  const { isMobile, viewportInfo } = useMobile();

  const [internalPanel, setInternalPanel] = useState<AnnotatorPanel>({ type: "closed" });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [sortOption, setSortOption] = useState<SortOption>("dom-order");
  const toolbarRef = useRef<HTMLDivElement>(null);

  const panel = overlayPanel ?? internalPanel;
  const menuOpen = panel.type === "toolbar";
  const showTrigger = panel.type === "closed" || panel.type === "toolbar";
  const hasPageNote = Boolean(pageNote?.content.trim());

  const setPanel = useCallback(
    (next: AnnotatorPanel) => {
      if (overlayActions) overlayActions.setPanel(next);
      else setInternalPanel(next);
    },
    [overlayActions],
  );

  const closePanel = useCallback(() => {
    if (overlayActions) overlayActions.closePanel();
    else setInternalPanel({ type: "closed" });
  }, [overlayActions]);

  const toggleToolbar = useCallback(() => {
    if (overlayActions) {
      overlayActions.toggleToolbar();
    } else {
      setInternalPanel((current) =>
        current.type === "closed" ? { type: "toolbar" } : { type: "closed" },
      );
    }
  }, [overlayActions]);

  const openAnnotations = useCallback(() => {
    if (overlayActions) overlayActions.openAnnotations();
    else setInternalPanel({ type: "annotations" });
  }, [overlayActions]);

  const openPageNote = useCallback(() => {
    if (overlayActions) overlayActions.openPageNote();
    else setInternalPanel({ type: "page-note" });
  }, [overlayActions]);

  const pageIdentity = useMemo(() => {
    if (!pageUrl) {
      return { heading: title || "Annotated page", detail: "Current page" };
    }
    try {
      const url = new URL(pageUrl);
      const hostname = url.hostname.replace(/^www\./, "");
      return {
        heading: title || hostname,
        detail: `${hostname}${url.pathname === "/" ? "" : url.pathname}`,
      };
    } catch {
      return { heading: title || "Annotated page", detail: pageUrl };
    }
  }, [pageUrl, title]);

  const locateAnnotation = useCallback(
    (id: string) => {
      closePanel();
      session.scrollToHighlight(id);
    },
    [closePanel, session],
  );

  const refreshResources = useCallback(async () => {
    try {
      setIsRefreshing(true);
      await session.reloadFrame();
    } catch (error) {
      console.error("Refresh failed", error);
      const detail = error instanceof Error ? error.message : "Unknown error";
      alert(`Refresh did not complete. The most recently saved copy is still available.\n\n${detail}`);
    } finally {
      setIsRefreshing(false);
    }
  }, [session]);

  useHotkey(
    (event) => (event.altKey || event.metaKey) && event.key.toLowerCase() === "s",
    toggleToolbar,
  );

  useClickOutside(toolbarRef as React.RefObject<HTMLElement>, () => {
    if (menuOpen) closePanel();
  });

  // Close the drop-up when focus moves into the iframe (pointer events inside the
  // iframe do not bubble to the parent document).
  useEffect(() => {
    if (!menuOpen) return;
    const handleBlur = () => {
      window.setTimeout(() => {
        if (document.activeElement === session.frame) closePanel();
      }, 0);
    };
    window.addEventListener("blur", handleBlur);
    return () => window.removeEventListener("blur", handleBlur);
  }, [closePanel, menuOpen, session.frame]);

  useEffect(() => {
    if (panel.type === "closed" || overlayActions) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setPanel({ type: "closed" });
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [overlayActions, panel.type, setPanel]);

  const anchorStyle = useMemo<React.CSSProperties>(() => {
    const scale = viewportInfo.scale ?? 1;
    const rightOffset = isMobile
      ? Math.max(0, (viewportInfo.layoutWidth ?? viewportInfo.visualWidth) - viewportInfo.offsetLeft - viewportInfo.visualWidth)
      : 0;
    const bottomOffset = isMobile
      ? Math.max(0, viewportInfo.layoutHeight - viewportInfo.offsetTop - viewportInfo.visualHeight)
      : 0;

    return {
      right: rightOffset + 16,
      bottom: bottomOffset + 16,
      ...(isMobile && scale !== 1
        ? { transform: `scale(${1 / scale})`, transformOrigin: "bottom right" }
        : {}),
    };
  }, [isMobile, viewportInfo]);

  return (
    <>
      <div
        ref={toolbarRef}
        className={styles.anchor}
        style={anchorStyle}
        data-theme={darkMode ? "dark" : undefined}
      >
        <AnimatePresence>
          {menuOpen && (
            <motion.div
              key="annotator-toolbar-menu"
              role="menu"
              aria-label="Annotator toolbar"
              className={styles.menu}
              initial={{ opacity: 0, y: 14, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 460, damping: 32, mass: 0.8 }}
            >
              <div className={styles.menuHeader}>
                <div className={styles.menuStatusGroup}>
                  <SyncStatusBadge />
                </div>
                <button
                  type="button"
                  className={styles.reloadButton}
                  disabled={isRefreshing}
                  onClick={() => void refreshResources()}
                  aria-label={isRefreshing ? "Reloading saved page" : "Reload saved page"}
                  title="Fetch and save the latest page"
                >
                  <motion.span
                    className={styles.refreshIcon}
                    animate={isRefreshing ? { rotate: 360 } : { rotate: 0 }}
                    transition={
                      isRefreshing
                        ? { duration: 0.8, repeat: Infinity, ease: "linear" }
                        : undefined
                    }
                  >
                    <Refresh size={13} aria-hidden="true" />
                  </motion.span>
                  <span>{isRefreshing ? "Reloading" : "Reload"}</span>
                </button>
              </div>

              <div className={styles.menuList}>
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={openAnnotations}
                >
                  <span className={`${styles.menuItemIcon} ${styles.menuItemIconActive}`} aria-hidden="true">
                    <Highlighter size={15} />
                  </span>
                  <span className={styles.menuItemLabel}>Annotations</span>
                  <span className={styles.menuItemTrailing}>
                    <span
                      className={`${styles.menuCountPill} ${annotations.length === 0 ? styles.menuCountPillEmpty : ""}`}
                    >
                      {annotations.length}
                    </span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={openPageNote}
                >
                  <span
                    className={`${styles.menuItemIcon} ${hasPageNote ? styles.menuItemIconActive : ""}`}
                    aria-hidden="true"
                  >
                    <PageNote size={15} />
                  </span>
                  <span className={styles.menuItemLabel}>Page note</span>
                  <span className={styles.menuItemTrailing}>
                    {hasPageNote && (
                      <span
                        className={styles.menuNoteDot}
                        aria-label="Has note"
                        title="Note saved"
                      />
                    )}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                </button>

                <div className={styles.menuDivider} role="separator" />

                <TableOfContentsToggle variant="menu-item" />
                <FindInPageToggle variant="menu-item" onToggle={closePanel} />
                <ReadAloudToggle variant="menu-item" onToggle={closePanel} />
                <OfflineModeToggle variant="menu-item" />
                <DarkModeToggle variant="menu-item" />
                <ReadingModeToggle variant="menu-item" />
                <PasteHtmlButton variant="menu-item" onOpen={closePanel} />

                <div className={styles.menuDivider} role="separator" />

                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={() => {
                    window.location.href = "/";
                  }}
                >
                  <span className={styles.menuItemIcon} aria-hidden="true">
                    <Dashboard size={15} />
                  </span>
                  <span className={styles.menuItemLabel}>Back to dashboard</span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showTrigger && (
            <motion.button
              key="annotator-toolbar-trigger"
              type="button"
              onClick={toggleToolbar}
              className={`${styles.trigger} ${menuOpen ? styles.triggerOpen : ""}`}
              initial={{ opacity: 0, scale: 0.86, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.86, y: 8 }}
              whileTap={{ scale: 0.94 }}
              transition={{ type: "spring", stiffness: 420, damping: 30 }}
              aria-label={
                menuOpen
                  ? "Close annotator toolbar"
                  : `Open annotator toolbar. ${annotations.length} annotations.`
              }
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="Annotator toolbar (Alt/⌘ + S)"
            >
              <motion.span
                style={{ display: "inline-grid", placeItems: "center" }}
                animate={{ rotate: menuOpen ? 90 : 0 }}
                transition={{ type: "spring", stiffness: 420, damping: 28 }}
              >
                {menuOpen ? <Times size={20} /> : <ToolbarLayers size={21} />}
              </motion.span>
              {!menuOpen && annotations.length > 0 && (
                <span className={styles.triggerCount}>{annotations.length}</span>
              )}
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {panel.type === "annotations" && (
          <AnnotationsModal
            key="annotator-annotations-modal"
            annotations={annotations}
            pageHeading={pageIdentity.heading}
            pageDetail={pageIdentity.detail}
            pageUrl={pageUrl}
            darkMode={darkMode}
            sortOption={sortOption}
            onSortChange={setSortOption}
            onLocateAnnotation={locateAnnotation}
            onClose={closePanel}
          />
        )}

        {panel.type === "page-note" && (
          <PageNoteModal
            key="annotator-page-note-modal"
            note={pageNote}
            onSave={updatePageNote}
            pageHeading={pageIdentity.heading}
            pageDetail={pageIdentity.detail}
            pageUrl={pageUrl}
            darkMode={darkMode}
            onClose={closePanel}
          />
        )}
      </AnimatePresence>
    </>
  );
}

export default AnnotatorToolbar;
