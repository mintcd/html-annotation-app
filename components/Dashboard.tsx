"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  FiLayers,
  FiLock,
  FiLogIn,
  FiUser,
  FiUserPlus,
} from "react-icons/fi";
import ActionDialog from "./ActionDialog";
import { dashboardCss } from "./styles/Dashboard.styles";
import { normalizeUrl, toAnnotatorPath } from "../src/core/utils/url";
import PageDetail from "./dashboard/PageDetail";
import PageLibrary from "./dashboard/PageLibrary";
import type {
  EditingCommentState,
  LibraryGroupBy,
  LibrarySortBy,
  LibraryViewMode,
} from "./dashboard/types";
import {
  readDashboardPreferences,
  toAbsoluteUrl,
  writeDashboardPreferences,
} from "./dashboard/utils";
import { useDatabase, useLiveQuery, useSyncStatus } from "../lib/sync";
import {
  annotationFromRow,
  normalizeHexColor,
  originForUrl,
  pageFromRow,
  pageNoteFromRow,
  selectLatestPageNote,
  websiteFromRow,
  type HighlightColorInput,
} from "../src/core/domain/records";
import {
  buildPageDeletePlan,
  composeLibraryPages,
  filterLibraryPagesWithOptions,
  groupLibraryPages,
  indexPagesByNormalizedUrl,
  type LibraryPageSummary,
  type SiteMetadataEntry,
} from "../src/core/domain/library";
import { useAuthSession } from "../src/sync/AuthSyncProvider";
import { useHighlightColors } from "../src/sync/useHighlightColors";
import {
  deleteAnnotation as deleteAnnotationRecord,
  deleteHighlightColor as deleteHighlightColorRecord,
  deletePageAtomically,
  deletePageNote,
  ensurePage,
  ensureWebsiteAvailableForRoute,
  findWebsiteByOrigin,
  getOrCreateWebsite,
  syncTimestamp,
  updateAnnotation,
  updatePageTitle,
  updateWebsiteTitle,
  upsertHighlightColor,
  upsertPageNote,
  type AppDatabase,
} from "../src/sync/syncWrites";
import {
  deleteFrameBundle,
  ensureFrameCacheReady,
  listOfflineFrameIds,
  removeFrameOffline,
  saveFrameOffline,
  stableFrameId,
  subscribeOfflineStatus,
} from "../src/browser/frameCacheClient";
import {
  annotatorRouteUrlForPage,
  scopedFrameUrlForPage,
} from "../src/core/frame/cacheScope";

type WebsiteMetadataResponse = {
  title?: unknown;
  logoUrl?: unknown;
};

async function navigateToPage(
  rawUrl: string,
  db: AppDatabase,
  triggerSync: () => Promise<unknown>,
): Promise<void> {
  const absoluteUrl = toAbsoluteUrl(rawUrl);
  if (!absoluteUrl) throw new Error("Please enter a valid URL");

  const sourceUrl = new URL(absoluteUrl);
  const website = await getOrCreateWebsite(db, sourceUrl.origin);
  await ensureWebsiteAvailableForRoute(website, triggerSync);
  window.location.href = toAnnotatorPath(website.id, absoluteUrl);
}

export default function Dashboard() {
  const auth = useAuthSession();

  if (!auth.sessionReady) {
    return <DashboardSessionLoading />;
  }

  if (!auth.session.authenticated) {
    return <AuthDashboard refreshSession={auth.refreshSession} />;
  }

  return <AuthenticatedDashboard />;
}

function DashboardSessionLoading() {
  return (
    <div className="dashboard-shell dashboard-auth-shell">
      <style>{dashboardCss}</style>
      <main className="dashboard-auth-main">
        <section className="dashboard-auth-panel" aria-busy="true">
          <div className="dashboard-auth-brand">
            <span className="dashboard-brand-mark" aria-hidden="true">
              <FiLayers />
            </span>
            <div>
              <h1 className="dashboard-auth-title">Annotation Studio</h1>
              <p className="dashboard-auth-subtitle">Opening session</p>
            </div>
          </div>
          <p className="dashboard-auth-status">Loading...</p>
        </section>
      </main>
    </div>
  );
}

