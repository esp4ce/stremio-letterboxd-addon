import type { AuthenticatedClient, LetterboxdFilm } from '../letterboxd/letterboxd.client.js';
import { UpstreamError } from '../letterboxd/letterboxd.client.js';
import { filmLookupCache } from '../../lib/cache.js';
import { knownLetterboxdId, rememberLetterboxdId } from '../../lib/film-id-map.js';
import { createChildLogger } from '../../lib/logger.js';
import { NoFreeSlotError } from '../../lib/retry.js';
import { cinemetaHasNoSuchFilm, externalIdLookupBreaker, getFullFilmInfoFromCinemeta } from '../stremio/meta.service.js';
import { getImdbId } from '../stremio/catalog.service.js';

const logger = createChildLogger('native-sync-resolver');

const MAX_LINKLESS_LOOKUPS = 3;

/**
 * Cinemeta could not describe the film; worth retrying later, not a verdict on the film.
 * `filmUnknown` tells the one case apart where nothing is left to wait for: upstream answered
 * that it has no film under this id, and Cinemeta that it has none either.
 */
export class ResolverUnavailableError extends Error {
  constructor(readonly filmUnknown = false) {
    super('resolver_unavailable');
    this.name = 'ResolverUnavailableError';
  }
}

/**
 * Strict film resolution for writes to a member's public diary. A candidate is accepted only when
 * its own links carry the requested IMDb id; upstream errors propagate instead of reading as "no film".
 * Unlike the catalog lookup there is no same-year or first-result fallback.
 */
export async function resolveFilmForWrite(
  client: AuthenticatedClient,
  imdbId: string,
): Promise<{ letterboxdFilmId: string } | null> {
  // Both caches are also filled by the fuzzy catalog lookup, so no cached mapping is trusted unverified.
  const verifiedIds = new Set<string>();
  const verifyById = async (id: string) => {
    if (verifiedIds.has(id)) return null;
    verifiedIds.add(id);
    try {
      const film = await client.getFilmByLid(id);
      return getImdbId(film) === imdbId ? { letterboxdFilmId: id } : null;
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404) return null;
      throw err;
    }
  };

  const looked = filmLookupCache.get(imdbId);
  if (looked) {
    const film = looked.film as LetterboxdFilm;
    if (getImdbId(film) === imdbId && film.id === looked.letterboxdFilmId) {
      return { letterboxdFilmId: looked.letterboxdFilmId };
    }
  }

  const mapped = knownLetterboxdId(imdbId);
  if (mapped) {
    const hit = await verifyById(mapped);
    if (hit) return hit;
  }
  if (looked && getImdbId(looked.film as LetterboxdFilm) === null) {
    const hit = await verifyById(looked.letterboxdFilmId);
    if (hit) return hit;
  }
  logger.debug('No cached mapping verified');

  const accept = (film: LetterboxdFilm) => {
    rememberLetterboxdId(imdbId, film.id);
    return { letterboxdFilmId: film.id };
  };

  // Whether upstream was asked for the film by this id, and answered: not while its lookup is left alone.
  let askedById = false;
  if (!externalIdLookupBreaker.isOpen()) {
    askedById = true;
    let external: LetterboxdFilm | null = null;
    try {
      external = await client.getFilmByExternalId(imdbId, 'imdb');
    } catch (err) {
      // Dropped for lack of a slot: the lookup was not made, so the endpoint did not fail.
      if (err instanceof NoFreeSlotError) throw err;
      externalIdLookupBreaker.recordFailure();
      if (!(err instanceof UpstreamError && err.status === 404)) throw err;
    }
    if (external) {
      externalIdLookupBreaker.recordSuccess();
      if (getImdbId(external) === imdbId) return accept(external);
    } else {
      externalIdLookupBreaker.recordFailure();
    }
  }

  const cinemeta = await getFullFilmInfoFromCinemeta(imdbId);
  if (!cinemeta) throw new ResolverUnavailableError(askedById && cinemetaHasNoSuchFilm(imdbId));

  const results = await client.searchFilms(cinemeta.name, { year: cinemeta.year, perPage: 10 });

  const verified = results.items.find((film) => getImdbId(film) === imdbId);
  if (verified) return accept(verified);

  const wantedName = cinemeta.name.toLowerCase();
  const linkless = results.items
    .filter(
      (film) =>
        getImdbId(film) === null &&
        film.name.toLowerCase() === wantedName &&
        (cinemeta.year === undefined || film.releaseYear === cinemeta.year),
    )
    .slice(0, MAX_LINKLESS_LOOKUPS);
  for (const candidate of linkless) {
    const full = await client.getFilmByLid(candidate.id);
    if (getImdbId(full) === imdbId) return accept(full);
  }

  logger.debug('No verified film for requested id');
  return null;
}
