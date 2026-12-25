import { GENRE_MAP, type WatchlistFilm } from '../letterboxd/letterboxd.client.js';
import { findMemberById, holdsLetterboxd, type Member } from '../../db/repositories/user.repository.js';
import {
  addWatchedFilm,
  deleteFilmsNotSyncedSince,
  deleteLibrariesUnreadSince,
  markLibraryRead,
  deleteWatchedFilm,
  findNextReconciliation,
  findLibraryState,
  findNextFullLoad,
  findWatchedFilms,
  saveLibraryState,
  saveWatchedFilms,
  setWatchedRating,
  type LibraryFilm,
  type LibraryState,
} from '../../db/repositories/watched-library.repository.js';
import { createClientForUser, SessionExpiredError } from '../stremio/user-client.service.js';
import { runCatchUpReadingStep } from '../traktboxd/catch-up-reading.js';
import { catchUpWriteDue, runCatchUpWriteStep } from '../traktboxd/catch-up-run.js';
import {
  buildPosterUrl,
  cacheFilmMapping,
  getPosterUrl,
  transformToStremioMeta,
  type StremioMeta,
} from '../stremio/catalog.service.js';
import { createChildLogger } from '../../lib/logger.js';
import { optionalUpstream } from '../../lib/retry.js';
import { shuffleArray } from '../stremio/catalog/catalog-filter.js';

const logger = createChildLogger('watched-library');

const HEAD_SYNC_INTERVAL_MS = 30 * 60_000;
const SYNC_IF_READ_WITHIN_MS = 7 * 24 * 60 * 60_000;
/** Deeper is the Full Load's job. */
const HEAD_SYNC_MAX_PAGES = 5;

interface WatchedRelationship {
  whenWatched?: string;
  rating?: number;
}

type WatchedItem = WatchlistFilm & {
  runTime?: number;
  relationships?: Array<{ relationship?: WatchedRelationship }>;
};

function whenWatchedOf(item: WatchedItem): number {
  const when = item.relationships?.[0]?.relationship?.whenWatched;
  return when ? Math.floor(Date.parse(when) / 1000) : 0;
}

async function toLibraryFilm(item: WatchedItem): Promise<LibraryFilm | null> {
  const meta = await transformToStremioMeta(item, false);
  if (!meta) return null;
  cacheFilmMapping(item);
  return {
    id: item.id,
    imdbId: meta.id,
    isSeries: meta.type === 'series',
    name: item.name,
    year: item.releaseYear ?? null,
    runtime: item.runTime ?? null,
    genres: item.genres?.map((g) => g.id) ?? [],
    poster: getPosterUrl(item) ?? null,
    averageRating: item.rating ?? null,
    whenWatched: whenWatchedOf(item),
    rating: item.relationships?.[0]?.relationship?.rating ?? null,
  };
}

type MemberClient = Awaited<ReturnType<typeof createClientForUser>>;

async function fetchWatchedPage(client: MemberClient, user: Member, cursor: string | undefined) {
  const page = await client.getFilms({
    member: user.letterboxd_id,
    memberRelationship: 'Watched',
    sort: 'DateLatestFirst',
    perPage: 100,
    cursor,
  });
  return { items: page.items as WatchedItem[], cursor: page.cursor };
}

async function toLibraryFilms(items: WatchedItem[]): Promise<LibraryFilm[]> {
  return (await Promise.all(items.map(toLibraryFilm))).filter((f): f is LibraryFilm => f !== null);
}

