import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { installUrlOf } from '../../lib/install-url.js';
import { requireHuman } from '../../lib/human-check.js';
import { siteOnly } from '../../middleware/site-only.middleware.js';
import { z } from 'zod';
import { signJwtToken, verifyJwtToken } from '../../lib/jwt.js';
import { findIdentityOfUser } from '../../db/repositories/identity.repository.js';
import {
  accountSessionMiddleware,
  isForeignWrite,
  optionalAccountSessionMiddleware,
  readStremboxdSessionMember,
  sessionMiddleware,
} from '../../middleware/auth.middleware.js';
import { loginBodySchema } from '../auth/auth.schemas.js';
import {
  AuthenticationError,
  authenticateLetterboxd,
  sendAuthenticationError,
} from '../auth/auth.service.js';
import { AccountLinkError, linkLetterboxdAccount, signInWithLetterboxd, signInWithPlatform } from './account-link.service.js';
import { getEntitlement } from '../billing/billing.service.js';
import { clearUnseenSessionCookie } from '../../lib/session-cookie.js';
import { findMemberById, getUserPreferences, revokeUserSessions } from '../../db/repositories/user.repository.js';
import { accountView, startUnseenSession } from '../account/account-session.js';
import {
  applyChoices,
  applyNuvioArrangement,
  listNuvioAddons,
  listNuvioBackups,
  restoreNuvio,
  undoNuvioWrite,
  autoSyncStremboxd,
  checkStremioProfiles,
  listStremioProfiles,
  createStremioLinkCode,
  listAddonBackups,
  listStremioAddons,
  readAddonWatch,
  readNuvioLink,
  readSeenSetSettings,
  readStremioLink,
  RelayRejectedError,
  RelayUnavailableError,
  restoreAddons,
  restoreUnmanagedAddon,
  saveAddonWatchSettings,
  saveSeenSetSettings,
  startNuvioPairing,
  undoLastWrite,
} from './relay-client.js';

/** A ticket binds a link code to the browser that asked for it (see codeFromTicket). */
const LINK_TICKET_PURPOSE = 'stremio-link';
const NUVIO_TICKET_PURPOSE = 'nuvio-link';
const LINK_TICKET_TTL = '10m';

const linkBodySchema = z.object({ ticket: z.string().min(1).max(2048) });

/**
 * The code a ticket was issued for, or null. Stremio link codes are 4 characters:
 * accepting a bare code would let anyone enumerate codes other people just
 * confirmed and take over their Stremio account here.
 */
async function codeFromTicket(ticket: string): Promise<string | null> {
  const payload = await verifyJwtToken(ticket);
  if (payload?.['purpose'] !== LINK_TICKET_PURPOSE) return null;
  const code = payload['code'];
  return typeof code === 'string' && code.length > 0 ? code : null;
}

/**
 * The Nuvio pairing a ticket was issued for, or null. The device code and nonce
 * stay with the backend's signature, so a page can only poll a pairing it started.
 */
async function pairingFromTicket(ticket: string): Promise<{ deviceCode: string; nonce: string } | null> {
  const payload = await verifyJwtToken(ticket);
  if (payload?.['purpose'] !== NUVIO_TICKET_PURPOSE) return null;
  const { deviceCode, nonce } = payload as { deviceCode?: unknown; nonce?: unknown };
  return typeof deviceCode === 'string' && deviceCode && typeof nonce === 'string' && nonce ? { deviceCode, nonce } : null;
}

/** A link or merge the member asked for and that was refused; nothing was changed. */
function sendAccountLinkError(reply: FastifyReply, error: AccountLinkError) {
  switch (error.code) {
    case 'SUPPORTER_ACCESS_UNKNOWN':
      return reply
        .status(503)
        .header('Retry-After', '30')
        .send({ error: 'Your supporter access could not be checked, try again shortly', code: error.code });
    case 'MERGE_NEEDS_SUPPORT':
      return reply
        .status(409)
        .send({ error: 'Both accounts have a supporter subscription: contact support to merge them', code: error.code });
    case 'LETTERBOXD_ALREADY_LINKED':
      return reply.status(409).send({ error: 'This account already has another Letterboxd account', code: error.code });
    case 'IDENTITY_CONFLICT':
      return reply.status(409).send({ error: 'Both accounts are linked to a different account on the same platform', code: error.code });
  }
}

