import { randomUUID } from 'node:crypto';
import { findMemberById, type Member } from '../../db/repositories/user.repository.js';
import { findAnyMappedImdbId } from '../../db/repositories/film-mapping.repository.js';
import { knownLetterboxdId, rememberLetterboxdId } from '../../lib/film-id-map.js';
import { withoutClientLogs } from '../../lib/catalog-client-setup.js';
import { NoFreeSlotError, optionalUpstream } from '../../lib/retry.js';
import { getImdbId } from '../stremio/catalog.service.js';
import { createClientForUser, SessionExpiredError } from '../stremio/user-client.service.js';
import { MAX_EXTERNAL_IDS_PER_LOOKUP, UpstreamError } from '../letterboxd/letterboxd.client.js';
import { createChildLogger } from '../../lib/logger.js';
import { writtenTraktRatings } from '../../db/repositories/traktboxd-rating.repository.js';
import { decideRating } from './rating-decision.js';

const logger = createChildLogger('traktboxd-catch-up-reading');

/**
 * A reading of what Letterboxd holds for a member about the films the Traktboxd service asks
 * about, before a Catch-Up preview. It lives in memory only: nothing of the member is stored, and
 * it is gone with the process; only which films Letterboxd has, as its lookups found, is kept. The background worker reads it one upstream page at a time, on the turns
 * it shares with the Full Loads, so it never passes ahead of a member's requests.
 */
interface Reading {
  id: string;
  userId: string;
  /** The Letterboxd account being read: the member's when the reading was asked for. */
  letterboxdId: string;
  /** The films asked about, in the order asked. */
  asked: Set<string>;
  /** What is known so far of each film asked about; a film not met yet has no entry. */
  films: Map<string, { diaryDates: Set<string>; watched: boolean; rating?: number }>;
  /**
   * The Trakt ratings sent with the films, on Trakt's scale, by film: the member turned on the
   * writing of their Trakt ratings. Null when none came: nothing is then read or said of Ratings.
   */
  ratings: Map<string, number> | null;
  /**
   * What is being read: the member's diary, then the films they flagged watched, then, as many as
   * one read takes at a time, the films asked about that neither named, to tell those Letterboxd
   * does not have.
   */
  phase: 'diary' | 'watched' | 'films' | 'done' | 'failed';
  /** Why the reading failed, once it has. */
  failure?: CatchUpReadingFailure;
  /** The next page of what is being read; undefined at its top. */
  cursor: string | undefined;
  /** The films still to look up, and those Letterboxd answered it does not have. */
  toLookUp: string[];
  absent: string[];
  /** A film asked about that the backend already knows Letterboxd has, and one a lookup of this reading found: either may serve as proof. */
  knownHere?: string;
  found?: string;
  /** The films a read answered "no film" for while it found none and carried none to prove it: not believed yet. */
  unproven: string[];
  /** A film Letterboxd is known to have, asked for last when such films are left. */
  proof?: string;
  /** Upstream refused a read for one of its ids, which it does not name: how many of the next films are looked up one a read, those of that read. */
  oneByOne: number;
  /** Not before this moment: upstream is left alone for a while after a read that failed. */
  retryAt: number;
  startedAt: number;
  /** The reads that failed since the last one that went through; those told to wait are not among them. */
  failedReads: number;
}

type MemberClient = Awaited<ReturnType<typeof createClientForUser>>;

/** The readings held, one a member at most. */
const readings = new Map<string, Reading>();

const PAGE_SIZE = 100;
/** How long upstream is left alone by a reading after one of its reads failed, or was told to wait. */
const RETRY_AFTER_FAILURE_MS = 60_000;
/**
 * The reads that may fail before a reading gives up: half an hour of an upstream that cannot be
 * read. A read told to wait (upstream's rate limit, or every slot taken by members' requests) is
 * no failure and is not counted: a busy evening slows a reading down and does not end it.
 */
const MAX_FAILED_READS = 30;

/** How long a reading is held at most from the moment it was asked for, when the service does not come for it. */
const HELD_FOR_MS = 24 * 60 * 60_000;

/** Drops the readings held long enough. No clock of its own: it runs whenever a reading is asked for, asked about, or due a turn. */
function dropOldReadings(): void {
  const now = Date.now();
  for (const [userId, reading] of readings) if (now - reading.startedAt >= HELD_FOR_MS) readings.delete(userId);
}