/** Upstream lists films newest Watch Flag first: stop at the first one not newer than the watermark. */
async function headSync(user: Member): Promise<void> {
  const previous = findLibraryState(user.id);
  const watermark = previous?.watermark ?? 0;
  const maxPages = previous ? HEAD_SYNC_MAX_PAGES : 1;
  const client = await createClientForUser(user);

  const added: LibraryFilm[] = [];
  let cursor: string | undefined;
  let pages = 0;
  let reachedKnown = false;
  do {
    pages++;
    const page = await fetchWatchedPage(client, user, cursor);
    const newer = page.items.filter((item) => whenWatchedOf(item) > watermark);
    reachedKnown = newer.length < page.items.length;
    added.push(...(await toLibraryFilms(newer)));
    cursor = page.cursor;
  } while (cursor && !reachedKnown && pages < maxPages);

  // Letterboxd was unlinked while upstream answered: what was read of it is stored for nobody.
  if (!stillLinked(user)) return;
  saveWatchedFilms(user.id, added);
  const now = Date.now();
  // Re-read: a read or the worker may have moved the Full Load or the Reconciliation while upstream answered.
  const latest = findLibraryState(user.id);
  saveLibraryState(user.id, {
    fullCursor: null,
    complete: false,
    lastReadAt: now,
    lastReconciledAt: null,
    reconcileCursor: null,
    reconcileStartedAt: null,
    retryAt: null,
    ...latest,
    watermark: Math.max(latest?.watermark ?? 0, watermark, ...added.map((f) => f.whenWatched)),
    lastHeadSyncAt: now,
    sessionExpired: false,
  });
  logger.info({ userId: user.id, added: added.length, pages }, 'Watched Library head synced');
}

/**
 * Whether the account still holds the Letterboxd account a reading was started for. Every step
 * asks upstream, which takes its time, then stores: once Letterboxd was unlinked meanwhile, or
 * another account linked in its place, nothing of that reading is stored and nothing is said of
 * the library, which is no longer that account's.
 */
const stillLinked = (user: Member): boolean => holdsLetterboxd(user.id, user.letterboxd_id);

/** The head sync under way for each account, with the Letterboxd account it reads. */
const syncsInFlight = new Map<string, { of: string; sync: Promise<void> }>();

function startHeadSync(user: Member): Promise<void> {
  const running = syncsInFlight.get(user.id);
  // One of a Letterboxd account unlinked since is not this one's: it stores nothing, and is not waited on.
  if (running?.of === user.letterboxd_id) return running.sync;
  const sync = headSync(user)
    .catch((err: unknown) => {
      if (err instanceof SessionExpiredError && stillLinked(user)) pauseForExpiredSession(user.id);
      throw err;
    })
    .finally(() => {
      if (syncsInFlight.get(user.id)?.sync === sync) syncsInFlight.delete(user.id);
    });
  syncsInFlight.set(user.id, { of: user.letterboxd_id, sync });
  return sync;
}

export function watchedLibrarySync(userId: string): Promise<void> | undefined {
  return syncsInFlight.get(userId)?.sync.catch(() => undefined);
}

const RETRY_AFTER_FAILURE_MS = 10 * 60_000;

function pauseForExpiredSession(userId: string): void {
  const state = findLibraryState(userId);
  if (!state || state.sessionExpired) return;
  saveLibraryState(userId, { ...state, sessionExpired: true });
  logger.info({ userId }, 'Watched Library paused: session expired');
}

function stepFailed(user: Member, err: unknown, message: string): void {
  // A step of a Letterboxd account unlinked meanwhile: its failure says nothing of the library the account holds now.
  if (!stillLinked(user)) return;
  const userId = user.id;
  if (err instanceof SessionExpiredError) return pauseForExpiredSession(userId);
  logger.warn({ err, userId }, message);
  const state = findLibraryState(userId);
  if (state) saveLibraryState(userId, { ...state, retryAt: Date.now() + RETRY_AFTER_FAILURE_MS });
}

const FULL_LOAD_FROM_TOP = '';

/** Queues the Full Load of an incomplete library, once; the worker paces it. */
function queueFullLoad(userId: string, state: LibraryState): void {
  if (state.complete || state.fullCursor !== null) return;
  saveLibraryState(userId, { ...state, fullCursor: FULL_LOAD_FROM_TOP, lastReadAt: Date.now() });
  logger.info({ userId }, 'Watched Library full load queued');
}

