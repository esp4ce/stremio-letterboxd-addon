import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { traktboxdMemberMiddleware } from '../../middleware/auth.middleware.js';
import { z } from 'zod';
import { siteOnly } from '../../middleware/site-only.middleware.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { isMember, recordTimeZoneIfNone, type User } from '../../db/repositories/user.repository.js';
import { isValidTimeZone } from '../native-sync/job-rules.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { approveCatchUp, askCatchUpPreview, CATCH_UP_CHOICES, changeFollow, completeTraktLink, readCatchUp, readTraktboxdMemberState, startTraktLink, switchTraktRatings, TraktboxdUnavailableError, turnCatchUpDay, unlinkTrakt, type KnownOfMember, type TraktLinkRefusal } from './traktboxd-client.js';
import { dropCatchUpReading } from './catch-up-reading.js';
import { abandonCatchUpRunWithoutTrakt, catchUpRunGoing, dropCatchUpRatingsOf, catchUpRunState, stopCatchUpRunForMember, wakeCatchUpRunWaitingForSession } from './catch-up-run.js';
import { findTraktIdentityOfUser, unlinkTraktIdentity } from '../../db/repositories/identity.repository.js';
import { letterboxdSessionExpired } from './letterboxd-session.js';
import { traktKeyIdsOf } from './trakt-unlinks-due.js';
import { dropUnwrittenFollowJobs, findFollowJobsWaiting, wakeFollowJobsWaiting } from '../../db/repositories/native-sync-job.repository.js';
import { WAITING_FOR_SESSION } from '../native-sync/native-sync.worker.js';
import { forgetTraktRatings, wakeTraktRatingsWaiting } from '../../db/repositories/traktboxd-rating.repository.js';

/**
 * What is known here of the member, said to the service with each question about their Follow.
 * `fresh` asks billing again instead of taking what it last said: right after a checkout.
 */
async function knownOf(user: User, options: { fresh?: boolean } = {}): Promise<KnownOfMember> {
  return (await accessOf(user, options)).known;
}

/**
 * The same, with what only the site is told: whether a Supporter is a Founder. Null while billing
 * could not confirm it, and for whoever is not a Supporter.
 */
async function accessOf(user: User, options: { fresh?: boolean } = {}): Promise<{ known: KnownOfMember; founder: boolean | null }> {
  const { entitled, founder, trustworthy } = await getEntitlementStatus(user.id, options);
  // A "no" billing could not confirm is not one: their access is unknown.
  const known = { supporter: entitled || trustworthy ? entitled : null, letterboxdSessionExpired: isMember(user) && letterboxdSessionExpired(user) };
  return { known, founder: entitled && trustworthy ? founder : null };
}

/**
 * The member a request of the Traktboxd site is for (traktboxdMemberMiddleware). Null when a reply
 * was already sent.
 */
async function memberOf(request: FastifyRequest, reply: FastifyReply): Promise<User | null> {
  await traktboxdMemberMiddleware(request, reply);
  return reply.sent ? null : (request.traktboxdMember ?? null);
}

/** What Trakt sent the member's browser back with, and the browser's timezone. */
const completionBodySchema = z.object({
  code: z.string().min(1).max(2048),
  state: z.string().min(1).max(256),
  timezone: z.string().max(64).optional(),
});

/** The choice a member made for a Catch-Up. */
const previewBodySchema = z.object({ choice: z.enum(CATCH_UP_CHOICES) });

/** A busy day of the preview the member is shown, by the preview's id, and what they want of it. */
const dayBodySchema = z.object({ previewId: z.string().min(1).max(64), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), watchFlagsOnly: z.boolean() });

/** The preview the member approves, by its id, and the choice it was for when their page knows it. */
const approvalBodySchema = z.object({ previewId: z.string().min(1).max(64), choice: z.enum(['watch-flags', 'diary-entries']).optional() });

/** Whether the member wants their Trakt ratings written as Ratings. */
const ratingsBodySchema = z.object({ on: z.boolean() }).strict();

/** The Catch-Up the member stops, by the id of the preview they approved. */
const stopBodySchema = z.object({ runId: z.string().min(1).max(64) });

/**
 * What the member may stop: the Catch-Up of theirs that is being written here, by its id. Said
 * beside where their Catch-Up stands, and only while one is going: the site offers to stop
 * nothing else, and nothing at all where this is not said.
 */