function AuthDashboard({
  refreshSession,
}: {
  readonly refreshSession: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setAuthError(null);

    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ username, password }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: unknown };
      if (!response.ok) {
        throw new Error(
          typeof body.error === "string"
            ? body.error
            : `Authentication failed with HTTP ${response.status}`,
        );
      }
      await refreshSession();
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="dashboard-shell dashboard-auth-shell">
      <style>{dashboardCss}</style>
      <main className="dashboard-auth-main">
        <section className="dashboard-auth-panel">
          <div className="dashboard-auth-brand">
            <span className="dashboard-brand-mark" aria-hidden="true">
              <FiLayers />
            </span>
            <div>
              <h1 className="dashboard-auth-title">Annotation Studio</h1>
              <p className="dashboard-auth-subtitle">Account</p>
            </div>
          </div>

          <div className="dashboard-auth-tabs" role="tablist" aria-label="Account mode">
            <button
              type="button"
              className={`dashboard-auth-tab${mode === "login" ? " is-selected" : ""}`}
              onClick={() => {
                setMode("login");
                setAuthError(null);
              }}
              aria-selected={mode === "login"}
              role="tab"
            >
              <FiLogIn aria-hidden="true" />
              Login
            </button>
            <button
              type="button"
              className={`dashboard-auth-tab${mode === "signup" ? " is-selected" : ""}`}
              onClick={() => {
                setMode("signup");
                setAuthError(null);
              }}
              aria-selected={mode === "signup"}
              role="tab"
            >
              <FiUserPlus aria-hidden="true" />
              Sign up
            </button>
          </div>

          <form className="dashboard-auth-form" onSubmit={submitAuth}>
            <label className="dashboard-auth-field">
              <span>Username</span>
              <span className="dashboard-auth-input-row">
                <FiUser aria-hidden="true" />
                <input
                  className="dashboard-input"
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  required
                />
              </span>
            </label>

            <label className="dashboard-auth-field">
              <span>Password</span>
              <span className="dashboard-auth-input-row">
                <FiLock aria-hidden="true" />
                <input
                  className="dashboard-input"
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </span>
            </label>

            {authError && (
              <p className="dashboard-auth-error" role="alert">
                {authError}
              </p>
            )}

            <button
              type="submit"
              className="dashboard-button dashboard-button-primary"
              disabled={submitting}
            >
              {mode === "login" ? <FiLogIn aria-hidden="true" /> : <FiUserPlus aria-hidden="true" />}
              {submitting ? "Working..." : mode === "login" ? "Login" : "Create account"}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}