/** Any read, home row included, queues the Full Load of an incomplete library; the worker paces it. */
export async function readWatchedLibrary(user: Member): Promise<{ films: LibraryFilm[]; complete: boolean }> {
  let state = findLibraryState(user.id);
  if (state) markLibraryRead(user.id, Date.now());
  if (state?.sessionExpired) return { films: findWatchedFilms(user.id), complete: state.complete };
  if (!state) {
    await startHeadSync(user);
    state = findLibraryState(user.id);
  } else if (Date.now() - (state.lastHeadSyncAt ?? 0) >= HEAD_SYNC_INTERVAL_MS) {
    startHeadSync(user).catch((err: unknown) =>
      logger.warn({ err, userId: user.id }, 'Watched Library head sync failed'),
    );
  }
  if (state) queueFullLoad(user.id, state);
  return { films: findWatchedFilms(user.id), complete: state?.complete ?? false };
}

/** Unseen asks every few minutes while the member browses: its own head sync waits longer. */
const UNSEEN_HEAD_SYNC_INTERVAL_MS = 6 * 60 * 60_000;

/**
 * Unseen read the member's Watch Flags (esp4ce/unseen-core#17): that counts as a read, so a library
 * read through Unseen alone keeps syncing and is not purged. Never waits on upstream, and every
 * upstream call it starts is optional, the lowest priority. A new library is left to the paced
 * worker's Full Load, which reads from the newest Watch Flag down: no head sync is needed first.
 */
export function keepWatchedLibraryFresh(user: Member): void {
  const now = Date.now();
  const state = findLibraryState(user.id);
  if (!state) {
    saveLibraryState(user.id, {
      watermark: 0,
      fullCursor: FULL_LOAD_FROM_TOP,
      complete: false,
      lastReadAt: now,
      lastHeadSyncAt: now,
      lastReconciledAt: null,
      reconcileCursor: null,
      reconcileStartedAt: null,
      sessionExpired: false,
      retryAt: null,
    });
    logger.info({ userId: user.id }, 'Watched Library full load queued');
    return;
  }
  markLibraryRead(user.id, now);
  if (state.sessionExpired) return;
  queueFullLoad(user.id, state);
  const due = now - (state.lastHeadSyncAt ?? 0) >= UNSEEN_HEAD_SYNC_INTERVAL_MS;
  if (!due || (state.retryAt ?? 0) > now || syncsInFlight.has(user.id)) return;
  optionalUpstream(() => startHeadSync(user)).catch((err: unknown) =>
    stepFailed(user, err, 'Watched Library head sync failed'),
  );
}

export async function runFullLoadStep(): Promise<boolean> {
  const userId = findNextFullLoad(Date.now() - SYNC_IF_READ_WITHIN_MS, Date.now());
  if (!userId) return false;
  const user = findMemberById(userId);
  const state = findLibraryState(userId);
  if (!user || !state || state.fullCursor === null) return false;

  try {
    const page = await optionalUpstream(async () => {
      const client = await createClientForUser(user);
      return fetchWatchedPage(client, user, state.fullCursor || undefined);
    });
    const films = await toLibraryFilms(page.items);
    if (!stillLinked(user)) return false;
    saveWatchedFilms(userId, films);
    const latest = findLibraryState(userId) ?? state;
    saveLibraryState(userId, {
      ...latest,
      watermark: Math.max(latest.watermark, ...films.map((f) => f.whenWatched)),
      fullCursor: page.cursor ?? null,
      complete: !page.cursor,
      ...(!page.cursor && { lastReconciledAt: Date.now() }),
    });
    if (!page.cursor) logger.info({ userId }, 'Watched Library full load complete');
    return true;
  } catch (err) {
    stepFailed(user, err, 'Watched Library full load step failed');
    return false;
  }
}

const RECONCILE_INTERVAL_MS = 7 * 24 * 60 * 60_000;
/** Off-peak: the peak is 19–23 h UTC. */
const RECONCILE_FROM_HOUR_UTC = 3;
const RECONCILE_TO_HOUR_UTC = 15;

