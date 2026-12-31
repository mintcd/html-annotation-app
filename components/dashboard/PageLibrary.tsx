"use client";

import Image from "next/image";
import { FormEvent, forwardRef, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  FiArrowRight,
  FiCalendar,
  FiCheck,
  FiCheckCircle,
  FiChevronDown,
  FiChevronRight,
  FiClock,
  FiDownloadCloud,
  FiEdit2,
  FiFileText,
  FiGrid,
  FiLayers,
  FiList,
  FiLogOut,
  FiPlus,
  FiSearch,
  FiSettings,
  FiSliders,
  FiTrash2,
  FiUser,
  FiX,
} from "react-icons/fi";
import { normalizeUrl } from "../../src/core/utils/url";
import {
  normalizeHexColor,
  resolveHighlightColor,
  resolveHighlightColorHex,
  type HighlightColorInput,
} from "../../src/core/domain/records";
import { pageDistinctColorIds } from "../../src/core/domain/library";
import Dropdown from "../Dropdown";
import type {
  AnnotationPage,
  LibraryGroupBy,
  LibrarySortBy,
  LibraryViewMode,
  PageGroup,
} from "./types";
import { formatCompactUpdatedAt, formatUpdatedAt, getPageLocation } from "./utils";
import { useClickOutside } from "@/src/hooks";

const DEFAULT_DRAFT_COLOR = '#87ceeb';

const GROUP_OPTIONS: readonly { readonly value: LibraryGroupBy; readonly label: string }[] = [
  { value: "website", label: "Website" },
  { value: "date", label: "Date" },
  { value: "none", label: "None" },
];

const SORT_OPTIONS: readonly { readonly value: LibrarySortBy; readonly label: string }[] = [
  { value: "latestUpdate", label: "Latest update" },
  { value: "recentlyAdded", label: "Recently added" },
  { value: "mostHighlights", label: "Most highlights" },
  { value: "title", label: "Title (A-Z)" },
];

type PageLibraryProps = {
  pages: AnnotationPage[];
  groups: PageGroup[];
  totalAnnotations: number;
  totalUrls: number;
  searchQuery: string;
  sortBy: LibrarySortBy;
  groupBy: LibraryGroupBy;
  viewMode: LibraryViewMode;
  offlineOnly: boolean;
  hasNoteOnly: boolean;
  selectedColorIds: readonly string[];
  nowMs: number;
  loading: boolean;
  enterUrl: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  syncStatus: string;
  syncTone: string;
  accountLabel: string;
  signingOut: boolean;
  signOutError: string | null;
  highlightColors: HighlightColor[];
  highlightColorsLoading: boolean;
  highlightColorError: string | null;
  offlinePageUrls: ReadonlySet<string>;
  togglingOfflineUrls: ReadonlySet<string>;
  onAnnotateSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onEnterUrlChange: (value: string) => void;
  onSearchQueryChange: (value: string) => void;
  onSortByChange: (value: LibrarySortBy) => void;
  onGroupByChange: (value: LibraryGroupBy) => void;
  onViewModeChange: (value: LibraryViewMode) => void;
  onToggleOfflineOnly: () => void;
  onToggleHasNoteOnly: () => void;
  onToggleColorFilter: (colorId: string) => void;
  onClearFilters: () => void;
  onSignOut: () => void;
  onSaveHighlightColor: (input: HighlightColorInput) => Promise<void>;
  onDeleteHighlightColor: (id: string) => Promise<void>;
  onTogglePageOffline: (pageUrl: string) => Promise<void>;
  onSelectPage: (normalizedUrl: string) => void;
};

