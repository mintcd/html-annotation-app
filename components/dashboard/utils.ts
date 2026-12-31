import type {
  DashboardPreferences,
  LibraryGroupBy,
  LibrarySortBy,
  LibraryViewMode,
} from "./types";

const PREFERENCES_STORAGE_KEY = "html-annotation:dashboard-preferences:v1";

const DEFAULT_PREFERENCES: DashboardPreferences = {
  sortBy: "latestUpdate",
  groupBy: "website",
  viewMode: "grid",
  collapsedGroupKeys: [],
};

const VALID_SORT_BY = new Set<LibrarySortBy>([
  "latestUpdate",
  "recentlyAdded",
  "mostHighlights",
  "title",
]);

const VALID_GROUP_BY = new Set<LibraryGroupBy>([
  "website",
  "date",
  "none",
]);

const VALID_VIEW_MODE = new Set<LibraryViewMode>(["list", "grid"]);

export function readDashboardPreferences(): DashboardPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;

  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<Record<keyof DashboardPreferences, unknown>>;
    const sortBy = VALID_SORT_BY.has(parsed.sortBy as LibrarySortBy)
      ? (parsed.sortBy as LibrarySortBy)
      : DEFAULT_PREFERENCES.sortBy;
    const groupBy = VALID_GROUP_BY.has(parsed.groupBy as LibraryGroupBy)
      ? (parsed.groupBy as LibraryGroupBy)
      : DEFAULT_PREFERENCES.groupBy;
    const viewMode = VALID_VIEW_MODE.has(parsed.viewMode as LibraryViewMode)
      ? (parsed.viewMode as LibraryViewMode)
      : DEFAULT_PREFERENCES.viewMode;
    const collapsedGroupKeys = Array.isArray(parsed.collapsedGroupKeys)
      ? Array.from(
        new Set(
          parsed.collapsedGroupKeys.filter(
            (key): key is string => typeof key === "string" && key.length > 0,
          ),
        ),
      )
      : DEFAULT_PREFERENCES.collapsedGroupKeys;
    return { sortBy, groupBy, viewMode, collapsedGroupKeys };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writeDashboardPreferences(preferences: DashboardPreferences): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function toAbsoluteUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    return new URL(trimmed).href;
  } catch {
    try {
      return new URL(`https://${trimmed}`).href;
    } catch {
      return null;
    }
  }
}

export function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently updated";

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatCompactUpdatedAt(value: string, nowMs: number): string {
  const date = new Date(value);
  const timeMs = date.getTime();
  if (Number.isNaN(timeMs)) return "Recent";

  const diffMs = nowMs - timeMs;
  if (diffMs >= 0) {
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 1) return "Just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
  }

  const nowYear = new Date(nowMs).getFullYear();
  if (date.getFullYear() === nowYear) {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(date);
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function getPageLocation(rawUrl: string): { host: string; path: string } {
  try {
    const url = new URL(rawUrl);
    return {
      host: url.hostname.replace(/^www\./, ""),
      path: `${url.pathname}${url.search}` || "/",
    };
  } catch {
    return { host: "Saved page", path: rawUrl };
  }
}