function AuthenticatedDashboard() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [initialPreferences] = useState(() => readDashboardPreferences());
  const [sortBy, setSortBy] = useState<LibrarySortBy>(initialPreferences.sortBy);
  const [groupBy, setGroupBy] = useState<LibraryGroupBy>(initialPreferences.groupBy);
  const [viewMode, setViewMode] = useState<LibraryViewMode>(initialPreferences.viewMode);
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<string[]>(
    () => [...initialPreferences.collapsedGroupKeys],
  );
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [hasNoteOnly, setHasNoteOnly] = useState(false);
  const [selectedColorIds, setSelectedColorIds] = useState<string[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const collapsedGroups = useMemo(() => new Set(collapsedGroupKeys), [collapsedGroupKeys]);

  const toggleGroupCollapsed = (groupKey: string) => {
    setCollapsedGroupKeys((previous) =>
      previous.includes(groupKey)
        ? previous.filter((key) => key !== groupKey)
        : [...previous, groupKey],
    );
  };

  useEffect(() => {
    writeDashboardPreferences({ sortBy, groupBy, viewMode, collapsedGroupKeys });
  }, [collapsedGroupKeys, groupBy, sortBy, viewMode]);

  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const auth = useAuthSession();
  const db = useDatabase();
  const syncStatusHook = useSyncStatus();
  const pagesQuery = useLiveQuery((q) => q.from("Page").select(), { syncOnMount: true });
  const annotationsQuery = useLiveQuery((q) => q.from("Annotation").select());
  const pageNotesQuery = useLiveQuery((q) => q.from("PageNote").select());
  const websitesQuery = useLiveQuery((q) => q.from("Website").select());
  const highlightColors = useHighlightColors();

  const [siteMetadataByOrigin, setSiteMetadataByOrigin] = useState<Record<string, SiteMetadataEntry>>({});
  const metadataOriginsRef = useRef<Set<string>>(new Set());
  const [offlineFrameIds, setOfflineFrameIds] = useState<ReadonlySet<string>>(() => new Set());
  const [togglingOfflineUrls, setTogglingOfflineUrls] = useState<ReadonlySet<string>>(() => new Set());

  const pages = useMemo(() => pagesQuery.rows.map(pageFromRow), [pagesQuery.rows]);
  const annotations = useMemo(() => annotationsQuery.rows.map(annotationFromRow), [annotationsQuery.rows]);
  const pageNotes = useMemo(() => pageNotesQuery.rows.map(pageNoteFromRow), [pageNotesQuery.rows]);
  const websites = useMemo(() => websitesQuery.rows.map(websiteFromRow), [websitesQuery.rows]);

  useEffect(() => {
    void ensureFrameCacheReady();
  }, []);

  useEffect(() => {
    let active = true;
    const refreshOfflineIds = () => {
      void listOfflineFrameIds().then((ids) => {
        if (active) setOfflineFrameIds(ids);
      });
    };

    refreshOfflineIds();
    const unsubscribe = subscribeOfflineStatus(refreshOfflineIds);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [auth.session.userId]);

  useEffect(() => {
    for (const website of websites) {
      const origin = originForUrl(website.origin);
      if (!origin || metadataOriginsRef.current.has(origin)) continue;

      metadataOriginsRef.current.add(origin);
      void fetchWebsiteMetadata(origin)
        .then(async (metadata) => {
          setSiteMetadataByOrigin((previous) => ({
            ...previous,
            [origin]: metadata,
          }));

          const fetchedTitle = metadata.title?.trim();
          const currentTitle = website.title?.trim();
          if (!fetchedTitle || currentTitle) return;

          try {
            await updateWebsiteTitle(db, website.id, fetchedTitle);
          } catch (error) {
            console.warn("Failed to save fetched website title", error);
          }
        })
        .catch((error) => {
          console.debug("Failed to fetch website metadata", error);
          setSiteMetadataByOrigin((previous) => ({
            ...previous,
            [origin]: {},
          }));
        });
    }
  }, [db, websites]);

  const annotationPages = useMemo<LibraryPageSummary[]>(
    () =>
      composeLibraryPages({
        pages,
        annotations,
        pageNotes,
        websites,
        siteMetadataByOrigin,
        logoProxyUrl: websiteLogoSrc,
      }),
    [annotations, pageNotes, pages, siteMetadataByOrigin, websites],
  );

  const dataError =
    pagesQuery.error?.message
    || annotationsQuery.error?.message
    || pageNotesQuery.error?.message
    || websitesQuery.error?.message
    || highlightColors.error;

  const [deletingPages, setDeletingPages] = useState<Set<string>>(new Set());
  const [editingComment, setEditingComment] = useState<EditingCommentState | null>(null);
  const [deletePagePrompt, setDeletePagePrompt] = useState<{
    pageUrl: string;
    filename: string;
  } | null>(null);
  const [deleteAnnotationPrompt, setDeleteAnnotationPrompt] = useState<{
    pageUrl: string;
    annotationId: string;
  } | null>(null);
  const [enterUrl, setEnterUrl] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (selectedUrl) setSelectedUrl(null);
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    };

    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [selectedUrl]);

  const websitesByOrigin = useMemo(() => {
    const map = new Map<string, Website>();
    for (const website of websites) {
      const origin = originForUrl(website.origin);
      if (origin && !map.has(origin)) map.set(origin, website);
    }
    return map;
  }, [websites]);

  const offlinePageUrls = useMemo(() => {
    const urls = new Set<string>();
    if (offlineFrameIds.size === 0) return urls;

    const appOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
    for (const page of pages) {
      const origin = originForUrl(page.url);
      const website = (page.website_id ? websites.find((item) => item.id === page.website_id) : undefined)
        ?? (origin ? websitesByOrigin.get(origin) : undefined);
      if (!website) continue;

      const frameUrl = scopedFrameUrlForPage(website.id, page.url, auth.session.userId, appOrigin);
      if (offlineFrameIds.has(stableFrameId(frameUrl))) {
        urls.add(normalizeUrl(page.url));
      }
    }
    return urls;
  }, [auth.session.userId, offlineFrameIds, pages, websites, websitesByOrigin]);

  const activeColorIds = useMemo(() => {
    if (selectedColorIds.length === 0) return selectedColorIds;
    const validIds = new Set(highlightColors.data.map((entry) => entry.id));
    return selectedColorIds.filter((id) => validIds.has(id));
  }, [highlightColors.data, selectedColorIds]);

  const pagesByUrl = useMemo(
    () => indexPagesByNormalizedUrl(annotationPages),
    [annotationPages],
  );
  const filteredPages = useMemo(
    () =>
      filterLibraryPagesWithOptions(annotationPages, {
        searchQuery,
        offlineOnly,
        hasNoteOnly,
        colorIds: activeColorIds,
        offlinePageUrls,
      }),
    [activeColorIds, annotationPages, hasNoteOnly, offlineOnly, offlinePageUrls, searchQuery],
  );
  const groupedPages = useMemo(
    () => groupLibraryPages(filteredPages, groupBy, sortBy, nowMs),
    [filteredPages, groupBy, nowMs, sortBy],
  );

  function toggleColorFilter(colorId: string) {
    setSelectedColorIds((previous) =>
      previous.includes(colorId)
        ? previous.filter((id) => id !== colorId)
        : [...previous, colorId],
    );
  }

  function clearFilters() {
    setSearchQuery("");
    setOfflineOnly(false);
    setHasNoteOnly(false);
    setSelectedColorIds([]);
  }

  const selectedPage = selectedUrl ? pagesByUrl[selectedUrl] ?? null : null;
  const totalAnnotations = annotationPages.reduce(
    (sum, page) => sum + page.annotations.length,
    0,
  );
  const totalUrls = annotationPages.length;
  const syncStatus = !syncStatusHook.ready ? "opening" : syncStatusHook.status.state;
  const normalizedSyncStatus = syncStatus.toLowerCase();
  const syncTone = /error|failed|offline/.test(normalizedSyncStatus)
    ? "is-error"
    : /sync|open|load/.test(normalizedSyncStatus)
      ? "is-busy"
      : "";

  function deletePage(pageUrl: string, filename: string) {
    setDeletePagePrompt({ pageUrl, filename });
  }

  async function confirmDeletePage() {
    if (!deletePagePrompt) return;

    const { pageUrl } = deletePagePrompt;
    setDeletePagePrompt(null);

    const pageRow = pages.find((page) => page.url === pageUrl);
    if (!pageRow) return;

    if (selectedUrl === normalizeUrl(pageUrl)) setSelectedUrl(null);
    setDeletingPages((previous) => new Set(previous).add(pageUrl));

    try {
      const plan = buildPageDeletePlan(pageRow.id, annotations, pageNotes);
      await deletePageAtomically(db, plan);

      try {
        const sourceUrl = new URL(pageUrl);
        const website = await findWebsiteByOrigin(db, sourceUrl.origin);
        if (website) {
          await deleteFrameBundle(
            scopedFrameUrlForPage(website.id, pageUrl, auth.session.userId),
            annotatorRouteUrlForPage(website.id, pageUrl),
          );
        }
      } catch (cacheError) {
        console.warn("Failed to remove the saved page bundle", cacheError);
      }
    } catch (error) {
      alert(`Error deleting page: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setDeletingPages((previous) => {
        const next = new Set(previous);
        next.delete(pageUrl);
        return next;
      });
    }
  }

  function deleteAnnotation(pageUrl: string, annotationId: string) {
    setDeleteAnnotationPrompt({ pageUrl, annotationId });
  }

  async function confirmDeleteAnnotation() {
    if (!deleteAnnotationPrompt) return;

    const { pageUrl, annotationId } = deleteAnnotationPrompt;
    setDeleteAnnotationPrompt(null);

    const pageToUpdate = annotationPages.find((page) => page.url === pageUrl);
    const annotationToDelete = pageToUpdate?.annotations.find(
      (annotation) => annotation.id === annotationId,
    );
    if (!pageToUpdate || !annotationToDelete) {
      alert("Annotation not found");
      return;
    }

    try {
      await deleteAnnotationRecord(db, annotationId);
    } catch (error) {
      alert(`Error deleting annotation: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
  }

  function startEditingComment(
    pageUrl: string,
    annotationId: string,
    currentComment = "",
  ) {
    setEditingComment({ pageUrl, annotationId, comment: currentComment });
  }

  function cancelEditingComment() {
    setEditingComment(null);
  }

  async function saveComment() {
    if (!editingComment) return;

    const edit = editingComment;
    setEditingComment(null);

    try {
      await updateAnnotation(db, edit.annotationId, {
        comment: edit.comment.trim() || null,
        updatedAt: syncTimestamp(),
      });
    } catch (error) {
      alert(`Error saving comment: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
  }

  async function savePageTitle(pageUrl: string, title: string) {
    const normalizedPageUrl = normalizeUrl(pageUrl);
    const pageRow = pages.find((page) => normalizeUrl(page.url) === normalizedPageUrl);
    if (!pageRow) throw new Error("Page not found");

    await updatePageTitle(db, pageRow.id, title.trim());
  }

  async function savePageNote(pageUrl: string, content: string) {
    const normalizedPageUrl = normalizeUrl(pageUrl);
    const pageRow = pages.find((page) => normalizeUrl(page.url) === normalizedPageUrl);
    if (!pageRow) throw new Error("Page not found");

    const existingNote = selectLatestPageNote(pageNotes, pageRow.id);

    if (content.trim().length === 0) {
      if (existingNote) {
        await deletePageNote(db, existingNote.id);
      }
      return;
    }

    await upsertPageNote(db, {
      id: existingNote?.id,
      pageId: pageRow.id,
      content,
      format: existingNote?.format,
    });
  }

  async function saveHighlightColor(input: HighlightColorInput) {
    const color = normalizeHexColor(input.color);
    const semantics = input.semantics.trim();
    if (!color) throw new Error("Enter a valid hex color.");
    if (!semantics) throw new Error("Enter color semantics.");

    await upsertHighlightColor(db, { id: input.id, color, semantics });
    await syncStatusHook.sync();
  }

  async function deleteHighlightColor(id: string) {
    if (highlightColors.data.length <= 1) {
      throw new Error("Keep at least one highlight color.");
    }
    await deleteHighlightColorRecord(db, id);
    await syncStatusHook.sync();
  }

  async function togglePageOffline(pageUrl: string) {
    const normalized = normalizeUrl(pageUrl);
    if (togglingOfflineUrls.has(normalized)) return;

    setTogglingOfflineUrls((previous) => new Set(previous).add(normalized));
    try {
      const origin = originForUrl(normalized);
      const pageRow = pages.find((item) => normalizeUrl(item.url) === normalized);
      const website = (pageRow?.website_id ? websites.find((item) => item.id === pageRow.website_id) : undefined)
        ?? (origin ? websitesByOrigin.get(origin) : undefined)
        ?? (origin ? await findWebsiteByOrigin(db, origin) : undefined);

      if (!website) {
        throw new Error("Website metadata is not available for this page yet.");
      }

      const frameUrl = scopedFrameUrlForPage(website.id, normalized, auth.session.userId);
      const routeUrl = annotatorRouteUrlForPage(website.id, normalized);

      if (offlinePageUrls.has(normalized)) {
        await removeFrameOffline({ frameUrl, routeUrl });
      } else {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          throw new Error("Connect to the internet to save this webpage offline.");
        }
        await saveFrameOffline({ frameUrl, routeUrl });
      }
      setOfflineFrameIds(await listOfflineFrameIds());
    } catch (error) {
      alert(
        `Error updating offline availability: ${
          error instanceof Error ? error.message : "Unknown error"
        }`,
      );
    } finally {
      setTogglingOfflineUrls((previous) => {
        const next = new Set(previous);
        next.delete(normalized);
        return next;
      });
    }
  }

  async function saveAndNavigateToPage(rawUrl: string) {
    try {
      const absoluteUrl = toAbsoluteUrl(rawUrl);
      if (!absoluteUrl) throw new Error("Please enter a valid URL");
      const normalized = normalizeUrl(absoluteUrl);

      if (offlinePageUrls.has(normalized)) {
        const sourceUrl = new URL(absoluteUrl);
        const website = await getOrCreateWebsite(db, sourceUrl.origin);
        window.location.href = toAnnotatorPath(website.id, absoluteUrl);
        return;
      }

      await ensurePage(db, normalized, "");
      await navigateToPage(absoluteUrl, db, syncStatusHook.sync);
    } catch (error) {
      alert(`Error opening page: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
  }

  const handleAnnotateSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void saveAndNavigateToPage(enterUrl);
  };

  async function signOut() {
    if (signingOut) return;

    setSigningOut(true);
    setSignOutError(null);

    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      });

      const body = (await response.json().catch(() => ({}))) as { error?: unknown };
      if (!response.ok) {
        throw new Error(
          typeof body.error === "string"
            ? body.error
            : `Logout failed with HTTP ${response.status}`,
        );
      }

      await auth.refreshSession();
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : "Unable to log out");
    } finally {
      setSigningOut(false);
    }
  }

  const libraryQueries = [pagesQuery, annotationsQuery, pageNotesQuery, websitesQuery];
  // A local read can be ready before the first snapshot reaches the partial replica.
  const waitingForSnapshot =
    (syncStatus === "idle" || syncStatus === "syncing")
    && libraryQueries.some((query) => query.status === "ready" && !query.complete);
  const loading =
    !syncStatusHook.ready
    || libraryQueries.some((query) => query.status === "loading")
    || waitingForSnapshot
    || (syncStatus === "syncing" && !syncStatusHook.status.lastSyncedAt)
    || highlightColors.loading;

  useEffect(() => {
    if (selectedUrl && pagesQuery.status === "ready" && annotationsQuery.status === "ready" && !selectedPage) {
      setSelectedUrl(null);
    }
  }, [annotationsQuery.status, pagesQuery.status, selectedPage, selectedUrl]);

  return (
    <div className="dashboard-shell">
      <style>{dashboardCss}</style>

      {dataError && (
        <div className="dashboard-error" role="alert">
          <strong>Local data is unavailable.</strong>{" "}
          {String(dataError)}
        </div>
      )}

      <main className="dashboard-main">
        {selectedPage ? (
          <PageDetail
            page={selectedPage}
            highlightColors={highlightColors.data}
            deleting={deletingPages.has(selectedPage.url)}
            isOffline={offlinePageUrls.has(normalizeUrl(selectedPage.url))}
            offlineBusy={togglingOfflineUrls.has(normalizeUrl(selectedPage.url))}
            editingComment={editingComment}
            onBack={() => setSelectedUrl(null)}
            onOpenAnnotator={(pageUrl) => void saveAndNavigateToPage(pageUrl)}
            onToggleOffline={togglePageOffline}
            onDeletePage={deletePage}
            onSaveTitle={savePageTitle}
            onSavePageNote={savePageNote}
            onDeleteAnnotation={deleteAnnotation}
            onStartEditingComment={startEditingComment}
            onCancelEditingComment={cancelEditingComment}
            onSaveComment={saveComment}
          />
        ) : (
          <PageLibrary
            pages={filteredPages}
            groups={groupedPages}
            totalAnnotations={totalAnnotations}
            totalUrls={totalUrls}
            searchQuery={searchQuery}
            sortBy={sortBy}
            groupBy={groupBy}
            viewMode={viewMode}
            collapsedGroups={collapsedGroups}
            offlineOnly={offlineOnly}
            hasNoteOnly={hasNoteOnly}
            selectedColorIds={activeColorIds}
            nowMs={nowMs}
            loading={loading}
            enterUrl={enterUrl}
            searchInputRef={searchInputRef}
            syncStatus={syncStatus}
            syncTone={syncTone}
            accountLabel={auth.session.username ?? String(auth.session.userId)}
            signingOut={signingOut}
            signOutError={signOutError}
            highlightColors={highlightColors.data}
            highlightColorsLoading={highlightColors.loading}
            highlightColorError={highlightColors.error ?? null}
            offlinePageUrls={offlinePageUrls}
            togglingOfflineUrls={togglingOfflineUrls}
            onAnnotateSubmit={handleAnnotateSubmit}
            onEnterUrlChange={setEnterUrl}
            onSearchQueryChange={setSearchQuery}
            onSortByChange={setSortBy}
            onGroupByChange={setGroupBy}
            onViewModeChange={setViewMode}
            onToggleGroupCollapsed={toggleGroupCollapsed}
            onToggleOfflineOnly={() => setOfflineOnly((value) => !value)}
            onToggleHasNoteOnly={() => setHasNoteOnly((value) => !value)}
            onToggleColorFilter={toggleColorFilter}
            onClearFilters={clearFilters}
            onSignOut={() => void signOut()}
            onSaveHighlightColor={saveHighlightColor}
            onDeleteHighlightColor={deleteHighlightColor}
            onTogglePageOffline={togglePageOffline}
            onSelectPage={(normalizedUrl) => {
              setSelectedUrl(normalizedUrl);
            }}
          />
        )}
      </main>

      {deletePagePrompt && (
        <ActionDialog
          message={`Are you sure you want to delete all annotations for "${deletePagePrompt.pageUrl}"? This action cannot be undone.`}
          actions={[
            { label: "Cancel", action: () => setDeletePagePrompt(null), variant: "secondary" },
            { label: "Delete", action: confirmDeletePage, variant: "destructive" },
          ]}
          onClose={() => setDeletePagePrompt(null)}
        />
      )}

      {deleteAnnotationPrompt && (
        <ActionDialog
          message="Are you sure you want to delete this annotation? This action cannot be undone."
          actions={[
            { label: "Cancel", action: () => setDeleteAnnotationPrompt(null), variant: "secondary" },
            { label: "Delete", action: confirmDeleteAnnotation, variant: "destructive" },
          ]}
          onClose={() => setDeleteAnnotationPrompt(null)}
        />
      )}
    </div>
  );
}

async function fetchWebsiteMetadata(origin: string): Promise<SiteMetadataEntry> {
  const params = new URLSearchParams({ origin });
  const response = await fetch(`/api/website-metadata?${params.toString()}`, {
    cache: "no-store",
    credentials: "same-origin",
    headers: { accept: "application/json" },
  });

  if (!response.ok) {
    return {};
  }

  const body = (await response.json().catch(() => ({}))) as WebsiteMetadataResponse;
  return {
    title: stringValue(body.title),
    logoUrl: stringValue(body.logoUrl),
  };
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function websiteLogoSrc(logoUrl: string): string {
  const params = new URLSearchParams({ url: logoUrl });
  return `/api/website-logo?${params.toString()}`;
}