function sendRelayUnavailable(reply: FastifyReply) {
  return reply.status(503).header('Retry-After', '30').send({ error: 'Unseen is unavailable, try again shortly', code: 'RELAY_UNAVAILABLE' });
}

const catalogType = z.string().min(1).max(64);
const catalogId = z.string().min(1).max(256);
/** A member's addon, Stremio or Nuvio, by the opaque key the relay gave it (never its install URL). */
const addonKey = z.string().min(1).max(64);
/** A catalog name as the member typed it: plain text, no markup nor control characters. Empty means no rename. */
const catalogName = z
  .string()
  .max(80)
  .refine((name) => !/[<>\u0000-\u001f\u007f]/.test(name));

/** Hide seen and the Arrangement, as the relay takes them (esp4ce/unseen-core#10). */
const applyBodySchema = z.object({
  addons: z
    .array(
      z.object({
        key: addonKey,
        catalogs: z.array(z.tuple([catalogType, catalogId])).max(200),
        names: z.array(z.tuple([catalogType, catalogId, catalogName])).max(200).optional(),
        hidden: z.array(z.tuple([catalogType, catalogId])).max(200).optional(),
        // "Ratings" (esp4ce/unseen-core#42).
        rated: z.array(z.tuple([catalogType, catalogId])).max(200).optional(),
      }),
    )
    .max(200),
  order: z.array(addonKey).max(200).optional(),
  removed: z.array(addonKey).max(200).optional(),
});

/** The Stremio account linked to the session's Stremboxd Account, or null. */
function stremioUserIdOf(userId: string): string | null {
  return findIdentityOfUser(userId, 'stremio')?.providerUserId ?? null;
}

function sendNoStremio(reply: FastifyReply) {
  return reply.status(409).send({ error: 'Link Stremio first', code: 'NO_STREMIO' });
}

/** Relay failures as the setup page understands them. */
function sendRelayError(reply: FastifyReply, error: unknown) {
  if (error instanceof RelayRejectedError && error.status === 409 && error.reason === 'Supporter access unknown') {
    return reply
      .status(503)
      .header('Retry-After', '30')
      .send({ error: 'Your supporter access could not be checked, try again shortly', code: 'SUPPORTER_ACCESS_UNKNOWN' });
  }
  if (error instanceof RelayRejectedError && error.status === 400 && error.reason === 'Free allowance exceeded') {
    return reply.status(400).send({ error: 'Free allowance exceeded', code: 'FREE_ALLOWANCE_EXCEEDED' });
  }
  // "Add Letterboxd" and Letterboxd ratings need supporter access; nothing was saved.
  if (error instanceof RelayRejectedError && error.status === 409 && error.reason === 'Not a Supporter') {
    return reply.status(403).send({ error: 'This needs supporter access', code: 'NOT_SUPPORTER' });
  }
  if (error instanceof RelayRejectedError && error.status === 409 && error.reason === 'Letterboxd not linked') {
    return reply.status(409).send({ error: 'Link Letterboxd to your account first', code: 'LETTERBOXD_NOT_LINKED' });
  }
  // Stremio no longer takes the relay's key: linking Stremio again gives it a new one.
  if (error instanceof RelayRejectedError && error.status === 409 && error.reason === 'Stremio session expired') {
    return reply.status(409).send({ error: 'Link Stremio again', code: 'STREMIO_SESSION_EXPIRED' });
  }
  if (error instanceof RelayRejectedError && error.status === 409 && error.reason === 'Addon not unmanaged') {
    return reply.status(409).send({ error: 'This addon is no longer waiting for a Restore', code: 'NOT_UNMANAGED' });
  }
  if (error instanceof RelayRejectedError && error.status === 409) {
    const code = error.reason === 'Addons changed since' ? 'ADDONS_CHANGED' : 'NOTHING_TO_UNDO';
    return reply.status(409).send({ error: error.reason ?? 'Conflict', code });
  }
  if (error instanceof RelayRejectedError) {
    // 404: the relay no longer holds this member's Stremio key; linking again restores it.
    return error.status === 404 ? sendNoStremio(reply) : reply.status(400).send({ error: 'Invalid choice', code: 'INVALID_CHOICE' });
  }
  if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
  throw error;
}

