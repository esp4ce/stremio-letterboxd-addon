import { z } from 'zod';
import { traktboxdConfig } from '../../config/index.js';

/**
 * Traktboxd Client: the main backend's only way to the Traktboxd service, which alone holds
 * members' Trakt keys. Calls go over the private network and carry the service secret the two
 * share; the Stremboxd Account travels in the body, never the URL.
 */
export class TraktboxdUnavailableError extends Error {
  constructor() {
    super('Traktboxd service unavailable');
    this.name = 'TraktboxdUnavailableError';
  }
}

/**
 * How long the service is waited for, in ms, before it counts as unavailable. Unlinking is waited
 * for longer than any other call: the service may itself wait on Trakt twice before it answers,
 * for a key renewal under way and then for the revocation, up to 10 s each. So is the approval of
 * a Catch-Up: the service asks this backend who the member is, hands it the whole plan, and asks
 * where the run stands when that answer was lost, up to 10 s, 30 s and 10 s. Unlinking Trakt as
 * Letterboxd is unlinked, or as two accounts are merged, is the exception: the member waits on a
 * page, the service is asked again on the clock when it did not answer, and so it is waited for a
 * short while only, for all the ids asked together. Whether Follow and Catch-Up are open is asked
 * for a page of the Traktboxd site, which waits 5 s for this backend and takes no answer for one
 * published before it: the service is waited for less than that. Kept together so a test can
 * shorten them rather than wait for real.
 */
export const traktboxdWaits = { call: 15_000, unlink: 30_000, unlinkWithLetterboxd: 5_000, unlinkWithMerge: 5_000, approve: 60_000, status: 3_000 };