/** Starts a reading of a member's Letterboxd account, in place of the one they had; the worker reads it. */
export function startCatchUpReading(member: Member, imdbIds: string[], ratings?: Array<{ imdbId: string; rating: number }>): string {
  dropOldReadings();
  const userId = member.id;
  // A film rated on Trakt and never played there is asked about like the others.
  const rated = ratings ? new Map(ratings.map((one) => [one.imdbId, one.rating])) : null;
  const asked = new Set([...imdbIds, ...(rated?.keys() ?? [])]);
  const reading: Reading = { id: randomUUID(), userId, letterboxdId: member.letterboxd_id, asked, films: new Map(), ratings: rated, phase: 'diary', cursor: undefined, toLookUp: [], absent: [], unproven: [], oneByOne: 0, retryAt: 0, startedAt: Date.now(), failedReads: 0 };
  readings.set(userId, reading);
  return reading.id;
}

/** Why a reading gave nothing: upstream could not be read, or no longer takes the member's session. */
export type CatchUpReadingFailure = 'letterboxd-unavailable' | 'letterboxd-session-expired';

/** Forgets a member's reading: they unlinked Trakt, or nobody will come for it. */
export function dropCatchUpReading(userId: string): void {
  readings.delete(userId);
}

/**
 * Nothing read of the member's Letterboxd serves any more: that account was unlinked, or a
 * Catch-Up of theirs has ended since. The reading under way is dropped, and
 * the token of the last one no longer takes a plan, whatever account they link afterwards, the
 * same one included: what happened in between is not known.
 */
export function forgetCatchUpReadingsOf(userId: string): void {
  readings.delete(userId);
  tokens.delete(userId);
}

export type CatchUpReadingResult =
  // Not held: replaced by another, dropped, or lost when the process restarted.
  | { status: 'gone' }
  // How far it is: what is being read, and the films left to look up once it is down to those.
  | { status: 'reading'; step: 'diary' | 'watched' | 'films'; filmsLeft?: number }
  | { status: 'failed'; reason: CatchUpReadingFailure }
  // With the token of the reading: the plan of a preview computed from it is taken with that token only.
  // `ratingsToWrite`: of the films whose Trakt rating was sent, those a Rating would be written for now; absent when no rating was sent.
  | { status: 'done'; films: Array<{ imdbId: string; diaryDates: string[]; watched: boolean }>; absent: string[]; readingToken: string; ratingsToWrite?: string[] };

/**
 * The token of a reading that was read whole: given to the service with what was read, and asked
 * back with the plan of the preview computed from it. A plan is taken only for the Letterboxd
 * account its preview was read from: its Rewatch marks, and what it leaves aside as already
 * there, were worked out against that account's diary and no other. The token is random and says
 * nothing of the member or of their account; which account it stands for is kept here, in memory
 * only, one a member: the token of their last reading. Gone with the process: a plan handed over
 * after a restart is refused, and its preview is read again. Gone as well once a Catch-Up of the
 * member ends: what was read is then no longer their diary.
 */
const tokens = new Map<string, { token: string; letterboxdId: string }>();

/** A reading of that Letterboxd account was read whole for the member: its token, in place of the one they had. */
export function tokenOfCatchUpReading(userId: string, letterboxdId: string): string {
  const token = randomUUID();
  tokens.set(userId, { token, letterboxdId });
  return token;
}

/** The plan of a preview computed from the member's last reading is held: that reading takes no other plan. */
export function catchUpReadingServed(userId: string): void {
  tokens.delete(userId);
}

/** Whether this is the token of the member's last reading, and that reading was of this Letterboxd account. */
export function catchUpReadingServes(userId: string, letterboxdId: string, token: string): boolean {
  const held = tokens.get(userId);
  return held !== undefined && held.token === token && held.letterboxdId === letterboxdId;
}

/** Where a member's reading stands, and what it read once it is done. */
export function catchUpReadingResult(userId: string, readingId: string): CatchUpReadingResult {
  dropOldReadings();
  const reading = readings.get(userId);
  if (!reading || reading.id !== readingId) return { status: 'gone' };
  // While the proof is asked for, no film is left: the reading is about to end.
  if (reading.phase !== 'done' && reading.phase !== 'failed') return { status: 'reading', step: reading.phase, ...(reading.phase === 'films' && { filmsLeft: reading.toLookUp.length }) };
  // Its end is told once: the service keeps what it is given, and nothing of it stays here.
  readings.delete(userId);
  if (reading.phase === 'failed') return { status: 'failed', reason: reading.failure ?? 'letterboxd-unavailable' };
  const films = [...reading.asked].flatMap((imdbId) => {
    const held = reading.films.get(imdbId);
    return held ? [{ imdbId, diaryDates: [...held.diaryDates].sort(), watched: held.watched }] : [];
  });
  return { status: 'done', films, absent: reading.absent, readingToken: tokenOfCatchUpReading(userId, reading.letterboxdId), ...(reading.ratings !== null && { ratingsToWrite: ratingsToWrite(reading, reading.ratings) }) };
}