/** The Nuvio account linked to the session's Stremboxd Account, or null. */
function nuvioUserIdOf(userId: string): string | null {
  return findIdentityOfUser(userId, 'nuvio')?.providerUserId ?? null;
}

function sendNoNuvio(reply: FastifyReply) {
  return reply.status(409).send({ error: 'Link Nuvio first', code: 'NO_NUVIO' });
}

/** Relay failures on a Nuvio request, as the setup page understands them. */
function sendNuvioRelayError(reply: FastifyReply, error: unknown) {
  if (error instanceof RelayRejectedError && error.status === 404) return sendNoNuvio(reply);
  // Hide seen: the free allowance, and the supporter access it needs known, as under Stremio.
  if (error instanceof RelayRejectedError && error.reason === 'Free allowance exceeded') return sendRelayError(reply, error);
  if (error instanceof RelayRejectedError && error.reason === 'Supporter access unknown') return sendRelayError(reply, error);
  // Letterboxd ratings, as under Stremio.
  if (error instanceof RelayRejectedError && error.reason === 'Not a Supporter') return sendRelayError(reply, error);
  // Nuvio no longer takes the relay's session: linking Nuvio again gives it a new one.
  if (error instanceof RelayRejectedError && error.status === 409 && error.reason === 'Nuvio session expired') {
    return reply.status(409).send({ error: 'Link Nuvio again', code: 'NUVIO_SESSION_EXPIRED' });
  }
  if (error instanceof RelayRejectedError && error.status === 409) {
    const code = error.reason === 'Addons changed since' ? 'ADDONS_CHANGED' : 'NOTHING_TO_UNDO';
    return reply.status(409).send({ error: error.reason ?? 'Conflict', code });
  }
  if (error instanceof RelayRejectedError) return reply.status(400).send({ error: 'Invalid choice', code: 'INVALID_CHOICE' });
  if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
  throw error;
}

/** Hide seen and the Arrangement under Nuvio, as the relay takes them (esp4ce/unseen-core#19). */
const nuvioArrangementSchema = z.object({
  addons: z
    .array(
      z.object({
        key: addonKey,
        name: catalogName.optional(),
        names: z.array(z.tuple([catalogType, catalogId, catalogName])).max(200).optional(),
        hidden: z.array(z.tuple([catalogType, catalogId])).max(200).optional(),
        catalogs: z.array(z.tuple([catalogType, catalogId])).max(200).optional(),
        rated: z.array(z.tuple([catalogType, catalogId])).max(200).optional(),
      }),
    )
    .max(200),
  order: z.array(addonKey).max(200).optional(),
  removed: z.array(addonKey).max(200).optional(),
});


/**
 * "Also hide started films", "hide a series once finished / once started" (esp4ce/unseen-core#11)
 * and "Add Letterboxd" (esp4ce/unseen-core#17), which the relay keeps as it is when left out.
 */
const seenSetSettingsSchema = z.object({
  hideStartedFilms: z.boolean(),
  hideSeries: z.enum(['finished', 'started']),
  addLetterboxd: z.boolean().optional(),
});

/** "Filter new addons automatically" (esp4ce/unseen-core#13). */
const addonWatchSettingsSchema = z.object({ filterNewAddons: z.boolean() });
const restoreAddonBodySchema = z.object({ key: addonKey });

const autoSyncBodySchema = z.object({ manifestUrl: z.string().min(1).max(2048) });

/** The install URL /configure gives this member (see auth.service.ts): the only one Auto-Sync takes. */