/** Posts to the service and returns its answer, checked against `schema`. Throws TraktboxdUnavailableError, and nothing else. */
async function callTraktboxd<T>(path: string, body: unknown, schema: z.ZodType<T>, waitMs: number = traktboxdWaits.call): Promise<T> {
  const { url, serviceSecret } = traktboxdConfig;
  if (!url || !serviceSecret) throw new TraktboxdUnavailableError();

  let answer: unknown;
  try {
    const response = await fetch(`${url.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${serviceSecret}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(waitMs),
    });
    if (!response.ok) throw new TraktboxdUnavailableError();
    answer = await response.json();
  } catch {
    throw new TraktboxdUnavailableError();
  }
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw new TraktboxdUnavailableError();
  return parsed.data;
}

// `keyLost`: Trakt no longer takes the key the service holds, and only linking again gives a new one.
// Optional, so a service that does not say it yet is still understood.
/**
 * Where Follow stands for a member, in the service's own words: the site reads them, nothing here
 * does. `lastCheckedAt` and `since` are moments, or null.
 */
const followStateSchema = z.object({
  status: z.string().min(1).max(40),
  lastCheckedAt: z.string().max(40).nullable(),
  since: z.string().max(40).nullable(),
  // Why it is broken, when it is.
  reason: z.string().min(1).max(40).optional(),
});

export type TraktboxdFollowState = z.infer<typeof followStateSchema>;

const countSchema = z.number().int().nonnegative();

/** A film by what Trakt calls it, and how many of the member's plays are of it. */
const namedFilmSchema = z.object({ title: z.string().max(500).nullable(), year: z.number().int().nullable(), plays: countSchema });

/** A day that carries many of the member's plays: how many, how many Diary Entries it would get, and whether they turned it into Watch Flags only. */
const busyDaySchema = z.object({ date: z.string().min(1).max(10), traktPlays: countSchema.optional(), diaryEntries: countSchema, watchFlagsOnly: z.boolean() });

/**
 * Where a member's Catch-Up stands, in the service's own words: the site reads them, nothing here
 * does, and nothing of it is kept. `preview`: what a Catch-Up would write, in numbers, with the
 * films Letterboxd does not have, and those Trakt gives no IMDb id for, by what Trakt calls them.
 */
const catchUpStateSchema = z.object({
  status: z.string().min(1).max(40),
  choice: z.string().min(1).max(40).optional(),
  step: z.string().min(1).max(40).optional(),
  filmsLeft: countSchema.optional(),
  reason: z.string().min(1).max(40).optional(),
  // Said of a preview the member may approve; absent from a service that takes no approval.
  approvable: z.boolean().optional(),
  // The Catch-Up the member approved: how much of it is written, what it waits for, how it ended. Counts and moments.
  run: z
    .object({
      id: z.string().min(1).max(64),
      approvedAt: z.string().max(40),
      endedAt: z.string().max(40).optional(),
      diaryEntries: countSchema,
      watchFlags: countSchema,
      // Told of a Catch-Up whose plan held Ratings.
      ratings: countSchema.optional(),
      written: z.object({ diaryEntries: countSchema, watchFlags: countSchema, ratings: countSchema.optional() }),
      skipped: countSchema,
      failed: countSchema,
      dropped: countSchema,
      waiting: z.object({ for: z.string().min(1).max(40), since: z.string().max(40) }).optional(),
      endedFor: z.string().min(1).max(40).optional(),
    })
    .optional(),
  preview: z
    .object({
      id: z.string().min(1).max(64),
      preparedAt: z.string().max(40),
      expiresAt: z.string().max(40),
      plays: countSchema,
      diaryEntries: countSchema,
      watchFlags: countSchema,
      // The Ratings it would write, for a member who turned on the writing of their Trakt ratings: how many, how many of them mark a film watched that nothing else of the plan does, and how many ratings are left as they are.
      // `notFound`: how many more are of films that cannot be found on Letterboxd, from a service that counts them.
      ratings: z.object({ toWrite: countSchema, markedWatched: countSchema, left: countSchema, notFound: countSchema.optional() }).optional(),
      leftAside: z.record(z.string().min(1).max(40), countSchema),
      absent: z.array(namedFilmSchema).max(50_000),
      // The plays left aside for want of an IMDb id, by what Trakt calls their films; absent from a service that does not list them.
      withoutImdbId: z.array(namedFilmSchema).max(50_000).optional(),
      // The days that carry many plays, as many as the service lists, and how many more it leaves out; absent from a service that points none out.
      busyDays: z.array(busyDaySchema).max(5_000).optional(),
      busyDaysNotListed: countSchema.optional(),
      // Told when the preview holds more Diary Entries than a Catch-Up writes: the most it writes, and how many are beyond it.
      cap: z.object({ limit: countSchema, beyond: countSchema }).optional(),
    })
    .optional(),
});

export type TraktboxdCatchUpState = z.infer<typeof catchUpStateSchema>;

// `follow`: absent for a member who did not link, or whose key was lost.
// `catchUp`: absent for a member who did not link, and from a service that knows nothing of Catch-Up yet.
// `ratings`: whether the member turned on the writing of their Trakt ratings; absent for a member who did not link.
// `username`: the name of the Trakt account linked, for the member's own page; absent when the service does not know it.
// One this backend cannot read is left out alone: it never takes down what else the member is told.
const memberStateSchema = z.object({ linked: z.boolean(), keyLost: z.boolean().optional(), username: z.string().min(1).max(64).optional().catch(undefined), follow: followStateSchema.optional(), catchUp: catchUpStateSchema.optional().catch(undefined), ratings: z.boolean().optional().catch(undefined) });

/** A member's state in Traktboxd, by their Stremboxd Account. */
export type TraktboxdMemberState = z.infer<typeof memberStateSchema>;

/**
 * What is said of a member to the service with every question about their Follow, so it need not
 * wait to find out. `supporter`: null when billing could not confirm a "no", which is never to be
 * taken for one. `letterboxdSessionExpired`: as far as is known here, without asking upstream.
 */
export interface KnownOfMember {
  supporter: boolean | null;
  letterboxdSessionExpired: boolean;
}

export function readTraktboxdMemberState(accountId: string, known: KnownOfMember): Promise<TraktboxdMemberState> {
  return callTraktboxd('/member/state', { accountId, ...known }, memberStateSchema);
}

/**
 * Why the service does not link a member. A refusal is an answer of its own: never to be confused
 * with a service that could not be reached.
 */
const linkRefusalSchema = z.object({
  status: z.literal('refused'),
  reason: z.enum(['no-account', 'no-letterboxd', 'already-linked', 'authorization-expired', 'trakt-refused', 'trakt-account-taken']),
});

export type TraktLinkRefusal = z.infer<typeof linkRefusalSchema>['reason'];

const linkStartSchema = z.union([z.object({ status: z.literal('started'), authorizeUrl: z.string().url() }), linkRefusalSchema]);

/** Has the service prepare one link for this account: where to send the member, on Trakt. */
export function startTraktLink(accountId: string): Promise<z.infer<typeof linkStartSchema>> {
  return callTraktboxd('/link/start', { accountId }, linkStartSchema);
}

const linkCompletionSchema = z.union([z.object({ status: z.literal('linked') }), linkRefusalSchema]);

/** Hands the service what the member's browser brought back from Trakt, for the account that started the link. */
export function completeTraktLink(accountId: string, code: string, state: string): Promise<z.infer<typeof linkCompletionSchema>> {
  return callTraktboxd('/link/complete', { accountId, code, state }, linkCompletionSchema);
}

const unlinkSchema = z.object({ status: z.literal('unlinked') });

/**
 * Has the service unlink a member: it revokes their Trakt key and deletes it with everything it
 * keeps for them. Answered the same when it held nothing of them, so asking again is harmless.
 * `waitMs`: how long it is waited for, when that is not as long as an unlinking usually is.
 */
export async function unlinkTrakt(accountId: string, waitMs: number = traktboxdWaits.unlink): Promise<void> {
  await callTraktboxd('/unlink', { accountId }, unlinkSchema, waitMs);
}

const followChangeSchema = z.union([z.object({ status: z.literal('done'), follow: followStateSchema }), z.object({ status: z.literal('refused'), reason: z.enum(['not-linked']) })]);

/** Has the service pause a member's Follow, or take it up again, and returns where it then stands. */
export function changeFollow(action: 'pause' | 'resume', accountId: string, known: KnownOfMember): Promise<z.infer<typeof followChangeSchema>> {
  return callTraktboxd(`/follow/${action}`, { accountId, ...known }, followChangeSchema);
}

const ratingsSwitchSchema = z.union([z.object({ status: z.literal('done'), ratings: z.boolean() }), z.object({ status: z.literal('refused'), reason: z.enum(['not-linked']) })]);

/** Has the service turn the writing of a member's Trakt ratings on or off, and returns where the switch then stands. */
export function switchTraktRatings(accountId: string, on: boolean): Promise<z.infer<typeof ratingsSwitchSchema>> {
  return callTraktboxd('/ratings/switch', { accountId, on }, ratingsSwitchSchema);
}

const catchUpAnswerSchema = z.union([z.object({ status: z.literal('done'), catchUp: catchUpStateSchema }), z.object({ status: z.literal('refused'), reason: z.enum(['not-linked']) })]);

/** A member's choice for a Catch-Up: nothing, the Watch Flag only, or a Diary Entry per Trakt Play. */
export const CATCH_UP_CHOICES = ['nothing', 'watch-flags', 'diary-entries'] as const;

/**
 * Has the service prepare a Catch-Up preview for the choice a member made, and returns where it
 * stands: the service answers at once and prepares afterwards. Nothing is written, whatever the choice.
 */
export function askCatchUpPreview(accountId: string, choice: (typeof CATCH_UP_CHOICES)[number]): Promise<z.infer<typeof catchUpAnswerSchema>> {
  return callTraktboxd('/catch-up/preview', { accountId, choice }, catchUpAnswerSchema);
}

/** Where a member's Catch-Up preview stands, as their page asks while one is being prepared. */
export function readCatchUp(accountId: string): Promise<z.infer<typeof catchUpAnswerSchema>> {
  return callTraktboxd('/catch-up/state', { accountId }, catchUpAnswerSchema);
}

/**
 * Has the service turn a busy day of the preview a member is shown into Watch Flags only, or back,
 * and returns where their Catch-Up then stands. The preview is named by its id: one the service no
 * longer holds is not changed. Nothing is written.
 */
export function turnCatchUpDay(accountId: string, previewId: string, date: string, watchFlagsOnly: boolean): Promise<z.infer<typeof catchUpAnswerSchema>> {
  return callTraktboxd('/catch-up/day', { accountId, previewId, date, watchFlagsOnly }, catchUpAnswerSchema);
}

const approvalSchema = z.union([
  // `reason`: why nothing was handed over, in the service's own words: the site reads them.
  z.object({ status: z.literal('done'), approved: z.boolean(), reason: z.string().min(1).max(40).optional(), catchUp: catchUpStateSchema }),
  z.object({ status: z.literal('refused'), reason: z.enum(['not-linked']) }),
]);

/**
 * Has the service take a member's approval of the preview they are shown, named by its id, and
 * returns whether its plan was handed over to be written, why not otherwise, and where their
 * Catch-Up then stands. `choice`: what that preview was for, when their page knows it.
 */
export function approveCatchUp(accountId: string, previewId: string, choice?: (typeof CATCH_UP_CHOICES)[number]): Promise<z.infer<typeof approvalSchema>> {
  return callTraktboxd('/catch-up/approve', { accountId, previewId, ...(choice !== undefined && { choice }) }, approvalSchema, traktboxdWaits.approve);
}

/** What the service says of Follow, or of Catch-Up, for everyone; `unknown` when it did not say. */
export type TraktboxdOpening = 'open' | 'closed' | 'unknown';

/** Whether Follow and Catch-Up are open for everyone, each apart. */
export interface TraktboxdOpenings {
  follow: TraktboxdOpening;
  catchUp: TraktboxdOpening;
}

/** Only the service's own "open" or "closed" is taken: anything else is not its word. */
const openingOf = (said: unknown): TraktboxdOpening => (said === 'open' || said === 'closed' ? said : 'unknown');

/**
 * Asks the service whether Follow and Catch-Up are open for everyone: its two switches, and
 * nothing of any member. Asked afresh each time, and nothing is kept here, so that whoever must
 * know before acting asks this. Never throws, and never says "open" by itself: a service that is
 * not set up, cannot be reached, takes longer than `waitMs`, has no such route (one published
 * before this backend), fails, or answers anything but its two words leaves what it did not say
 * `unknown`, each of the two apart.
 */
export async function readTraktboxdOpenings(waitMs: number = traktboxdWaits.status): Promise<TraktboxdOpenings> {
  const { url, serviceSecret } = traktboxdConfig;
  let said: unknown = null;
  if (url && serviceSecret) {
    try {
      const response = await fetch(`${url.replace(/\/+$/, '')}/status`, {
        headers: { authorization: `Bearer ${serviceSecret}` },
        signal: AbortSignal.timeout(waitMs),
      });
      if (response.ok) said = await response.json();
    } catch {
      // Not said: unknown below.
    }
  }
  const { follow, catchUp } = (typeof said === 'object' && said !== null ? said : {}) as Record<string, unknown>;
  return { follow: openingOf(follow), catchUp: openingOf(catchUp) };
}
