// The sorts upstream refuses on some catalogs, for the catalog reads and their menus alike.

// Popular and Top 500 are offered no sort by date added. A list has its own two, under other names.
const LIST_ADDED_SORTS = new Map([
  ['DateLatestFirst', 'WhenAddedToList'],
  ['DateEarliestFirst', 'WhenAddedToListEarliestFirst'],
]);
// Popular and Top 500 are read with the app token, which has no member to rate.
const MEMBER_RATING_SORTS = new Set(['AuthenticatedMemberRatingHighToLow', 'AuthenticatedMemberRatingLowToHigh']);

/**
 * The sort to ask upstream for on this catalog, under the name it has there: undefined, the
 * catalog's own order, when upstream refuses the one asked for. Manifests installed before the
 * menus dropped it still ask for it.
 */
export function sortUpstreamServes(baseCatalogId: string, sort: string | undefined): string | undefined {
  if (!sort) return sort;
  if (baseCatalogId.startsWith('letterboxd-list-')) return LIST_ADDED_SORTS.get(sort) ?? sort;
  const global = baseCatalogId === 'letterboxd-popular' || baseCatalogId === 'letterboxd-top250';
  if (global && (LIST_ADDED_SORTS.has(sort) || MEMBER_RATING_SORTS.has(sort))) return undefined;
  return sort;
}
