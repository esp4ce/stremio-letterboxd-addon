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
 * for a key renewal under way and then for the revocation, up to 10 s each. Kept together so a
 * test can shorten them rather than wait for real.
 */
export const traktboxdWaits = { call: 15_000, unlink: 30_000 };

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

// `follow`: absent for a member who did not link, or whose key was lost.
const memberStateSchema = z.object({ linked: z.boolean(), keyLost: z.boolean().optional(), follow: followStateSchema.optional() });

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
 */
export async function unlinkTrakt(accountId: string): Promise<void> {
  await callTraktboxd('/unlink', { accountId }, unlinkSchema, traktboxdWaits.unlink);
}

const followChangeSchema = z.union([z.object({ status: z.literal('done'), follow: followStateSchema }), z.object({ status: z.literal('refused'), reason: z.enum(['not-linked']) })]);

/** Has the service pause a member's Follow, or take it up again, and returns where it then stands. */
export function changeFollow(action: 'pause' | 'resume', accountId: string, known: KnownOfMember): Promise<z.infer<typeof followChangeSchema>> {
  return callTraktboxd(`/follow/${action}`, { accountId, ...known }, followChangeSchema);
}