/**
 * The films whose Trakt rating would be written as a Rating now, by the rule a Rating is written
 * by: from the Rating each film was read to hold, and from what was written from Trakt for it. A
 * film Letterboxd does not have gets none. The member's own Ratings are told to nobody: only which
 * films would get one.
 */
function ratingsToWrite(reading: Reading, ratings: Map<string, number>): string[] {
  const written = writtenTraktRatings(reading.userId);
  const absent = new Set(reading.absent);
  return [...ratings].flatMap(([imdbId, wanted]) =>
    !absent.has(imdbId) && decideRating(reading.films.get(imdbId)?.rating, { written: written.get(imdbId) ?? null, writing: null }, wanted).outcome === 'write' ? [imdbId] : [],
  );
}

/** What the reading holds of a film asked about, or null for any other film: nothing is kept of those. */
function heldOf(reading: Reading, film: Parameters<typeof getImdbId>[0]) {
  const imdbId = getImdbId(film);
  if (imdbId === null || !reading.asked.has(imdbId)) return null;
  const held = reading.films.get(imdbId) ?? { diaryDates: new Set<string>(), watched: false };
  reading.films.set(imdbId, held);
  return held;
}

/** One page of the member's diary: the days of their Diary Entries for the films asked about. */
async function readDiaryPage(reading: Reading, client: MemberClient): Promise<void> {
  const page = await client.getMemberLogEntries({ perPage: PAGE_SIZE, ...(reading.cursor !== undefined && { cursor: reading.cursor }) });
  for (const entry of page.items) {
    const held = heldOf(reading, entry.film);
    if (!held) continue;
    // An entry of the log says the film was seen, with or without a day.
    held.watched = true;
    if (entry.diaryDetails?.diaryDate) held.diaryDates.add(entry.diaryDetails.diaryDate);
  }
  reading.cursor = page.cursor || undefined;
  if (reading.cursor === undefined) reading.phase = 'watched';
}

/** One page of the films the member flagged watched. */
async function readWatchedPage(reading: Reading, client: MemberClient, user: Member): Promise<void> {
  const page = await client.getFilms({ member: user.letterboxd_id, memberRelationship: 'Watched', perPage: PAGE_SIZE, ...(reading.cursor !== undefined && { cursor: reading.cursor }) });
  for (const film of page.items) {
    const held = heldOf(reading, film);
    if (!held) continue;
    held.watched = true;
    // The member's Rating of the film, read only when Trakt ratings came with the reading. A film
    // that holds a Rating is among those flagged watched: Letterboxd marks it so.
    const rating = (film as { relationships?: Array<{ relationship?: { rating?: number } }> }).relationships?.[0]?.relationship?.rating;
    if (reading.ratings !== null && rating !== undefined) held.rating = rating;
  }
  reading.cursor = page.cursor || undefined;
  if (reading.cursor !== undefined) return;
  // A film the member holds something of exists, and so does one already known here: only the
  // others are worth a call.
  reading.toLookUp = [...reading.asked].filter((imdbId) => {
    if (reading.films.has(imdbId)) return false;
    if (knownLetterboxdId(imdbId) === undefined) return true;
    reading.knownHere ??= imdbId;
    return false;
  });
  reading.phase = reading.toLookUp.length > 0 ? 'films' : 'done';
}

/** A film Letterboxd is known to have: one the member's own pages named, one a lookup of this reading found, or one the backend knows from before, asked about or not. */
const knownFilm = (reading: Reading): string | null => reading.films.keys().next().value ?? reading.found ?? reading.knownHere ?? findAnyMappedImdbId();

/**
 * One read for the films still to look up by their IMDb ids: as many as upstream takes in one, less
 * the place of a film Letterboxd is known to have, asked for with them. Nothing is stored of the
 * member: that Letterboxd has a film is all that is kept.
 *
 * Upstream's lookup has been seen to answer "no film" for every film. So its "no" is believed only
 * of a read that found a film at that very moment, the known one or any other; a read that found
 * none while it carried a known film fails the reading. With none to carry, its "no" is held back
 * until a known film, asked for last, is found: with none to ask for, no "no" can be believed.
 */