function stoppable(userId: string, catchUp?: { status: string }): { stoppableCatchUp?: { id: string; held?: true } } {
  const id = catchUpRunGoing(userId);
  if (id === null) return {};
  // `held`: the service says Catch-Up is closed for everyone, and so nothing of this run is written
  // until it is open again. Said only then, for the site to tell a run that waits from one being written.
  return { stoppableCatchUp: { id, ...(catchUp?.status === 'off' && { held: true as const }) } };
}

const NOT_LINKED = { code: 'NOT_LINKED', error: 'Trakt is not linked to your Stremboxd Account' };

/** What the member reads when a link is not made; nothing was kept. */
const REFUSALS: Record<TraktLinkRefusal, { code: string; error: string }> = {
  'no-account': { code: 'NO_SESSION', error: 'No active session' },
  'no-letterboxd': { code: 'NO_LETTERBOXD', error: 'Link a Letterboxd account to your Stremboxd Account first' },
  'already-linked': { code: 'ALREADY_LINKED', error: 'Trakt is already linked to your Stremboxd Account' },
  'authorization-expired': { code: 'AUTHORIZATION_EXPIRED', error: 'This authorization is no longer valid: start again' },
  'trakt-refused': { code: 'TRAKT_REFUSED', error: 'Trakt did not grant the authorization: start again' },
  'trakt-account-taken': { code: 'TRAKT_ACCOUNT_TAKEN', error: 'This Trakt account is already linked to another Stremboxd Account' },
};

function sendRefusal(reply: FastifyReply, reason: TraktLinkRefusal) {
  return reply.status(reason === 'no-account' ? 401 : 409).send(REFUSALS[reason]);
}

/**
 * What the Traktboxd site asks: thin routes that find the member from their session, then carry
 * the request to the Traktboxd service over the private network. No product rule lives here.
 */
