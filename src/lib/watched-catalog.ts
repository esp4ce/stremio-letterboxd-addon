import type { UserPreferences } from "../types/preferences";

export type WatchedCatalogControl = { kind: "toggle"; enabled: boolean; next: boolean } | { kind: "blocked" };

/** Locked for non-Supporters whatever was saved: the addon never shows it to them. */
export function watchedCatalogControl(prefs: UserPreferences, access: { entitled: boolean }): WatchedCatalogControl {
  if (!access.entitled) return { kind: "blocked" };
  const enabled = prefs.catalogs.watched !== false;
  return { kind: "toggle", enabled, next: !enabled };
}

export function withWatchedCatalog(prefs: UserPreferences, enabled: boolean): UserPreferences {
  return { ...prefs, catalogs: { ...prefs.catalogs, watched: enabled } };
}

export const WATCHED_BLOCKED_MESSAGE = "The Watched catalog needs a supporter subscription.";
