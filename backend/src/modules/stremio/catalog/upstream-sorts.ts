// The sorts upstream refuses on some catalogs, for the catalog reads and their menus alike.

// Popular is no member's collection and a list's dates are not offered: no date added.
const ADDED_SORTS = new Set(['DateLatestFirst', 'DateEarliestFirst']);
// Popular and Top 250 are read with the app token, which has no member to rate.
const MEMBER_RATING_SORTS = new Set(['AuthenticatedMemberRatingHighToLow', 'AuthenticatedMemberRatingLowToHigh']);

/**
 * The sort to ask upstream for on this catalog: undefined, its own order, when upstream refuses
 * the one asked for there. Manifests installed before the menus dropped it still ask for it.
 */
export function sortUpstreamServes(baseCatalogId: string, sort: string | undefined): string | undefined {
  if (!sort) return sort;
  const global = baseCatalogId === 'letterboxd-popular' || baseCatalogId === 'letterboxd-top250';
  if ((global || baseCatalogId.startsWith('letterboxd-list-')) && ADDED_SORTS.has(sort)) return undefined;
  if (global && MEMBER_RATING_SORTS.has(sort)) return undefined;
  return sort;
}