export async function traktboxdRoutes(app: FastifyInstance) {
  // Every route here is called by the sites alone.
  app.addHook('preValidation', siteOnly);

  // A service that cannot be reached is not a refusal: the member may try again shortly.
  app.setErrorHandler((error, request, reply) => {
    // Everything else is answered as on any other route: a request over the limit gets its 429.
    if (!(error instanceof TraktboxdUnavailableError)) return errorHandler(error as FastifyError, request, reply);
    return reply
      .status(503)
      .header('Retry-After', '30')
      .send({ error: 'Traktboxd is unavailable, try again shortly', code: 'TRAKTBOXD_UNAVAILABLE' });
  });

  /**
   * Who is signed in, as the site shows them: never an account id. `?fresh=1` asks billing again,
   * right after a checkout: what it said before the member paid is kept a quarter of an hour
   * otherwise. Billing itself is asked once in 5 seconds at most for an account, whoever asks.
   */
  app.get('/traktboxd/session', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request: FastifyRequest<{ Querystring: { fresh?: string } }>, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const { known, founder } = await accessOf(user, { fresh: request.query.fresh === '1' });
    // Null while the service cannot say: never taken for a member who did not link.
    const trakt = await readTraktboxdMemberState(user.id, known).catch((error: unknown) => {
      if (error instanceof TraktboxdUnavailableError) return null;
      throw error;
    });
    // Viewings Follow handed over that wait for the member to sign in to Letterboxd again: only the queue here knows of them.
    // Once the session is no longer known to be expired they are not told of: they are tried now
    // instead, and wait again if the session turns out to be expired still.
    const sessionExpired = isMember(user) && letterboxdSessionExpired(user);
    if (!sessionExpired) wakeFollowJobsWaiting(user.id, WAITING_FOR_SESSION, new Date());
    if (!sessionExpired) wakeTraktRatingsWaiting(user.id, WAITING_FOR_SESSION, new Date());
    // So is a Catch-Up of theirs that waits for the same: it does not wait for its hourly look.
    if (!sessionExpired) wakeCatchUpRunWaitingForSession(user.id);
    const waiting = sessionExpired ? findFollowJobsWaiting(user.id, WAITING_FOR_SESSION) : null;
    // Unlinking can be done here for whoever has something to unlink: a member the service says is
    // linked, or one whose Trakt Linked Identity is still held here after the service unlinked and
    // its answer was lost. Asking again then finishes it.
    const canUnlink = trakt !== null && (trakt.linked || findTraktIdentityOfUser(user.id) !== null);
    return {
      letterboxd: isMember(user) ? { username: user.letterboxd_username } : null,
      trakt: trakt && {
        linked: trakt.linked,
        ...(trakt.keyLost && { keyLost: true }),
        // The name of the Trakt account linked, passed on as the service says it and kept nowhere here.
        ...(trakt.linked && !trakt.keyLost && trakt.username !== undefined && { username: trakt.username }),
        ...(trakt.follow && { follow: trakt.follow }),
        // Said whenever the service says it: where it is not said, the site offers no switch.
        ...(trakt.ratings !== undefined && { ratings: trakt.ratings }),
        ...(canUnlink && { canUnlink: true }),
        ...(trakt.catchUp && { catchUp: trakt.catchUp }),
        ...stoppable(user.id, trakt.catchUp),
      },
      ...(waiting && { waiting: { viewings: waiting.count, since: waiting.since } }),
      // Whether they are a Supporter, so the site offers nobody to pay twice. Left unsaid while
      // billing could not confirm: the site then takes them for neither.
      ...(known.supporter !== null && { supporter: known.supporter }),
      // Whether a Supporter is a Founder, so the site offers the Founder seat to the one who is
      // not. Left unsaid while billing could not confirm it: the site then offers them nothing.
      ...(founder !== null && { founder }),
    };
  });

  /** Starts a link: the service prepares it, the member is sent to Trakt's own screen. */
  app.post('/traktboxd/link/start', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    // Said here, before the service is asked: Trakt only joins an account that holds Letterboxd.
    if (!isMember(user)) return sendRefusal(reply, 'no-letterboxd');
    const answer = await startTraktLink(user.id);
    if (answer.status === 'refused') return sendRefusal(reply, answer.reason);
    return { authorizeUrl: answer.authorizeUrl };
  });

  /** Finishes a link with what Trakt sent the member back with; the service makes the exchange. */
  app.post('/traktboxd/link/complete', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const body = completionBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
    if (!isMember(user)) return sendRefusal(reply, 'no-letterboxd');
    const answer = await completeTraktLink(user.id, body.data.code, body.data.state);
    if (answer.status === 'refused') return sendRefusal(reply, answer.reason);
    // A member who links from here may never have opened /configure, where a timezone is saved.
    const { timezone } = body.data;
    if (timezone && isValidTimeZone(timezone)) recordTimeZoneIfNone(user.id, timezone);
    return { linked: true };
  });

  /**
   * Unlinks Trakt: the service revokes the member's Trakt key and deletes it with all it keeps for
   * them, then the Trakt Linked Identity leaves their Stremboxd Account, and a Catch-Up of theirs
   * that is being written is abandoned. Nothing on Letterboxd is removed or changed. A service that cannot be reached changes nothing here: the member tries again.
   */
  app.post('/traktboxd/unlink', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    // Every id must be unlinked before anything changes here: short of that, the member asks again.
    for (const id of traktKeyIdsOf(user.id)) await unlinkTrakt(id);
    // From here on nothing is waited for: no plan can be taken between the Trakt Linked Identity
    // leaving and their Catch-Up being abandoned.
    unlinkTraktIdentity(user.id);
    // Unlinking abandons a Catch-Up that is being written: what is left of it is dropped and
    // counted, what it wrote stays on Letterboxd.
    abandonCatchUpRunWithoutTrakt(user.id);
    // Unlinking stops Follow: what it handed over and is not written yet is not written afterwards.
    dropUnwrittenFollowJobs(user.id);
    // So are the Trakt ratings that wait, and the list of the films whose Rating was written from Trakt goes with them.
    forgetTraktRatings(user.id);
    // And what was being read of their Letterboxd for a Catch-Up preview is kept for nobody.
    dropCatchUpReading(user.id);
    return { unlinked: true };
  });

  // The member pauses Follow, or takes it up again: the service does it, and says where Follow then stands.
  for (const action of ['pause', 'resume'] as const) {
    app.post(`/traktboxd/follow/${action}`, { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
      const user = await memberOf(request, reply);
      if (!user) return reply;
      const answer = await changeFollow(action, user.id, await knownOf(user));
      if (answer.status === 'refused') return reply.status(409).send(NOT_LINKED);
      return { follow: answer.follow };
    });
  }

  /**
   * The member turns the writing of their Trakt ratings on or off: the service does it, and says
   * where the switch then stands. Off deletes what is kept here for it: the Ratings left in a
   * Catch-Up of theirs being written, the ratings that wait to be
   * written, and the list of the films whose Rating was written from Trakt. The service first: a
   * list is never deleted for a switch that stayed on.
   */
  app.post('/traktboxd/ratings', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const body = ratingsBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
    const answer = await switchTraktRatings(user.id, body.data.on);
    if (answer.status === 'refused') return reply.status(409).send(NOT_LINKED);
    if (!answer.ratings) {
      // The Ratings left in a Catch-Up of theirs being written are dropped first, so that none is
      // written into a list just deleted.
      dropCatchUpRatingsOf(user.id);
      forgetTraktRatings(user.id);
    }
    return { ratings: answer.ratings };
  });

  /**
   * The member made their choice for a Catch-Up and asks for a preview: the service prepares it,
   * and says at once where it stands. A free member's as much as a Supporter's. Nothing is written.
   */
  app.post('/traktboxd/catch-up/preview', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const body = previewBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
    const answer = await askCatchUpPreview(user.id, body.data.choice);
    if (answer.status === 'refused') return reply.status(409).send(NOT_LINKED);
    return { catchUp: answer.catchUp };
  });

  /** Where the member's preview stands: their page asks every few seconds while one is being prepared. */
  app.get('/traktboxd/catch-up', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const answer = await readCatchUp(user.id);
    if (answer.status === 'refused') return reply.status(409).send(NOT_LINKED);
    return { catchUp: answer.catchUp, ...stoppable(user.id, answer.catchUp) };
  });

  /**
   * The member turns a busy day of the preview they are shown into Watch Flags only, or back: the
   * service does it, and says where their Catch-Up then stands. Nothing is written, and nothing of
   * the day is kept or logged here.
   */
  app.post('/traktboxd/catch-up/day', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const body = dayBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
    const answer = await turnCatchUpDay(user.id, body.data.previewId, body.data.date, body.data.watchFlagsOnly);
    if (answer.status === 'refused') return reply.status(409).send(NOT_LINKED);
    return { catchUp: answer.catchUp };
  });

  /**
   * The member approves the preview they are shown, named by its id: the service hands its plan
   * over to be written, or says why not, and where their Catch-Up then stands. No rule of it lives
   * here, and nothing of the approval is kept or logged here.
   */
  app.post('/traktboxd/catch-up/approve', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const body = approvalBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
    const answer = await approveCatchUp(user.id, body.data.previewId, body.data.choice);
    if (answer.status === 'refused') return reply.status(409).send(NOT_LINKED);
    return { approved: answer.approved, ...(answer.reason !== undefined && { reason: answer.reason }), catchUp: answer.catchUp, ...stoppable(user.id, answer.catchUp) };
  });

  /**
   * The member stops the Catch-Up of theirs that is being written, named by its id: its queue is
   * here, and so the stop is made here, whatever the service can say at that moment. What is left
   * is dropped and counted; what was written stays on Letterboxd, and nothing can undo it. They
   * are answered whether it was stopped, with how much it had written, and where their Catch-Up
   * then stands as the service tells it, when it can be asked.
   */
  app.post('/traktboxd/catch-up/stop', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await memberOf(request, reply);
    if (!user) return reply;
    const body = stopBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
    const stopped = await stopCatchUpRunForMember(user.id, body.data.runId);
    const run = catchUpRunState(user.id);
    // The stop is made: a service that cannot be reached, or knows nothing of the member, takes nothing of it back.
    const answer = await readCatchUp(user.id).catch((error: unknown) => {
      if (error instanceof TraktboxdUnavailableError) return null;
      throw error;
    });
    return {
      stopped,
      ...(stopped && run.status !== 'none' && { run: { written: run.written, dropped: run.dropped } }),
      ...(answer?.status === 'done' && { catchUp: answer.catchUp }),
      ...stoppable(user.id, answer?.status === 'done' ? answer.catchUp : undefined),
    };
  });
}