/** Films the pass did not stamp since it started were unmarked elsewhere and are dropped. */
export async function runReconciliationStep(): Promise<boolean> {
  const now = Date.now();
  const hour = new Date(now).getUTCHours();
  if (hour < RECONCILE_FROM_HOUR_UTC || hour >= RECONCILE_TO_HOUR_UTC) return false;
  const userId = findNextReconciliation(now, RECONCILE_INTERVAL_MS, now - SYNC_IF_READ_WITHIN_MS);
  if (!userId) return false;
  const user = findMemberById(userId);
  const state = findLibraryState(userId);
  if (!user || !state) return false;
  const startedAt = state.reconcileCursor === null ? now : (state.reconcileStartedAt ?? now);
  const cursor = state.reconcileCursor || undefined;

  try {
    const page = await optionalUpstream(async () => {
      const client = await createClientForUser(user);
      return fetchWatchedPage(client, user, cursor);
    });
    const films = await toLibraryFilms(page.items);
    if (!stillLinked(user)) return false;
    saveWatchedFilms(userId, films);
    const latest = findLibraryState(userId) ?? state;
    if (page.cursor) {
      saveLibraryState(userId, { ...latest, reconcileCursor: page.cursor, reconcileStartedAt: startedAt });
      return true;
    }
    // An empty first page is more likely an upstream fault than an emptied history.
    const removed = !cursor && page.items.length === 0 ? 0 : deleteFilmsNotSyncedSince(userId, startedAt);
    saveLibraryState(userId, { ...latest, reconcileCursor: null, reconcileStartedAt: null, lastReconciledAt: now });
    logger.info({ userId, removed }, 'Watched Library reconciled');
    return true;
  } catch (err) {
    stepFailed(user, err, 'Watched Library reconciliation step failed');
    return false;
  }
}

const PURGE_AFTER_MS = 30 * 24 * 60 * 60_000;
const PURGE_EVERY_MS = 60 * 60_000;

export function purgeUnreadLibraries(): number {
  const purged = deleteLibrariesUnreadSince(Date.now() - PURGE_AFTER_MS);
  if (purged > 0) logger.info({ purged }, 'Unread Watched Libraries purged');
  return purged;
}

const GENRE_NAME_BY_CODE = new Map(Object.entries(GENRE_MAP).map(([name, code]) => [code, name]));

export function toWatchedMeta(film: LibraryFilm, showRatings: boolean): StremioMeta {
  const poster = film.poster ?? undefined;
  return {
    id: film.imdbId,
    type: film.isSeries ? 'series' : 'movie',
    name: film.name,
    poster: showRatings ? buildPosterUrl(poster, film.averageRating ?? undefined) : poster,
    year: film.year ?? undefined,
    genres: film.genres.map((code) => GENRE_NAME_BY_CODE.get(code)).filter((n): n is string => !!n),
    runtime: film.runtime ? `${film.runtime} min` : undefined,
  };
}

/** 12 upstream pages a minute for all members together. */
const FULL_LOAD_TICK_MS = 5_000;

