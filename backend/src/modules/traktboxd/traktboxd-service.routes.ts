import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { traktboxdConfig } from '../../config/index.js';
import { requirePrivateNetwork, requireServiceSecret } from '../../middleware/service-auth.middleware.js';
import { findTimeZone, findUserById, isMember } from '../../db/repositories/user.repository.js';
import { claimTraktIdentity, findTraktIdentityOfUser } from '../../db/repositories/identity.repository.js';
import { enqueueJob, hasNativeDiaryJobBetween } from '../../db/repositories/native-sync-job.repository.js';
import { queueTraktRatings } from '../../db/repositories/traktboxd-rating.repository.js';
import { getDb } from '../../db/index.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { isValidTimeZone, SAME_VIEWING_MS } from '../native-sync/job-rules.js';
import { letterboxdSessionExpired } from './letterboxd-session.js';
import { catchUpReadingResult, dropCatchUpReading, startCatchUpReading } from './catch-up-reading.js';
import { catchUpRunState, heldCatchUpPlan, takeCatchUpPlan } from './catch-up-run.js';
import { countFollow } from './traktboxd-counts.js';
import { traktUnlinkOnItsWay } from './trakt-unlinks-due.js';

/** The Stremboxd Account in the body, not the URL: request URLs are logged, account ids never are. */
const bodySchema = z.object({ accountId: z.string().min(1).max(64) });
/** The Trakt account by the id Trakt gives it, and nothing else: no token ever comes here. */
const identityBodySchema = bodySchema.extend({ traktUserId: z.string().min(1).max(128) }).strict();

/** A viewing Follow found: the film, the moment Trakt gives, and that day in the member's own timezone. */
const viewingSchema = z
  .object({
    imdbId: z.string().regex(/^tt\d{1,10}$/),
    tmdbId: z.number().int().positive().nullable(),
    watchedAt: z.iso.datetime(),
    localDate: z.iso.date(),
  })
  .strict();
const viewingsBodySchema = bodySchema.extend({ viewings: z.array(viewingSchema).min(1).max(500) }).strict();

/** A rating Follow found on Trakt: the film, the rating on Trakt's scale of 1 to 10, and the moment Trakt gives for it. */
const ratingSchema = z.object({ imdbId: z.string().regex(/^tt\d{1,10}$/), rating: z.number().int().min(1).max(10), ratedAt: z.iso.datetime() }).strict();
const ratingsBodySchema = bodySchema.extend({ ratings: z.array(ratingSchema).min(1).max(500) }).strict();

/** The films a Catch-Up preview asks about: those of the member's Trakt history, each once. */
/**
 * And, for a member who turned on the writing of their Trakt ratings, every rating they hold on
 * Trakt, one a film: the reading then says which of them a Rating would be written for. Such a
 * body is a few megabytes of JSON, more than a body is allowed by default.
 */
const READING_BODY_LIMIT = 8 * 1024 * 1024;
const readingBodySchema = bodySchema.extend({ imdbIds: z.array(z.string().regex(/^tt\d{1,10}$/)).max(50_000), ratings: z.array(ratingSchema).min(1).max(50_000).optional() }).strict();
const readingResultBodySchema = bodySchema.extend({ readingId: z.string().min(1).max(64) }).strict();
const readingDropBodySchema = bodySchema.strict();

/** One write of an approved Catch-Up plan: a Diary Entry on its day with its Rewatch mark, a film's Watch Flag, or a film's Rating from the Trakt rating set at that moment. */
const plannedWriteSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('diary-entry'), imdbId: z.string().regex(/^tt\d{1,10}$/), watchedAt: z.iso.datetime(), localDate: z.iso.date(), rewatch: z.boolean() }).strict(),
  z.object({ kind: z.literal('watch-flag'), imdbId: z.string().regex(/^tt\d{1,10}$/) }).strict(),
  z.object({ kind: z.literal('rating'), imdbId: z.string().regex(/^tt\d{1,10}$/), rating: z.number().int().min(1).max(10), ratedAt: z.iso.datetime() }).strict(),
]);
/** The plan a member approved, in the order it is to be written, named by the id of the preview they were shown. */
/**
 * The most writes a plan holds: the 2,000 Diary Entries a Catch-Up writes at most, a Watch Flag
 * for each film a preview can ask about, and a Rating for each rating it can send, with room to
 * spare. Such a plan is several megabytes of JSON, more than a body is allowed by default.
 */
