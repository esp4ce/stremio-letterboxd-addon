import type { BaseCatalogDef } from "./types";

export const ALL_BASE_DEFS: BaseCatalogDef[] = [
  { id: "letterboxd-watchlist", key: "watchlist", label: "Watchlist", description: "Films you want to watch" },
  { id: "letterboxd-diary", key: "diary", label: "Diary", description: "Your recently watched films" },
  { id: "letterboxd-friends", key: "friends", label: "Friends Activity", description: "What your friends are watching" },
  { id: "letterboxd-liked-films", key: "likedFilms", label: "Liked Films", description: "Films you have liked" },
  { id: "letterboxd-watched", key: "watched", label: "Watched", description: "Every film you have watched" },
  { id: "letterboxd-recommended", key: "recommended", label: "Recommended", description: "Films recommended based on your taste" },
  { id: "letterboxd-popular", key: "popular", label: "Popular This Week", description: "Trending films on Letterboxd" },
  { id: "letterboxd-top250", key: "top250", label: "Top 500 Narrative Features", description: "Official Top 500 by Dave" },
];

export const SORT_VARIANT_OPTIONS: Array<{ key: string; label: string; description: string; listsOnly?: boolean }> = [
  // A film added to a list goes to its end: the other catalogs do without.
  { key: 'recently-added', label: 'Recently Added', description: 'Last film added first', listsOnly: true },
  { key: 'shuffle', label: 'Shuffle', description: 'Random order each time' },
  // Replaced by Hide seen: listed only where a member still has it saved (see lib/hide-seen.ts).
  { key: 'not-watched', label: 'Not Watched', description: 'Hide films you\'ve seen' },
  { key: 'popular', label: 'Popular', description: 'Sort by popularity' },
  { key: 'rating', label: 'By Rating', description: 'Sort by average rating' },
];

export const PENCIL_ICON = "M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z";
export const TRASH_PATH = "M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16";

export const CATALOG_KEY_TO_ID: Record<string, string> = {
  watchlist: "letterboxd-watchlist",
  diary: "letterboxd-diary",
  friends: "letterboxd-friends",
  likedFilms: "letterboxd-liked-films",
  watched: "letterboxd-watched",
  recommended: "letterboxd-recommended",
  popular: "letterboxd-popular",
  top250: "letterboxd-top250",
};
