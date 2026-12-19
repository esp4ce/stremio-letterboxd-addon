import { findIdentityOfUser } from '../../db/repositories/identity.repository.js';
import type { Member } from '../../db/repositories/user.repository.js';
import { findWatchedImdbIds } from '../../db/repositories/watched-library.repository.js';
import { getWatchedImdbIds } from '../stremio/user-client.service.js';
import { keepWatchedLibraryFresh } from '../watched-library/watched-library.service.js';
import { readSeenFilms } from './relay-client.js';

/**
 * Hide seen on Stremboxd's own catalogs (ADR 0005, amendment of 2026-12-19): the films the member
 * watched on Letterboxd and those of their Seen Set, asked of the relay through the Stremio and
 * Nuvio accounts linked to their Stremboxd Account (ADR 0006). Kept in memory only, never written
 * to disk nor logged.
 */

/** Catalogs, by base id, that Hide seen is offered on. */
const HIDE_SEEN_CATALOGS = new Set(['letterboxd-watchlist', 'letterboxd-friends', 'letterboxd-popular', 'letterboxd-top250']);
/** The same for catalogs of a list, another member's Watchlist or a contributor. */
const HIDE_SEEN_PREFIXES = ['letterboxd-list-', 'letterboxd-watchlist-', 'letterboxd-contributor-'];

/**
 * Whether Hide seen is offered on a catalog, by its base id. Never on Watched, Diary nor Liked
 * films, whose films are all seen, nor on the recommendations, which leave seen films out already.
 */
export function offersHideSeen(catalogId: string): boolean {
  return HIDE_SEEN_CATALOGS.has(catalogId) || HIDE_SEEN_PREFIXES.some((prefix) => catalogId.startsWith(prefix));
}

/** The Hide seen choices a member's saved preferences keep: those on catalogs that offer it. */
export function keptHideSeen(hideSeen: Record<string, boolean> | undefined): Record<string, boolean> | undefined {
  if (!hideSeen) return undefined;
  return Object.fromEntries(Object.entries(hideSeen).filter(([catalogId]) => offersHideSeen(catalogId)));
}

/** How long a member's seen films are served before the relay is asked again. */
const FRESH_FOR_MS = 60_000;
/** Most members kept; the one read longest ago is dropped first. */
const MAX_ENTRIES = 5_000;

interface Entry {
  films: ReadonlySet<string>;
  fetchedAt: number;
}

const entries = new Map<string, Entry>();
/** The read under way for each member: one at a time, however many pages wait on it. */
const inFlight = new Map<string, Promise<ReadonlySet<string> | null>>();

/** Asks the relay; null when it cannot tell or the member has neither Stremio nor Nuvio linked. Never throws. */
async function ask(userId: string): Promise<ReadonlySet<string> | null> {
  const startedAt = Date.now();
  try {
    const stremio = findIdentityOfUser(userId, 'stremio');
    const nuvio = findIdentityOfUser(userId, 'nuvio');
    if (!stremio && !nuvio) return null;
    const films = new Set(
      await readSeenFilms({
        ...(stremio && { stremioUserId: stremio.providerUserId }),
        ...(nuvio && { nuvioUserId: nuvio.providerUserId }),
      }),
    );
    entries.delete(userId);
    entries.set(userId, { films, fetchedAt: startedAt });
    if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
    return films;
  } catch {
    // Fail open: what was known stays, and the next page asks again.
    return null;
  }
}

function refresh(userId: string): Promise<ReadonlySet<string> | null> {
  let read = inFlight.get(userId);
  if (!read) {
    read = ask(userId).finally(() => inFlight.delete(userId));
    inFlight.set(userId, read);
  }
  return read;
}

/**
 * The films of the member's Seen Set as IMDb ids, or null when they are not known: the page then
 * goes out unfiltered. Never throws. With nothing in memory it waits on the relay (1 s at most);
 * past 60 s it answers with what it knew and asks the relay again in the background.
 */
export async function seenFilmsOf(userId: string): Promise<ReadonlySet<string> | null> {
  const entry = entries.get(userId);
  if (!entry) return refresh(userId);
  if (Date.now() - entry.fetchedAt >= FRESH_FOR_MS) void refresh(userId);
  return entry.films;
}

/**
 * The films the member watched on Letterboxd as their Watched Library stores them, as Unseen's
 * Letterboxd Seen Source reads them: never an upstream call on the way, the library kept fresh at
 * the lowest priority (a new one queued for the paced Full Load). None until it is loaded.
 */
function storedWatchedFilms(user: Member): string[] {
  try {
    if (!findIdentityOfUser(user.id, 'letterboxd')) return [];
    keepWatchedLibraryFresh(user);
    return findWatchedImdbIds(user.id).movies;
  } catch {
    return [];
  }
}

/**
 * The films a member has seen, as IMDb ids, for Hide seen and "Not Watched" alike: those they
 * watched on Letterboxd and those of their Seen Set. Hide seen reads the stored Watched Library
 * and fails open. Only `strict`, for "Not Watched", reads upstream as it always did and lets a
 * Letterboxd error through, so that an expired session still asks the member to reconnect.
 */
export async function filmsSeenBy(user: Member, { strict = false } = {}): Promise<ReadonlySet<string>> {
  const [letterboxd, seenSet] = await Promise.all([
    strict ? getWatchedImdbIds(user) : storedWatchedFilms(user),
    seenFilmsOf(user.id),
  ]);
  return new Set([...letterboxd, ...(seenSet ?? [])]);
}