const MOST_PLANNED_WRITES = 110_000;
const PLAN_BODY_LIMIT = 8 * 1024 * 1024;
const planBodySchema = bodySchema.extend({ runId: z.string().min(1).max(64), readingToken: z.string().min(1).max(64), writes: z.array(plannedWriteSchema).min(1).max(MOST_PLANNED_WRITES) }).strict();
const runBodySchema = bodySchema.strict();

/**
 * Service routes for the Traktboxd service only: over the private network, with the service secret
 * the two share. It never decides who a member is: it asks here, by their Stremboxd Account.
 */
export async function traktboxdServiceRoutes(app: FastifyInstance) {
  app.addHook('onRequest', requirePrivateNetwork());
  app.addHook('onRequest', requireServiceSecret(traktboxdConfig.serviceSecret));

  app.post(
    '/internal/traktboxd/member',
    // One caller, from one address, for every member: the per-address limit is not for it.
    { config: { rateLimit: false } },
    async (request, reply) => {
      const body = bodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
      const user = findUserById(body.data.accountId);
      if (!user) return { found: false };
      const { entitled, trustworthy } = await getEntitlementStatus(user.id);
      const timezone = findTimeZone(user);
      return {
        found: true,
        supporter: entitled,
        confirmed: trustworthy,
        letterboxd: { linked: isMember(user), sessionExpired: isMember(user) && letterboxdSessionExpired(user) },
        // Null when none is known: the service then dates in UTC.
        timezone: timezone && isValidTimeZone(timezone) ? timezone : null,
      };
    },
  );

  /**
   * Creates the Trakt Linked Identity of an account the service just linked. A refusal is an
   * answer, with its reason: the service then keeps nothing of the link.
   */
  app.post('/internal/traktboxd/identity/link', { config: { rateLimit: false } }, async (request, reply) => {
    const body = identityBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    // An unlinking still due for this account may be with the service at this very moment: the
    // link is recorded once that one is answered, so that it never comes after the link.
    await traktUnlinkOnItsWay(body.data.accountId);
    const user = findUserById(body.data.accountId);
    if (!user) return { status: 'refused', reason: 'no-account' };
    // Trakt signs nobody in: it only joins an account that holds a Letterboxd Linked Identity.
    if (!isMember(user)) return { status: 'refused', reason: 'no-letterboxd' };
    const outcome = claimTraktIdentity(user.id, body.data.traktUserId);
    return outcome === 'linked' ? { status: 'linked' } : { status: 'refused', reason: outcome };
  });

  /**
   * Takes the viewings Follow found, each to be written as a Diary Entry through the Native Sync
   * queue. All or none: accepted means they are stored and will be written; a refusal is an answer,
   * with its reason, and stores nothing, so the service hands the same viewings over again later.
   */
  app.post('/internal/traktboxd/follow/viewings', { config: { rateLimit: false } }, async (request, reply) => {
    const body = viewingsBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    const user = findUserById(body.data.accountId);
    // A refusal is counted, with nothing of who was refused.
    const refused = (reason: 'no-trakt-identity' | 'not-supporter' | 'letterboxd-session-expired') => {
      countFollow('refused');
      return { status: 'refused', reason };
    };
    if (!user || !isMember(user) || findTraktIdentityOfUser(user.id) === null) return refused('no-trakt-identity');
    const { entitled, trustworthy } = await getEntitlementStatus(user.id);
    // A "no" billing did not confirm is not a refusal: the service tries again.
    if (!entitled && !trustworthy) return reply.status(503).send({ error: 'Supporter access unavailable' });
    if (!entitled) return refused('not-supporter');
    if (letterboxdSessionExpired(user)) return refused('letterboxd-session-expired');
    const queuedAt = new Date().toISOString();
    getDb().transaction(() => {
      for (const viewing of body.data.viewings) {
        // Stremio already told of this viewing: one that passed midnight is dated a day apart by the
        // two, and is still one viewing. Between two Trakt Plays the day alone decides.
        const watched = new Date(viewing.watchedAt).getTime();
        const near = (offset: number) => new Date(watched + offset).toISOString();
        if (hasNativeDiaryJobBetween(user.id, viewing.imdbId, near(-SAME_VIEWING_MS), near(SAME_VIEWING_MS))) continue;
        enqueueJob({ userId: user.id, imdbId: viewing.imdbId, kind: 'diary', localDate: viewing.localDate, occurredAt: viewing.watchedAt, source: 'follow', queuedAt });
      }
    })();
    countFollow('handovers');
    countFollow('viewings', body.data.viewings.length);
    return { status: 'accepted' };
  });

  /**
   * Takes the Trakt ratings Follow found for a member who turned that switch on, each to be written
   * as a Rating, halved to stars, one at a time and behind the viewings. All or none, as for
   * viewings, and refused for the same reasons. What is written is decided when it is written: a
   * Rating the member set themselves is never replaced.
   */
  app.post('/internal/traktboxd/follow/ratings', { config: { rateLimit: false } }, async (request, reply) => {
    const body = ratingsBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    const user = findUserById(body.data.accountId);
    const refused = (reason: 'no-trakt-identity' | 'not-supporter' | 'letterboxd-session-expired') => {
      countFollow('refused');
      return { status: 'refused', reason };
    };
    if (!user || !isMember(user) || findTraktIdentityOfUser(user.id) === null) return refused('no-trakt-identity');
    const { entitled, trustworthy } = await getEntitlementStatus(user.id);
    if (!entitled && !trustworthy) return reply.status(503).send({ error: 'Supporter access unavailable' });
    if (!entitled) return refused('not-supporter');
    if (letterboxdSessionExpired(user)) return refused('letterboxd-session-expired');
    queueTraktRatings(user.id, body.data.ratings, new Date().toISOString());
    countFollow('ratings', body.data.ratings.length);
    return { status: 'accepted' };
  });

  /**
   * Starts a reading of what Letterboxd holds for a member about these films, for a Catch-Up
   * preview: their Diary Entries and Watch Flags, the films Letterboxd does not have, and, when
 * their Trakt ratings come with it, which of them a Rating would be written for. Answered
   * at once: the background worker reads it, and nothing of it is stored.
   */
  app.post('/internal/traktboxd/catch-up/reading', { config: { rateLimit: false }, bodyLimit: READING_BODY_LIMIT }, async (request, reply) => {
    const body = readingBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    const user = findUserById(body.data.accountId);
    if (!user || !isMember(user) || findTraktIdentityOfUser(user.id) === null) return { status: 'refused', reason: 'no-trakt-identity' };
    if (letterboxdSessionExpired(user)) return { status: 'refused', reason: 'letterboxd-session-expired' };
    return { status: 'started', readingId: startCatchUpReading(user, body.data.imdbIds, body.data.ratings) };
  });

  /** Where a reading stands, and what it read once it is done. */
  app.post('/internal/traktboxd/catch-up/reading/result', { config: { rateLimit: false } }, async (request, reply) => {
    const body = readingResultBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    return catchUpReadingResult(body.data.accountId, body.data.readingId);
  });

  /** Nobody waits for the member's reading any more: it is dropped, and the worker reads no more of it. Asking again is harmless. */
  app.post('/internal/traktboxd/catch-up/reading/drop', { config: { rateLimit: false } }, async (request, reply) => {
    const body = readingDropBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    dropCatchUpReading(body.data.accountId);
    return { status: 'dropped' };
  });

  /**
   * Takes the Catch-Up plan a member approved, to be written by the background worker: the whole
   * plan is held, or nothing of it. Handing the same plan again changes nothing. A refusal is an
   * answer, with its reason, and holds nothing.
   */
  app.post('/internal/traktboxd/catch-up/plan', { config: { rateLimit: false }, bodyLimit: PLAN_BODY_LIMIT }, async (request, reply) => {
    const body = planBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    // Handing over a plan already held is asking where it stands: that is answered whatever
    // became of the member's access since, and before anything is checked or changed.
    const held = heldCatchUpPlan(body.data.accountId, body.data.runId);
    if (held) return { status: 'already-held', run: held };
    const user = findUserById(body.data.accountId);
    if (!user || !isMember(user) || findTraktIdentityOfUser(user.id) === null) return { status: 'refused', reason: 'no-trakt-identity' };
    const { entitled, trustworthy } = await getEntitlementStatus(user.id);
    // A Catch-Up is written for a Supporter only, and an access billing could not confirm just
    // now is no access to write on: neither a "no" it could not check, nor a "yes" it only remembers.
    if (!trustworthy) return { status: 'refused', reason: 'supporter-unconfirmed' };
    if (!entitled) return { status: 'refused', reason: 'not-supporter' };
    if (letterboxdSessionExpired(user)) return { status: 'refused', reason: 'letterboxd-session-expired' };
    return takeCatchUpPlan(user.id, body.data.runId, body.data.writes, body.data.readingToken);
  });

  /** Where a member's Catch-Up run stands: counts and dates, never a film. */
  app.post('/internal/traktboxd/catch-up/run', { config: { rateLimit: false } }, async (request, reply) => {
    const body = runBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    return catchUpRunState(body.data.accountId);
  });
}