export async function unseenRoutes(app: FastifyInstance) {
  // Every route here is called by the sites alone; posters and the relay's routes have their own plugins.
  app.addHook('preValidation', siteOnly);

  /**
   * Restores the Unseen session on reload, and slides it: an active member never reaches its end.
   * `?fresh=1` asks billing again, right after a checkout.
   */
  app.get(
    '/unseen/session',
    { preHandler: accountSessionMiddleware, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request: FastifyRequest<{ Querystring: { fresh?: string } }>, reply) => {
      const user = request.accountUser!;
      await startUnseenSession(reply, user);
      return accountView(user, { fresh: request.query.fresh === '1' });
    },
  );

  /** The Letterboxd account signed in on Stremboxd in this browser, offered for a sign-in without password. */
  app.get('/unseen/letterboxd/stremboxd-session', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => ({
    username: (await readStremboxdSessionMember(request))?.letterboxd_username ?? null,
  }));

  /**
   * Signs in to Unseen with the Letterboxd account signed in on Stremboxd, or links it to the
   * account signed in to Unseen (merging the two when it is already a Stremboxd Account).
   */
  app.post(
    '/unseen/letterboxd/stremboxd-session',
    { preHandler: optionalAccountSessionMiddleware, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      // The Stremboxd cookie is read here whatever authenticated the Unseen session.
      if (isForeignWrite(request)) return reply.status(403).send({ error: 'Forbidden origin' });
      const member = await readStremboxdSessionMember(request);
      if (!member) return reply.status(401).send({ error: 'No Stremboxd session', code: 'NO_STREMBOXD_SESSION' });
      try {
        const user = request.accountUser ? await linkLetterboxdAccount(request.accountUser, member) : member;
        await startUnseenSession(reply, user);
        return accountView(user);
      } catch (error) {
        if (error instanceof AccountLinkError) return sendAccountLinkError(reply, error);
        throw error;
      }
    },
  );

  /** The same, with the Letterboxd username and password (and 2FA code) as on /configure. */
  app.post(
    '/unseen/letterboxd/login',
    {
      preValidation: requireHuman('unseen-login'),
      preHandler: optionalAccountSessionMiddleware,
      config: { rateLimit: { max: 3, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const body = loginBodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
      try {
        const signIn = await authenticateLetterboxd(body.data.username, body.data.password, body.data.totp);
        const user = await signInWithLetterboxd(signIn, request.accountUser ?? null);
        await startUnseenSession(reply, user);
        return accountView(user);
      } catch (error) {
        if (error instanceof AuthenticationError) {
          const status = error.code === '2FA_REQUIRED' ? 400 : error.code === 'INVALID_CREDENTIALS' ? 401 : 503;
          return sendAuthenticationError(reply, status, error);
        }
        if (error instanceof AccountLinkError) return sendAccountLinkError(reply, error);
        throw error;
      }
    },
  );

  /** Signs out everywhere, like /auth/logout: a stolen copy of the token stops working too. */
  app.post('/unseen/logout', { preHandler: accountSessionMiddleware }, async (request, reply) => {
    revokeUserSessions(request.accountUser!.id);
    clearUnseenSessionCookie(reply);
    return { success: true };
  });

  /** A signed-in member's request carried to the relay, for their linked Stremio account. */
  const memberRoute = (method: 'GET' | 'POST', url: string, max: number, call: (stremioUserId: string) => Promise<unknown>) =>
    app.route({
      method,
      url,
      preHandler: accountSessionMiddleware,
      config: { rateLimit: { max, timeWindow: '1 minute' } },
      handler: async (request, reply) => {
        const stremioUserId = stremioUserIdOf(request.userPayload!.sub);
        if (!stremioUserId) return sendNoStremio(reply);
        try {
          return await call(stremioUserId);
        } catch (error) {
          return sendRelayError(reply, error);
        }
      },
    });

  /** A signed-in member's request carried to the relay, for their linked Nuvio account. */
  const nuvioRoute = (method: 'GET' | 'POST', url: string, max: number, call: (nuvioUserId: string, body: unknown) => Promise<unknown>, schema?: z.ZodType) =>
    app.route({
      method,
      url,
      preHandler: accountSessionMiddleware,
      config: { rateLimit: { max, timeWindow: '1 minute' } },
      handler: async (request, reply) => {
        const body = schema?.safeParse(request.body);
        if (body && !body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
        const nuvioUserId = nuvioUserIdOf(request.userPayload!.sub);
        if (!nuvioUserId) return sendNoNuvio(reply);
        try {
          return await call(nuvioUserId, body?.data);
        } catch (error) {
          return sendNuvioRelayError(reply, error);
        }
      },
    });

  nuvioRoute('GET', '/unseen/nuvio/addons', 30, listNuvioAddons);
  nuvioRoute('GET', '/unseen/nuvio/backups', 30, listNuvioBackups);
  nuvioRoute('POST', '/unseen/nuvio/undo', 10, undoNuvioWrite);
  nuvioRoute('POST', '/unseen/nuvio/restore', 10, restoreNuvio);
  nuvioRoute('POST', '/unseen/nuvio/apply', 10, (nuvioUserId, body) => applyNuvioArrangement(nuvioUserId, body as z.infer<typeof nuvioArrangementSchema>), nuvioArrangementSchema);

  memberRoute('GET', '/unseen/stremio/addons', 30, listStremioAddons);
  memberRoute('GET', '/unseen/stremio/backups', 30, listAddonBackups);
  memberRoute('POST', '/unseen/stremio/undo', 10, undoLastWrite);
  memberRoute('POST', '/unseen/stremio/restore', 10, restoreAddons);
  memberRoute('GET', '/unseen/stremio/seen-set-settings', 30, readSeenSetSettings);
  memberRoute('GET', '/unseen/stremio/addon-watch', 30, readAddonWatch);

  /** A signed-in member's request with a body checked here first, carried to the relay. */
  const memberBodyRoute = <T>(url: string, max: number, schema: z.ZodType<T>, call: (stremioUserId: string, body: T) => Promise<unknown>) =>
    app.post(url, { preHandler: accountSessionMiddleware, config: { rateLimit: { max, timeWindow: '1 minute' } } }, async (request, reply) => {
      const body = schema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
      const stremioUserId = stremioUserIdOf(request.userPayload!.sub);
      if (!stremioUserId) return sendNoStremio(reply);
      try {
        return await call(stremioUserId, body.data);
      } catch (error) {
        return sendRelayError(reply, error);
      }
    });

  memberBodyRoute('/unseen/stremio/addon-watch/settings', 30, addonWatchSettingsSchema, saveAddonWatchSettings);
  memberBodyRoute('/unseen/stremio/addon-watch/restore', 10, restoreAddonBodySchema, (stremioUserId, { key }) =>
    restoreUnmanagedAddon(stremioUserId, key),
  );

  app.post(
    '/unseen/stremio/seen-set-settings',
    { preHandler: accountSessionMiddleware, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = seenSetSettingsSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
      const stremioUserId = stremioUserIdOf(request.userPayload!.sub);
      if (!stremioUserId) return sendNoStremio(reply);
      try {
        return await saveSeenSetSettings(stremioUserId, body.data);
      } catch (error) {
        return sendRelayError(reply, error);
      }
    },
  );

  app.post(
    '/unseen/stremio/apply',
    { preHandler: accountSessionMiddleware, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = applyBodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
      const stremioUserId = stremioUserIdOf(request.userPayload!.sub);
      if (!stremioUserId) return sendNoStremio(reply);
      try {
        return await applyChoices(stremioUserId, body.data);
      } catch (error) {
        return sendRelayError(reply, error);
      }
    },
  );

  /**
   * Auto-Sync from /configure (ADR 0005): for a member whose Stremio is linked server-side, the
   * relay updates Stremboxd and keeps its wrap. `not-linked` tells the page to sync from the
   * browser as before.
   */
  app.post(
    '/unseen/stremio/auto-sync',
    { preHandler: sessionMiddleware, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const userId = request.userPayload!.sub;
      const body = autoSyncBodySchema.safeParse(request.body);
      if (!body.success || body.data.manifestUrl !== installUrlOf(userId)) {
        return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
      }
      if (!(await getEntitlement(userId))) {
        return reply.status(403).send({ error: 'Auto-sync requires a supporter subscription', code: 'NOT_ENTITLED' });
      }
      const stremioUserId = stremioUserIdOf(userId);
      if (!stremioUserId) return { status: 'not-linked' };
      try {
        // Native Sync stays only on the Stremio Profiles the member chose (ADR 0007).
        const user = findMemberById(userId);
        const choices = user ? getUserPreferences(user)?.nativeSyncProfiles : undefined;
        const { status, profiles } = await autoSyncStremboxd(stremioUserId, body.data.manifestUrl, choices);
        return { status, leftBehind: profiles?.leftBehind ?? [], ...(profiles?.unchecked && { unchecked: true }) };
      } catch (error) {
        // The relay no longer holds this member's Stremio key.
        if (error instanceof RelayRejectedError && error.status === 404) return { status: 'not-linked' };
        if (error instanceof RelayRejectedError || error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
        throw error;
      }
    },
  );

  /**
   * The member's Stremio Profiles, for the Native Sync switches of /configure (ADR 0007). The relay
   * checks them first, so a profile still holding Native Sync against the member's choice is one it
   * could not correct. None for anyone the relay cannot reach, or with a single profile.
   */
  app.get(
    '/unseen/stremio/profiles',
    { preHandler: sessionMiddleware, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request) => {
      const userId = request.userPayload!.sub;
      const stremioUserId = stremioUserIdOf(userId);
      if (!stremioUserId) return { linked: false, profiles: [] };
      if (!(await getEntitlement(userId))) return { linked: true, profiles: [] };
      const manifestUrl = installUrlOf(userId);
      const user = findMemberById(userId);
      const choices = user ? getUserPreferences(user)?.nativeSyncProfiles : undefined;
      const notLinked = (error: unknown) => error instanceof RelayRejectedError && error.status === 404;
      try {
        await checkStremioProfiles(stremioUserId, manifestUrl, choices);
      } catch (error) {
        if (notLinked(error)) return { linked: false, profiles: [] };
        // The list still says what each profile holds.
      }
      try {
        const { profiles } = await listStremioProfiles(stremioUserId, manifestUrl);
        // Still on in Stremio against the member's saved choice, after the check: it could not be turned off.
        const wanted = (profile: { key: string; main: boolean }) => (profile.main ? choices?.main !== false : choices?.others?.[profile.key] === true);
        return { linked: true, profiles: profiles.map((profile) => ({ ...profile, stuck: profile.nativeSync === true && !wanted(profile) })) };
      } catch (error) {
        return { linked: !notLinked(error), profiles: [] };
      }
    },
  );

  app.post(
    '/unseen/stremio/link-codes',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      try {
        const linkCode = await createStremioLinkCode();
        const ticket = await signJwtToken({ purpose: LINK_TICKET_PURPOSE, code: linkCode.code }, LINK_TICKET_TTL);
        return { ...linkCode, ticket };
      } catch (error) {
        if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
        throw error;
      }
    },
  );

  app.post(
    '/unseen/stremio/links',
    { preHandler: optionalAccountSessionMiddleware, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = linkBodySchema.safeParse(request.body);
      const code = body.success ? await codeFromTicket(body.data.ticket) : null;
      if (!code) return reply.status(400).send({ error: 'Invalid or expired link ticket', code: 'INVALID_TICKET' });

      try {
        const link = await readStremioLink(code);
        if (link.status === 'pending') return { status: 'pending' };

        const user = await signInWithPlatform('stremio', link.stremioUserId, request.accountUser ?? null);
        return { status: 'linked', token: await startUnseenSession(reply, user) };
      } catch (error) {
        if (error instanceof AccountLinkError) return sendAccountLinkError(reply, error);
        if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
        throw error;
      }
    },
  );

  app.post(
    '/unseen/nuvio/link-codes',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      try {
        const { deviceCode, nonce, ...shown } = await startNuvioPairing();
        const ticket = await signJwtToken({ purpose: NUVIO_TICKET_PURPOSE, deviceCode, nonce }, LINK_TICKET_TTL);
        return { ...shown, ticket };
      } catch (error) {
        if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
        throw error;
      }
    },
  );

  app.post(
    '/unseen/nuvio/links',
    { preHandler: optionalAccountSessionMiddleware, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = linkBodySchema.safeParse(request.body);
      const pairing = body.success ? await pairingFromTicket(body.data.ticket) : null;
      if (!pairing) return reply.status(400).send({ error: 'Invalid or expired link ticket', code: 'INVALID_TICKET' });

      try {
        const link = await readNuvioLink(pairing.deviceCode, pairing.nonce);
        if (link.status !== 'linked') return { status: link.status };
        const user = await signInWithPlatform('nuvio', link.nuvioUserId, request.accountUser ?? null);
        return { status: 'linked', token: await startUnseenSession(reply, user) };
      } catch (error) {
        if (error instanceof AccountLinkError) return sendAccountLinkError(reply, error);
        if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
        throw error;
      }
    },
  );
}
