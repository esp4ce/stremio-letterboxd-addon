import type { UserPreferences } from "../types/preferences";

/** Catalogs, by base id, that Hide seen is offered on: the backend keeps the same list. */
const HIDE_SEEN_CATALOGS = new Set(["letterboxd-watchlist", "letterboxd-friends", "letterboxd-popular", "letterboxd-top250"]);
/** The same for catalogs of a list, another member's Watchlist or a contributor. */
const HIDE_SEEN_PREFIXES = ["letterboxd-list-", "letterboxd-watchlist-", "letterboxd-contributor-"];

/**
 * Whether Hide seen is offered on a catalog. Never on Watched, Diary nor Liked films, whose films
 * are all seen, nor on the recommendations, which leave seen films out already.
 */
export function offersHideSeen(catalogId: string): boolean {
  return HIDE_SEEN_CATALOGS.has(catalogId) || HIDE_SEEN_PREFIXES.some((prefix) => catalogId.startsWith(prefix));
}

/** Not Watched, which Hide seen replaced: listed only on a catalog that still has it, to turn it off. */
const NOT_WATCHED = "not-watched";

/** What a catalog's menu lists. */
export interface CatalogMenu<T> {
  /** Its sort variants, each adding a catalog of its own. */
  variants: T[];
  /** Hide seen, on or off, where it is offered; null elsewhere. */
  hideSeen: boolean | null;
}

/**
 * A catalog's menu, from the sort variant options, those saved on it and the member's preferences
 * (null in public mode, which has no account to tell seen films by).
 */
export function catalogMenu<T extends { key: string; listsOnly?: boolean }>(
  catalogId: string,
  { options, saved, sortable, prefs }: { options: T[]; saved: string[]; sortable: boolean; prefs: UserPreferences | null },
): CatalogMenu<T> {
  return {
    variants: sortable
      ? options.filter(
          (o) => (o.key !== NOT_WATCHED || saved.includes(NOT_WATCHED)) && (!o.listsOnly || catalogId.startsWith("letterboxd-list-")),
        )
      : [],
    hideSeen: prefs && offersHideSeen(catalogId) ? prefs.hideSeen?.[catalogId] === true : null,
  };
}

/** The preferences with a catalog's Hide seen choice saved; a catalog turned off is forgotten. */
export function withHideSeen(prefs: UserPreferences, catalogId: string, enabled: boolean): UserPreferences {
  const hideSeen = { ...prefs.hideSeen };
  if (enabled) hideSeen[catalogId] = true;
  else delete hideSeen[catalogId];
  return { ...prefs, hideSeen: Object.keys(hideSeen).length > 0 ? hideSeen : undefined };
}
