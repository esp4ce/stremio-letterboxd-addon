import type { UserPreferences } from "../types/preferences";
import type { PerPlayer } from "./player-sync";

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

export type HideSeenControl = { kind: "toggle"; enabled: boolean } | { kind: "link" };

/**
 * The Hide seen switch of a catalog. It reads the Seen Sets of the Stremio and Nuvio accounts
 * linked to the Stremboxd Account: with neither, it sends the member to link one instead.
 */
export function hideSeenControl(prefs: UserPreferences, catalogId: string, onAccount: PerPlayer): HideSeenControl {
  if (!onAccount.stremio && !onAccount.nuvio) return { kind: "link" };
  return { kind: "toggle", enabled: prefs.hideSeen?.[catalogId] === true };
}

/** The preferences with a catalog's Hide seen choice saved; a catalog turned off is forgotten. */
export function withHideSeen(prefs: UserPreferences, catalogId: string, enabled: boolean): UserPreferences {
  const hideSeen = { ...prefs.hideSeen };
  if (enabled) hideSeen[catalogId] = true;
  else delete hideSeen[catalogId];
  return { ...prefs, hideSeen: Object.keys(hideSeen).length > 0 ? hideSeen : undefined };
}

/** Shown, with the Accounts tab, when a member without Stremio nor Nuvio linked turns Hide seen on. */
export const HIDE_SEEN_LINK_MESSAGE = "To hide the films you've seen, link Stremio or Nuvio to your account first.";