export function startWatchedLibraryWorker(): () => void {
  let inflight: Promise<unknown> | null = null;
  // A Catch-Up preview's reading takes its pages out of the same turns, one turn in two while
  // both have work, so neither is kept waiting by the other and upstream sees no more of them.
  let readingFirst = false;
  const readTurn = () => {
    const [first, second] = readingFirst ? [runCatchUpReadingStep, runFullLoadStep] : [runFullLoadStep, runCatchUpReadingStep];
    readingFirst = !readingFirst;
    return first()
      .then((done) => done || second())
      .then((done) => done || runReconciliationStep());
  };
  // A Catch-Up run is written on the same turns, one turn in two while it has a write to make.
  // With no run to write, every turn is the readings' and the Full Loads', as it ever was.
  let writeTurn = false;
  // Whether a run has a write to make now. A failure to tell is the runs' alone: it costs them
  // this turn, never the readings and the Full Loads theirs, and is said once for as long as it lasts.
  let runsUnreadable = false;
  const writeDue = (): boolean => {
    try {
      const due = catchUpWriteDue();
      runsUnreadable = false;
      return due;
    } catch (err) {
      if (!runsUnreadable) logger.error({ err: err instanceof Error ? err.name : 'unknown' }, 'Catch-Up runs could not be looked at');
      runsUnreadable = true;
      return false;
    }
  };
  const tick = setInterval(() => {
    if (inflight) return;
    writeTurn = !writeTurn && writeDue();
    inflight = (writeTurn ? runCatchUpWriteStep().then((done) => done || readTurn()) : readTurn())
      .catch((err: unknown) => logger.error({ err }, 'Watched Library worker tick crashed'))
      .finally(() => {
        inflight = null;
      });
  }, FULL_LOAD_TICK_MS);
  const purge = setInterval(() => {
    try {
      purgeUnreadLibraries();
    } catch (err) {
      logger.error({ err }, 'Watched Library purge crashed');
    }
  }, PURGE_EVERY_MS);
  return () => {
    clearInterval(tick);
    clearInterval(purge);
  };
}

type Compare = (a: LibraryFilm, b: LibraryFilm) => number;

/** Missing values go last whatever the direction, as upstream does. */
function by(value: (f: LibraryFilm) => number | null, direction: 1 | -1): Compare {
  return (a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x - y) * direction;
  };
}

// localeCompare with options builds a collator per call: 0.7 s for 10,000 films.
const byTitle = new Intl.Collator('en', { sensitivity: 'base' });

const LOCAL_SORTS: Record<string, Compare> = {
  DateLatestFirst: by((f) => f.whenWatched, -1),
  DateEarliestFirst: by((f) => f.whenWatched, 1),
  FilmName: (a, b) => byTitle.compare(a.name, b.name),
  ReleaseDateLatestFirst: by((f) => f.year, -1),
  ReleaseDateEarliestFirst: by((f) => f.year, 1),
  AuthenticatedMemberRatingHighToLow: by((f) => f.rating, -1),
  AuthenticatedMemberRatingLowToHigh: by((f) => f.rating, 1),
  AverageRatingHighToLow: by((f) => f.averageRating, -1),
  AverageRatingLowToHigh: by((f) => f.averageRating, 1),
  FilmDurationShortestFirst: by((f) => f.runtime, 1),
  FilmDurationLongestFirst: by((f) => f.runtime, -1),
};

export function isLocalSort(sort: string | undefined): boolean {
  return sort === undefined || sort === 'Shuffle' || sort in LOCAL_SORTS;
}

export function queryLibrary(
  films: LibraryFilm[],
  query: { sort?: string; includeGenre?: string[]; decade?: number },
): LibraryFilm[] {
  let result = films;
  if (query.includeGenre?.length) {
    const wanted = query.includeGenre;
    result = result.filter((f) => wanted.every((g) => f.genres.includes(g)));
  }
  if (query.decade !== undefined) {
    const from = query.decade;
    result = result.filter((f) => f.year !== null && f.year >= from && f.year < from + 10);
  }
  if (query.sort === 'Shuffle') return shuffleArray(result);
  const compare = query.sort ? LOCAL_SORTS[query.sort] : undefined;
  return compare ? [...result].sort(compare) : result;
}

/** Mirrors a write Stremboxd just made upstream, without calling upstream. */
export function applyWatchFlag(
  userId: string,
  filmId: string,
  change: { watched?: boolean; rating?: number | null },
): void {
  const state = findLibraryState(userId);
  if (!state) return;
  if (change.watched === false) deleteWatchedFilm(userId, filmId);
  if (change.watched === true && !addWatchedFilm(userId, filmId, Math.floor(Date.now() / 1000))) {
    saveLibraryState(userId, { ...state, lastHeadSyncAt: null });
  }
  if (change.rating !== undefined) setWatchedRating(userId, filmId, change.rating);
}