async function lookUpFilm(reading: Reading, client: MemberClient): Promise<void> {
  if (reading.toLookUp.length > 0) {
    const alone = reading.oneByOne > 0;
    const known = alone ? null : knownFilm(reading);
    const batch = reading.toLookUp.slice(0, alone ? 1 : MAX_EXTERNAL_IDS_PER_LOOKUP - (known === null ? 0 : 1));
    let found: Map<string, { id: string }>;
    if (alone) {
      // One film a read: an id upstream does not take as an IMDb id then names no film, and fails no other.
      const imdbId = batch[0]!;
      const film = await client.getFilmByExternalId(imdbId, 'imdb');
      found = new Map(film ? [[imdbId, film]] : []);
      reading.oneByOne--;
    } else {
      try {
        found = await client.getFilmsByExternalIds(known === null ? batch : [...batch, known], 'imdb');
      } catch (err) {
        if (!(err instanceof UpstreamError && err.status === 400 && (err.body as { code?: unknown } | null)?.code === 'invalid')) throw err;
        // Refused for one of its ids, seen for an id too short to be an IMDb id: the films of this
        // read go one a read, and the reading takes whole reads up again after them.
        reading.oneByOne = batch.length;
        return;
      }
    }
    const missing: string[] = [];
    for (const imdbId of batch) {
      const film = found.get(imdbId);
      if (!film) missing.push(imdbId);
      else {
        reading.found ??= imdbId;
        // Which film this is on Letterboxd is catalog knowledge, nobody's: kept as after any other
        // lookup, so that a reading asked again does not pay for it twice. Nothing else is stored,
        // and nothing of the known film asked for with them, which may be one of the member's own.
        rememberLetterboxdId(imdbId, film.id);
      }
    }
    reading.toLookUp.splice(0, batch.length);
    if (alone) reading.unproven.push(...missing);
    else if (found.size > 0) reading.absent.push(...missing);
    else if (known !== null) return fail(reading, 'letterboxd-unavailable');
    else reading.unproven.push(...missing);
    if (reading.toLookUp.length > 0) return;
    if (reading.unproven.length === 0) {
      reading.phase = 'done';
      return;
    }
    const proof = knownFilm(reading);
    if (proof === null) fail(reading, 'letterboxd-unavailable');
    else reading.proof = proof;
    return;
  }
  if (reading.proof === undefined) return;
  if ((await client.getFilmByExternalId(reading.proof, 'imdb')) === null) return fail(reading, 'letterboxd-unavailable');
  reading.absent.push(...reading.unproven);
  reading.unproven = [];
  reading.phase = 'done';
}

/** Ends a reading with nothing to give: what it had read is dropped. */
function fail(reading: Reading, failure: CatchUpReadingFailure): void {
  reading.phase = 'failed';
  reading.failure = failure;
  reading.films.clear();
  reading.ratings = null;
  reading.asked.clear();
  reading.toLookUp = [];
  reading.absent = [];
  reading.unproven = [];
  // Why, and nothing of the member.
  logger.info({ failure }, 'Catch-Up reading failed');
}

/** Whether a read was told to wait rather than failed: upstream's rate limit, or no slot left by members' requests. */
const toldToWait = (err: unknown): boolean => err instanceof NoFreeSlotError || (err instanceof UpstreamError && err.status === 429);

/**
 * One turn of the background worker: one upstream call for one reading. False when no reading
 * used the turn; true once a read was tried, whether it went through, failed or was told to wait,
 * so that a turn never makes a second background read after one that did not go through.
 */
export async function runCatchUpReadingStep(): Promise<boolean> {
  if (readings.size === 0) return false;
  dropOldReadings();
  const now = Date.now();
  const reading = [...readings.values()].find((candidate) => candidate.phase !== 'done' && candidate.phase !== 'failed' && candidate.retryAt <= now);
  if (!reading) return false;
  // To the back of the line: the next turn goes to another member's reading, if there is one.
  readings.delete(reading.userId);
  readings.set(reading.userId, reading);
  const user = findMemberById(reading.userId);
  if (!user) {
    fail(reading, 'letterboxd-unavailable');
    return false;
  }
  try {
    // Optional, like every background read: it gives up on a rate limit at once and waits behind
    // the calls a member's request needs.
    // And the client library logs nothing of it: its lines name each film looked up, which here
    // would spell out what one member watched.
    await optionalUpstream(() =>
      withoutClientLogs(async () => {
        const client = await createClientForUser(user);
        if (reading.phase === 'diary') await readDiaryPage(reading, client);
        else if (reading.phase === 'watched') await readWatchedPage(reading, client, user);
        else await lookUpFilm(reading, client);
      }),
    );
    reading.failedReads = 0;
  } catch (err) {
    if (err instanceof SessionExpiredError) fail(reading, 'letterboxd-session-expired');
    else {
      reading.retryAt = Date.now() + RETRY_AFTER_FAILURE_MS;
      // Told to wait: the reading takes the read up again later, and nothing is held against it.
      if (toldToWait(err)) logger.debug({}, 'Catch-Up reading step told to wait');
      else {
        // Class and status only: an upstream error names the path asked, and a lookup's path is a film.
        logger.warn({ err: err instanceof Error ? err.name : 'unknown', ...(err instanceof UpstreamError && { status: err.status }) }, 'Catch-Up reading step failed');
        if (++reading.failedReads >= MAX_FAILED_READS) fail(reading, 'letterboxd-unavailable');
      }
    }
  }
  return true;
}