export default function PageLibrary({
  pages,
  groups,
  totalAnnotations,
  totalUrls,
  searchQuery,
  sortBy,
  groupBy,
  viewMode,
  offlineOnly,
  hasNoteOnly,
  selectedColorIds,
  nowMs,
  loading,
  enterUrl,
  searchInputRef,
  syncStatus,
  syncTone,
  accountLabel,
  signingOut,
  signOutError,
  highlightColors,
  highlightColorsLoading,
  highlightColorError,
  offlinePageUrls,
  togglingOfflineUrls,
  onAnnotateSubmit,
  onEnterUrlChange,
  onSearchQueryChange,
  onSortByChange,
  onGroupByChange,
  onViewModeChange,
  onToggleOfflineOnly,
  onToggleHasNoteOnly,
  onToggleColorFilter,
  onClearFilters,
  onSignOut,
  onSaveHighlightColor,
  onDeleteHighlightColor,
  onTogglePageOffline,
  onSelectPage,
}: PageLibraryProps) {
  const hasPages = pages.length > 0;
  const hasActiveFilters = Boolean(
    searchQuery.trim()
    || offlineOnly
    || hasNoteOnly
    || selectedColorIds.length > 0,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [failedLogoSrcs, setFailedLogoSrcs] = useState<Set<string>>(new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const settingsWindowRef = useRef<HTMLDivElement>(null);
  useClickOutside(settingsWindowRef as RefObject<HTMLDivElement>, () => setSettingsOpen(false));

  useEffect(() => {
    if (!settingsOpen) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [settingsOpen]);

  const markLogoFailed = (src: string) => {
    setFailedLogoSrcs((previous) => new Set(previous).add(src));
  };

  const toggleGroupCollapsed = (groupKey: string) => {
    setCollapsedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const activeGroupLabel =
    GROUP_OPTIONS.find((option) => option.value === groupBy)?.label ?? "Website";
  const activeSortLabel =
    SORT_OPTIONS.find((option) => option.value === sortBy)?.label ?? "Latest update";

  const selectedColorSet = useMemo(() => new Set(selectedColorIds), [selectedColorIds]);

  const renderPageDots = (page: AnnotationPage) => {
    const colorIds = pageDistinctColorIds(page.annotations).slice(0, 4);
    if (colorIds.length === 0) return null;
    return (
      <span className="dashboard-page-color-dots" aria-hidden="true">
        {colorIds.map((colorId) => {
          const entry = resolveHighlightColor(colorId, highlightColors);
          const hex = resolveHighlightColorHex(colorId, highlightColors);
          return (
            <span
              key={colorId}
              className="dashboard-page-color-dot"
              style={{ backgroundColor: hex }}
              title={entry?.semantics ?? hex}
            />
          );
        })}
      </span>
    );
  };

  const renderOfflineButton = (
    page: AnnotationPage,
    title: string,
    isOffline: boolean,
    offlineBusy: boolean,
  ) => (
    <button
      type="button"
      className={`dashboard-page-offline-icon${isOffline ? " is-offline" : ""}`}
      aria-pressed={isOffline}
      aria-busy={offlineBusy || undefined}
      disabled={offlineBusy}
      aria-label={
        isOffline
          ? `Remove offline copy of ${title}`
          : `Make ${title} available offline`
      }
      title={
        offlineBusy
          ? isOffline
            ? "Removing offline copy..."
            : "Saving offline..."
          : isOffline
            ? "Available offline (click to remove)"
            : "Save for offline access"
      }
      onClick={() => void onTogglePageOffline(page.url)}
    >
      {isOffline ? (
        <FiCheckCircle aria-hidden="true" />
      ) : (
        <FiDownloadCloud aria-hidden="true" />
      )}
    </button>
  );

  return (
    <section className="dashboard-library-view" aria-label="All annotated pages">
      <div className="dashboard-library-view-inner">
        <header className="dashboard-library-hero">
          <div className="dashboard-library-topbar">
            <div className="dashboard-library-brand">
              <span className="dashboard-brand-mark" aria-hidden="true">
                <FiLayers />
              </span>
              <div className="dashboard-library-heading-row">
                <h1 className="dashboard-library-title">All pages</h1>
                {(hasPages || !loading) && (
                  <span className="dashboard-library-summary">
                    {hasActiveFilters
                      ? `${pages.length} of ${totalUrls} page${totalUrls === 1 ? "" : "s"}`
                      : `${totalUrls} page${totalUrls === 1 ? "" : "s"} · ${totalAnnotations} highlight${totalAnnotations === 1 ? "" : "s"}`}
                  </span>
                )}
              </div>
            </div>

            <div className="dashboard-library-topbar-right">
              <div className={`dashboard-sync dashboard-library-sync ${syncTone}`} title={`Sync status: ${syncStatus}`}>
                <span className="dashboard-sync-state">
                  <span className="dashboard-sync-dot" aria-hidden="true" />
                  <span className="dashboard-sync-label">{syncStatus}</span>
                </span>
              </div>

              <div className="dashboard-settings">
                <button
                  type="button"
                  className="dashboard-icon-button dashboard-settings-button"
                  onClick={() => setSettingsOpen((open) => !open)}
                  aria-label="Open settings"
                  aria-expanded={settingsOpen}
                  title="Settings"
                >
                  <FiSettings />
                </button>

                {settingsOpen && (
                  <DashboardSettingsWindow
                    ref={settingsWindowRef}
                    accountLabel={accountLabel}
                    signingOut={signingOut}
                    signOutError={signOutError}
                    highlightColors={highlightColors}
                    highlightColorsLoading={highlightColorsLoading}
                    highlightColorError={highlightColorError}
                    onClose={() => setSettingsOpen(false)}
                    onSignOut={onSignOut}
                    onSaveHighlightColor={onSaveHighlightColor}
                    onDeleteHighlightColor={onDeleteHighlightColor}
                  />
                )}
              </div>
            </div>
          </div>

          <div className="dashboard-library-controls">
            <form className="dashboard-url-form dashboard-library-url-form" onSubmit={onAnnotateSubmit}>
              <input
                id="dashboard-url-input"
                type="url"
                className="dashboard-input dashboard-url-input"
                placeholder="Paste URL to annotate..."
                value={enterUrl}
                onChange={(event) => onEnterUrlChange(event.target.value)}
                aria-label="URL to annotate"
              />
              <button type="submit" className="dashboard-submit-button" aria-label="Open URL in annotator">
                <FiArrowRight />
              </button>
            </form>

            <label className="dashboard-search dashboard-library-search">
              <FiSearch aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="search"
                className="dashboard-input"
                value={searchQuery}
                onChange={(event) => onSearchQueryChange(event.target.value)}
                placeholder="Search pages, highlights, notes"
                aria-label="Search annotations"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="dashboard-search-clear"
                  onClick={() => onSearchQueryChange("")}
                  aria-label="Clear search"
                  title="Clear search"
                >
                  <FiX aria-hidden="true" />
                </button>
              )}
            </label>

            <div className="dashboard-library-toolbar-actions">
              <Dropdown
                options={GROUP_OPTIONS}
                value={groupBy}
                onChange={onGroupByChange}
                align="end"
                ariaLabel="Group pages by"
                className="dashboard-control-select"
                buttonContent={(
                  <span className="dashboard-select-trigger">
                    <FiLayers aria-hidden="true" />
                    <span className="dashboard-select-prefix">Group:</span>
                    <span>{activeGroupLabel}</span>
                  </span>
                )}
              />

              <Dropdown
                options={SORT_OPTIONS}
                value={sortBy}
                onChange={onSortByChange}
                align="end"
                ariaLabel="Sort pages by"
                className="dashboard-control-select"
                buttonContent={(
                  <span className="dashboard-select-trigger">
                    <FiSliders aria-hidden="true" />
                    <span>{activeSortLabel}</span>
                  </span>
                )}
              />

              <div className="dashboard-view-toggle" role="group" aria-label="View mode">
                <button
                  type="button"
                  className={`dashboard-view-toggle-button${viewMode === "list" ? " is-active" : ""}`}
                  onClick={() => onViewModeChange("list")}
                  aria-pressed={viewMode === "list"}
                  aria-label="List view"
                  title="List view"
                >
                  <FiList aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`dashboard-view-toggle-button${viewMode === "grid" ? " is-active" : ""}`}
                  onClick={() => onViewModeChange("grid")}
                  aria-pressed={viewMode === "grid"}
                  aria-label="Grid view"
                  title="Grid view"
                >
                  <FiGrid aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <div className="dashboard-library-filters" role="group" aria-label="Quick filters">
            <button
              type="button"
              className={`dashboard-filter-chip${offlineOnly ? " is-active" : ""}`}
              onClick={onToggleOfflineOnly}
              aria-pressed={offlineOnly}
            >
              {offlineOnly ? <FiCheckCircle aria-hidden="true" /> : <FiDownloadCloud aria-hidden="true" />}
              <span>Offline</span>
              {offlinePageUrls.size > 0 && (
                <span className="dashboard-filter-chip-count">{offlinePageUrls.size}</span>
              )}
            </button>

            <button
              type="button"
              className={`dashboard-filter-chip${hasNoteOnly ? " is-active" : ""}`}
              onClick={onToggleHasNoteOnly}
              aria-pressed={hasNoteOnly}
            >
              <FiFileText aria-hidden="true" />
              <span>Has note</span>
            </button>

            {highlightColors.length > 0 && (
              <>
                <span className="dashboard-filter-divider" aria-hidden="true" />
                {highlightColors.map((color) => {
                  const active = selectedColorSet.has(color.id);
                  return (
                    <button
                      key={color.id}
                      type="button"
                      className={`dashboard-filter-chip dashboard-filter-color-chip${active ? " is-active" : ""}`}
                      onClick={() => onToggleColorFilter(color.id)}
                      aria-pressed={active}
                      title={`Filter by ${color.semantics} (${color.color})`}
                    >
                      <span
                        className="dashboard-filter-color-swatch"
                        style={{ backgroundColor: color.color }}
                        aria-hidden="true"
                      />
                      <span>{color.semantics}</span>
                    </button>
                  );
                })}
              </>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                className="dashboard-filter-reset"
                onClick={onClearFilters}
              >
                <FiX aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </header>

        {!hasPages ? (
          <LibraryEmptyState
            searchQuery={searchQuery}
            hasActiveFilters={hasActiveFilters}
            onClearFilters={onClearFilters}
            loading={loading}
          />
        ) : (
          <div className="dashboard-page-groups">
            {groups.map((group) => {
              const showGroupHeader = group.kind !== "all";
              const isCollapsed = showGroupHeader && collapsedGroups.has(group.key);
              const showItemFavicon = group.kind !== "website";

              return (
                <section key={group.key} className="dashboard-site-section">
                  {showGroupHeader && (
                    <button
                      type="button"
                      className="dashboard-site-heading-button"
                      onClick={() => toggleGroupCollapsed(group.key)}
                      aria-expanded={!isCollapsed}
                    >
                      <span className="dashboard-site-label">
                        <span className="dashboard-site-chevron" aria-hidden="true">
                          {isCollapsed ? <FiChevronRight /> : <FiChevronDown />}
                        </span>
                        {group.kind === "date" ? (
                          <span className="dashboard-site-logo dashboard-site-logo-fallback" aria-hidden="true">
                            <FiCalendar />
                          </span>
                        ) : group.logoSrc && !failedLogoSrcs.has(group.logoSrc) ? (
                          <Image
                            className="dashboard-site-logo"
                            src={group.logoSrc}
                            alt=""
                            width={18}
                            height={18}
                            loading="lazy"
                            unoptimized
                            onError={() => markLogoFailed(group.logoSrc as string)}
                          />
                        ) : (
                          <span className="dashboard-site-logo dashboard-site-logo-fallback" aria-hidden="true">
                            <FiFileText />
                          </span>
                        )}
                        <h2 className="dashboard-site-title">{group.label}</h2>
                      </span>
                      <span className="dashboard-site-count">
                        {group.pages.length} page{group.pages.length === 1 ? "" : "s"} · {group.annotationCount} highlight{group.annotationCount === 1 ? "" : "s"}
                      </span>
                    </button>
                  )}

                  {!isCollapsed && (
                    viewMode === "list" ? (
                      <div className="dashboard-page-list" role="list">
                        {group.pages.map((page) => {
                          const location = getPageLocation(page.url);
                          const title = page.title || page.siteTitle || location.host;
                          const normalizedUrl = normalizeUrl(page.url);
                          const showLogo = showItemFavicon && page.siteLogoSrc && !failedLogoSrcs.has(page.siteLogoSrc);
                          const notePreview = page.pageNote?.content.replace(/\s+/g, " ").trim();
                          const isOffline = offlinePageUrls.has(normalizedUrl);
                          const offlineBusy = togglingOfflineUrls.has(normalizedUrl);
                          const displayTimestamp = sortBy === "recentlyAdded" ? page.timestamp : page.uploadedAt;
                          const pathText = showItemFavicon ? `${location.host}${location.path}` : location.path;

                          return (
                            <article key={page.url} className="dashboard-page-row" role="listitem">
                              <button
                                type="button"
                                className="dashboard-page-row-body"
                                onClick={() => onSelectPage(normalizedUrl)}
                                aria-label={`Open annotations for ${title}`}
                              >
                                {showItemFavicon && (
                                  <span className="dashboard-page-row-icon" aria-hidden="true">
                                    {showLogo ? (
                                      <Image
                                        className="dashboard-page-row-logo"
                                        src={page.siteLogoSrc as string}
                                        alt=""
                                        width={16}
                                        height={16}
                                        loading="lazy"
                                        unoptimized
                                        onError={() => markLogoFailed(page.siteLogoSrc as string)}
                                      />
                                    ) : (
                                      <FiFileText />
                                    )}
                                  </span>
                                )}
                                <span className="dashboard-page-row-copy">
                                  <span className="dashboard-page-row-title">{title}</span>
                                  <span className="dashboard-page-row-url" title={page.url}>
                                    {pathText}
                                  </span>
                                </span>
                                <span className="dashboard-page-row-meta">
                                  {renderPageDots(page)}
                                  {notePreview && (
                                    <span
                                      className="dashboard-page-row-note-badge"
                                      title={`Note: ${notePreview}`}
                                      aria-label="Has page note"
                                    >
                                      <FiFileText aria-hidden="true" />
                                    </span>
                                  )}
                                  <span
                                    className="dashboard-page-count-badge"
                                    title={`${page.annotations.length} highlight${page.annotations.length === 1 ? "" : "s"}`}
                                  >
                                    {page.annotations.length}
                                  </span>
                                  <span
                                    className="dashboard-page-row-date"
                                    title={formatUpdatedAt(displayTimestamp)}
                                  >
                                    {formatCompactUpdatedAt(displayTimestamp, nowMs)}
                                  </span>
                                </span>
                              </button>
                              <div className="dashboard-page-row-actions">
                                {renderOfflineButton(page, title, isOffline, offlineBusy)}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="dashboard-page-grid">
                        {group.pages.map((page) => {
                          const location = getPageLocation(page.url);
                          const title = page.title || page.siteTitle || location.host;
                          const normalizedUrl = normalizeUrl(page.url);
                          const showLogo = showItemFavicon && page.siteLogoSrc && !failedLogoSrcs.has(page.siteLogoSrc);
                          const notePreview = page.pageNote?.content.replace(/\s+/g, " ").trim();
                          const isOffline = offlinePageUrls.has(normalizedUrl);
                          const offlineBusy = togglingOfflineUrls.has(normalizedUrl);
                          const displayTimestamp = sortBy === "recentlyAdded" ? page.timestamp : page.uploadedAt;
                          const pathText = showItemFavicon ? `${location.host}${location.path}` : location.path;

                          return (
                            <article key={page.url} className="dashboard-page-card">
                              <button
                                type="button"
                                className="dashboard-page-card-body"
                                onClick={() => onSelectPage(normalizedUrl)}
                                aria-label={`Open annotations for ${title}`}
                              >
                                <span className="dashboard-page-card-top">
                                  <span className="dashboard-page-card-heading">
                                    {showItemFavicon && (
                                      <span className="dashboard-page-card-icon" aria-hidden="true">
                                        {showLogo ? (
                                          <Image
                                            className="dashboard-page-card-logo"
                                            src={page.siteLogoSrc as string}
                                            alt=""
                                            width={16}
                                            height={16}
                                            loading="lazy"
                                            unoptimized
                                            onError={() => markLogoFailed(page.siteLogoSrc as string)}
                                          />
                                        ) : (
                                          <FiFileText />
                                        )}
                                      </span>
                                    )}
                                    <span className="dashboard-page-card-title">{title}</span>
                                  </span>
                                  <span
                                    className="dashboard-page-count-badge"
                                    title={`${page.annotations.length} highlight${page.annotations.length === 1 ? "" : "s"}`}
                                  >
                                    {page.annotations.length}
                                  </span>
                                </span>

                                <span className="dashboard-page-card-url" title={page.url}>
                                  {pathText}
                                </span>

                                {notePreview && (
                                  <span className="dashboard-page-card-note" title={notePreview}>
                                    <FiFileText aria-hidden="true" />
                                    <span>{notePreview}</span>
                                  </span>
                                )}
                              </button>

                              <div className="dashboard-page-card-footer">
                                <span className="dashboard-page-card-footer-meta">
                                  <span
                                    className="dashboard-page-card-date"
                                    title={formatUpdatedAt(displayTimestamp)}
                                  >
                                    <FiClock aria-hidden="true" />
                                    {formatCompactUpdatedAt(displayTimestamp, nowMs)}
                                  </span>
                                  {renderPageDots(page)}
                                </span>
                                {renderOfflineButton(page, title, isOffline, offlineBusy)}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

type DashboardSettingsWindowProps = Pick<
  PageLibraryProps,
  | "accountLabel"
  | "signingOut"
  | "signOutError"
  | "highlightColors"
  | "highlightColorsLoading"
  | "highlightColorError"
  | "onSignOut"
  | "onSaveHighlightColor"
  | "onDeleteHighlightColor"
> & {
  onClose: () => void;
};

const DashboardSettingsWindow = forwardRef<HTMLDivElement, DashboardSettingsWindowProps>(
  function DashboardSettingsWindow({
    accountLabel,
    signingOut,
    signOutError,
    highlightColors,
    highlightColorsLoading,
    highlightColorError,
    onClose,
    onSignOut,
    onSaveHighlightColor,
    onDeleteHighlightColor,
  }, ref) {
    const [draftColor, setDraftColor] = useState(DEFAULT_DRAFT_COLOR);
    const [draftSemantics, setDraftSemantics] = useState('');
    const [editingId, setEditingId] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [formError, setFormError] = useState<string | null>(null);
    const normalizedDraftColor = normalizeHexColor(draftColor);
    const previewColor = normalizedDraftColor ?? DEFAULT_DRAFT_COLOR;
    const isEditing = editingId !== null;
    const deleteDisabled = highlightColors.length <= 1 || busyId !== null;

    function resetDraft() {
      setDraftColor(DEFAULT_DRAFT_COLOR);
      setDraftSemantics('');
      setEditingId(null);
      setFormError(null);
    }

    function editColor(color: HighlightColor) {
      setDraftColor(color.color);
      setDraftSemantics(color.semantics);
      setEditingId(color.id);
      setFormError(null);
    }

    async function submitColor(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();

      const color = normalizeHexColor(draftColor);
      const semantics = draftSemantics.trim();
      if (!color) {
        setFormError('Enter a valid hex color.');
        return;
      }
      if (!semantics) {
        setFormError('Enter color semantics.');
        return;
      }
      if (
        highlightColors.some((item) =>
          item.color === color && item.id !== editingId,
        )
      ) {
        setFormError('That color already exists.');
        return;
      }

      setBusyId(editingId ?? color);
      setFormError(null);
      try {
        await onSaveHighlightColor({ id: editingId ?? undefined, color, semantics });
        resetDraft();
      } catch (error) {
        setFormError(error instanceof Error ? error.message : 'Unable to save color.');
      } finally {
        setBusyId(null);
      }
    }

    async function deleteColor(id: string) {
      if (deleteDisabled) return;

      setBusyId(id);
      setFormError(null);
      try {
        await onDeleteHighlightColor(id);
        if (editingId === id) resetDraft();
      } catch (error) {
        setFormError(error instanceof Error ? error.message : 'Unable to delete color.');
      } finally {
        setBusyId(null);
      }
    }

    return (
      <>
        <button
          type="button"
          className="dashboard-settings-scrim"
          aria-label="Close settings"
          onClick={onClose}
        />
        <div
          ref={ref}
          className="dashboard-settings-window"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dashboard-settings-title"
        >
          <header className="dashboard-settings-window-header">
            <div>
              <h2 id="dashboard-settings-title" className="dashboard-settings-window-title">Settings</h2>
              <p className="dashboard-settings-window-subtitle">Dashboard</p>
            </div>
            <button
              type="button"
              className="dashboard-icon-button dashboard-settings-close"
              onClick={onClose}
              aria-label="Close settings"
              title="Close"
            >
              <FiX aria-hidden="true" />
            </button>
          </header>

          <section className="dashboard-settings-account" aria-label="Account">
            <div className="dashboard-settings-user">
              <FiUser aria-hidden="true" />
              <span>
                <span className="dashboard-settings-label">Signed in</span>
                <span className="dashboard-settings-value">{accountLabel}</span>
              </span>
            </div>
            <button
              type="button"
              className="dashboard-sign-out dashboard-settings-logout"
              onClick={onSignOut}
              disabled={signingOut}
            >
              <FiLogOut aria-hidden="true" />
              <span>{signingOut ? "Logging out" : "Logout"}</span>
            </button>
            {signOutError && (
              <p className="dashboard-sign-out-error dashboard-settings-error" role="alert">
                {signOutError}
              </p>
            )}
          </section>

          <section className="dashboard-settings-colors" aria-labelledby="dashboard-settings-colors-title">
            <div className="dashboard-settings-section-heading">
              <h3 id="dashboard-settings-colors-title">Highlight colors</h3>
              <span>{highlightColors.length}</span>
            </div>

            <div className="dashboard-settings-color-list" aria-busy={highlightColorsLoading}>
              {highlightColorsLoading ? (
                <p className="dashboard-settings-muted">Loading colors...</p>
              ) : highlightColors.length === 0 ? (
                <p className="dashboard-settings-muted">No colors saved.</p>
              ) : (
                highlightColors.map((color) => (
                  <div key={color.id} className="dashboard-settings-color-row">
                    <span
                      className="dashboard-settings-color-swatch"
                      style={{ backgroundColor: color.color }}
                      aria-hidden="true"
                    />
                    <span className="dashboard-settings-color-copy">
                      <span className="dashboard-settings-color-name">{color.semantics}</span>
                      <span className="dashboard-settings-color-hex">{color.color}</span>
                    </span>
                    <button
                      type="button"
                      className="dashboard-icon-button dashboard-settings-row-action"
                      onClick={() => editColor(color)}
                      disabled={busyId !== null}
                      aria-label={`Edit ${color.semantics}`}
                      title="Edit"
                    >
                      <FiEdit2 aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="dashboard-icon-button dashboard-settings-row-action"
                      onClick={() => void deleteColor(color.id)}
                      disabled={deleteDisabled}
                      aria-label={`Delete ${color.semantics}`}
                      title={highlightColors.length <= 1 ? 'Keep at least one color' : 'Delete'}
                    >
                      <FiTrash2 aria-hidden="true" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <form className="dashboard-settings-color-form" onSubmit={(event) => void submitColor(event)}>
              <div className="dashboard-settings-color-fields">
                <label className="dashboard-settings-field dashboard-settings-color-field">
                  <span>Color</span>
                  <span className="dashboard-settings-hex-row">
                    <input
                      type="color"
                      className="dashboard-settings-native-color"
                      value={previewColor}
                      onChange={(event) => setDraftColor(event.target.value)}
                      aria-label="Pick highlight color"
                    />
                    <input
                      className="dashboard-input dashboard-settings-hex-input"
                      value={draftColor}
                      onChange={(event) => setDraftColor(event.target.value)}
                      onBlur={() => {
                        if (normalizedDraftColor) setDraftColor(normalizedDraftColor);
                      }}
                      placeholder="#87ceeb"
                      spellCheck={false}
                      aria-invalid={normalizedDraftColor === null}
                    />
                  </span>
                </label>

                <label className="dashboard-settings-field">
                  <span>Semantics</span>
                  <input
                    className="dashboard-input dashboard-settings-text-input"
                    value={draftSemantics}
                    onChange={(event) => setDraftSemantics(event.target.value)}
                    placeholder="Reference"
                  />
                </label>
              </div>

              {(formError || highlightColorError) && (
                <p className="dashboard-settings-error" role="alert">
                  {formError || highlightColorError}
                </p>
              )}

              <div className="dashboard-settings-actions">
                {isEditing && (
                  <button
                    type="button"
                    className="dashboard-button dashboard-button-secondary"
                    onClick={resetDraft}
                    disabled={busyId !== null}
                  >
                    <FiX aria-hidden="true" />
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  className="dashboard-button dashboard-button-primary"
                  disabled={busyId !== null}
                >
                  {isEditing ? <FiCheck aria-hidden="true" /> : <FiPlus aria-hidden="true" />}
                  {busyId !== null ? 'Saving' : isEditing ? 'Save color' : 'Add color'}
                </button>
              </div>
            </form>
          </section>
        </div>
      </>
    );
  },
);

type LibraryEmptyStateProps = Pick<
  PageLibraryProps,
  "searchQuery" | "loading" | "onClearFilters"
> & {
  hasActiveFilters: boolean;
};

function LibraryEmptyState({
  searchQuery,
  hasActiveFilters,
  onClearFilters,
  loading,
}: LibraryEmptyStateProps) {
  const { icon, title, description } = loading
    ? { icon: <FiClock />, title: "Loading annotated pages", description: null }
    : hasActiveFilters
      ? {
        icon: <FiSearch />,
        title: "Nothing matches",
        description: searchQuery.trim()
          ? `No page, highlight, or note matches "${searchQuery.trim()}" with the current filters.`
          : "No pages match the active filters.",
      }
      : { icon: <FiFileText />, title: "No annotated pages yet", description: "Paste a URL above to begin annotating." };

  return (
    <section className="dashboard-empty" aria-busy={loading}>
      <div className="dashboard-empty-card">
        <div className="dashboard-empty-visual" aria-hidden="true">
          {icon}
        </div>
        <h2 className="dashboard-empty-title">{title}</h2>
        {description && <p className="dashboard-empty-description">{description}</p>}
        {!loading && hasActiveFilters && (
          <div className="dashboard-empty-actions">
            <button
              type="button"
              className="dashboard-button dashboard-button-secondary"
              onClick={onClearFilters}
            >
              <FiX aria-hidden="true" />
              Clear filters
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
