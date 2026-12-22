import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  findMemberById,
  findUserByLetterboxdUsername,
  getUserPreferences,
  markInstalled,
  type UserPreferences,
} from '../../db/repositories/user.repository.js';
import {
  FilmRelationshipUpdate,
  type FilmRelationship,
  getList as rawGetList,
  getMember as rawGetMember,
  type UserList,
} from '../letterboxd/letterboxd.client.js';
import {
  generateManifest,
  generateDynamicManifest,
  generatePublicManifest,
} from './stremio.service.js';
import {
  buildLetterboxdStreams,
  findFilmByImdb,
  getRawCinemetaMeta,
  getCommunityRating,
  getPopularReviewsText,
} from './meta.service.js';
import { generateRatedPoster, isAllowedPosterUrl } from './poster.service.js';
import { getReinstallPoster } from './reinstall-poster.js';
import { createChildLogger } from '../../lib/logger.js';
import {
  listNameCache,
  contributorNameCache,
  contributorCacheKey,
  invalidateUserCatalogs,
  userRatingCache,
} from '../../lib/cache.js';
import { optionalUpstream } from '../../lib/retry.js';
import { knownLetterboxdId } from '../../lib/film-id-map.js';
import { trackEvent, type EventType } from '../../lib/metrics.js';
import { generateAnonId } from '../../lib/anonymous-id.js';
import { appClient, callWithAppToken } from '../../lib/app-client.js';
import { type PublicConfig } from '../../lib/config-encoding.js';
import { admitConfig, type ConfigAdmission } from '../../lib/config-admission.js';
import { catalogRouteConfig } from '../../middleware/rate-limit.js';
import { serverConfig, polarConfig } from '../../config/index.js';
import { getEntitlement } from '../billing/billing.service.js';
import { resolveStreamActions, hasStreamAction, isDiaryUndecided } from './stream-actions.js';
import { verifyAction } from '../../lib/action-sign.js';

// ─── Sub-modules ──────────────────────────────────────────────────────────────

import { handleCatalogRequest, fetchUserLists } from './catalog/catalog-fetcher.service.js';
import { handlePublicCatalogRequest, resolveMemberId, fetchPopularCatalogPublic, fetchTop250CatalogPublic, CATALOG_PAGE_SIZE } from './catalog/public-catalog-fetcher.service.js';
import { parseCombinedFilter, filterUnreleasedFilms, sliceReleased } from './catalog/catalog-filter.js';
import { sortUpstreamServes } from './catalog/upstream-sorts.js';
import { getFullPublicCatalogFromCache } from './catalog/catalog-cache-keys.js';
import { sendHtml, buildErrorPage, buildActionSuccessPage, buildRatingPage, buildRedirectPage, CONFIGURE_PAGE_URL } from './action/action-html.js';
import { createClientForUser, SessionExpiredError } from './user-client.service.js';
import { registerDiaryActionRoutes } from './action/diary-action.routes.js';
import { isNativeSyncActive } from '../native-sync/native-sync.gate.js';
import { applyWatchFlag } from '../watched-library/watched-library.service.js';
import { isWatchedCatalogActive } from '../watched-library/watched-catalog.gate.js';
import { localizeFilmPage, resolveMetadataLanguage } from './metadata-language.js';

const logger = createChildLogger('stremio-routes');

// ─── Constants ────────────────────────────────────────────────────────────────

const CATALOG_EVENT_MAP: Record<string, EventType> = {
  'letterboxd-popular': 'catalog_popular',
  'letterboxd-top250': 'catalog_top250',
  'letterboxd-watchlist': 'catalog_watchlist',
};

function catalogIdToEvent(id: string): EventType {
  return CATALOG_EVENT_MAP[id] ?? (id.startsWith('letterboxd-list-') ? 'catalog_list' : 'catalog_popular');
}

/** Track a Tier 1 event — resolve user_id from DB if username known, else anonymous fallback */
function trackTier1(
  event: EventType,
  cfg: PublicConfig,
  request: FastifyRequest,
  extra?: Record<string, unknown>,
): void {
  const userId = cfg.u ? findUserByLetterboxdUsername(cfg.u)?.id : undefined;
  trackEvent(event, userId, { tier: 1, ...extra }, userId ? undefined : generateAnonId(request));
}

const GLOBAL_CATALOG_MAX_AGE = 3600;
const CONFIG_CATALOG_MAX_AGE = 300;
const USER_MANIFEST_MAX_AGE = 300;

function withCatalogCache<T extends { metas: unknown[] }>(reply: FastifyReply, result: T, maxAge: number): T {
  // Empty metas may hide a swallowed upstream failure: don't let clients cache it.
  if (result.metas.length > 0) reply.header('Cache-Control', `public, max-age=${maxAge}`);
  return result;
}

const IMDB_REGEX = /^tt\d{1,10}$/;

const actionParamsSchema = {
  type: 'object' as const,
  properties: {
    userId: { type: 'string' as const, pattern: '^[0-9a-f]{32}$' },
    action: { type: 'string' as const, enum: ['watched', 'liked', 'watchlist'] },
    filmId: { type: 'string' as const, pattern: '^[a-zA-Z0-9]+$' },
  },
  required: ['userId', 'action', 'filmId'] as const,
};

const rateParamsSchema = {
  type: 'object' as const,
  properties: {
    userId: { type: 'string' as const, pattern: '^[0-9a-f]{32}$' },
    filmId: { type: 'string' as const, pattern: '^[a-zA-Z0-9]+$' },
  },
  required: ['userId', 'filmId'] as const,
};

// ─── Tier 2: List/watchlist name resolvers ────────────────────────────────────

async function resolveListNames(listIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  await Promise.all(
    listIds.map(async (id) => {
      const cached = listNameCache.get(id);
      if (cached) { names.set(id, cached); return; }
      try {
        const list = await callWithAppToken((token) => rawGetList(token, id));
        listNameCache.set(id, list.name);
        names.set(id, list.name);
      } catch {
        // Fallback: keep ID as name
      }
    }),
  );
  return names;
}

/** Resolve friendly names for sort-variant lists that aren't in the fetched or external list sets. */
async function resolveOrphanListNames(
  preferences: UserPreferences | null,
  lists: UserList[],
): Promise<Map<string, string> | undefined> {
  const orphanListIds = Object.keys(preferences?.sortVariants || {})
    .filter((k) => k.startsWith('letterboxd-list-'))
    .map((k) => k.slice('letterboxd-list-'.length))
    .filter(
      (id) =>
        !preferences?.externalLists.some((e) => e.id === id) &&
        !lists.some((l) => l.id === id),
    );
  return orphanListIds.length > 0 ? resolveListNames(orphanListIds) : undefined;
}

/** The member's own lists as the manifest needs them, without asking upstream. */
function listsFromPreferences(preferences: UserPreferences): UserList[] {
  return preferences.ownLists.map((id) => ({
    id,
    name: listNameCache.get(id) ?? preferences.catalogNames?.[`letterboxd-list-${id}`] ?? 'Letterboxd list',
    filmCount: 0,
  }));
}

function resolveContributorNames(
  entries: Array<{ t: 'd' | 'a' | 's'; id: string }>,
): Map<string, string> {
  const names = new Map<string, string>();
  for (const entry of entries) {
    const key = contributorCacheKey(entry.t, entry.id);
    names.set(key, contributorNameCache.get(key) ?? `Contributor ${entry.id}`);
  }
  return names;
}

// ─── Route registration ───────────────────────────────────────────────────────

const REINSTALL_MESSAGE = `This install link is no longer served. Install Stremboxd again from ${CONFIGURE_PAGE_URL}`;

/** A config that is not served: a bad request as ever, or refused with where to install again. */
function sendNotServed(reply: FastifyReply, outcome: Exclude<ConfigAdmission['outcome'], 'served'>) {
  if (outcome === 'invalid') return reply.status(400).send({ error: 'Invalid config' });
  // Stremio Web and other browser clients read the answer.
  reply.header('Access-Control-Allow-Origin', '*');
  return reply.status(403).send({ error: REINSTALL_MESSAGE });
}

/**
 * The catalog of a config no longer served: one item telling where to install again, where an
 * error would only show a failed row. Following pages, searches and sorts are empty, so the item
 * is shown once.
 */
function sendReinstallCatalog(reply: FastifyReply, extra: string | undefined) {
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Content-Type', 'application/json');
  reply.header('Cache-Control', `public, max-age=${CONFIG_CATALOG_MAX_AGE}`);
  if (extra !== undefined) return reply.send({ metas: [] });
  return reply.send({
    metas: [
      {
        id: 'stremboxd-reinstall',
        type: 'movie',
        // Short enough to show whole under the poster, which carries the message itself.
        name: 'Reinstall from stremboxd.com',
        poster: `${serverConfig.publicUrl}/reinstall-poster.png`,
        posterShape: 'poster',
        description: REINSTALL_MESSAGE,
      },
    ],
  });
}

export interface StremioRoutesOptions {
  /** Whether the config of an install URL is served; the settings' admission by default. */
  admitConfig?: (segment: string) => ConfigAdmission;
}

export async function stremioRoutes(app: FastifyInstance, options: StremioRoutesOptions = {}) {
  const admit = options.admitConfig ?? admitConfig;

  registerDiaryActionRoutes(app);

  // The poster of the item a config no longer served gets in its catalogs (sendReinstallCatalog).
  app.get('/reinstall-poster.png', async (_request, reply) => {
    const poster = await getReinstallPoster();
    return reply
      .header('Content-Type', 'image/png')
      .header('Cache-Control', 'public, max-age=86400')
      .send(poster);
  });


  // ═══════════════════════════════════════════════════════════════════════════
  // Poster Proxy: Rating badge overlay on poster images
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/poster',
    { config: { rateLimit: false } },
    async (
      request: FastifyRequest<{ Querystring: { url?: string; rating?: string; by?: string } }>,
      reply,
    ) => {
      const { url, rating: ratingStr, by } = request.query;

      if (!url || (!ratingStr && !by)) {
        return reply.status(400).send({ error: 'Missing url or rating parameter' });
      }

      let rating: number | undefined;
      if (ratingStr) {
        rating = parseFloat(ratingStr);
        if (isNaN(rating) || rating < 0 || rating > 5) {
          return reply.status(400).send({ error: 'Rating must be between 0 and 5' });
        }
      }

      if (by !== undefined && (typeof by !== 'string' || by.length > 200)) {
        return reply.status(400).send({ error: 'Invalid by parameter' });
      }

      if (!isAllowedPosterUrl(url)) {
        return reply.status(400).send({ error: 'Invalid poster URL' });
      }

      try {
        const imageBuffer = await generateRatedPoster(url, rating, by);
        return reply
          .header('Content-Type', 'image/jpeg')
          .header('Cache-Control', 'public, max-age=2592000, immutable')
          .send(imageBuffer);
      } catch (error) {
        logger.error({ err: error, url, rating }, 'Failed to generate rated poster');
        return reply.status(500).send({ error: 'Failed to generate poster' });
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Tier 1: Generic public catalogs (Popular + Top 250)
  // ═══════════════════════════════════════════════════════════════════════════

  app.get('/catalog/movie/letterboxd-popular.json', async (_request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Content-Type', 'application/json');
    return withCatalogCache(reply, await fetchPopularCatalogPublic(0, true), GLOBAL_CATALOG_MAX_AGE);
  });

  app.get(
    '/catalog/movie/letterboxd-popular/:extra.json',
    async (request: FastifyRequest<{ Params: { extra: string } }>, reply) => {
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');
      const { skip, sort, isShuffle, isReleasedOnly, includeGenre, decade } = parseCombinedFilter(request.params.extra);
      const effectiveSort = isShuffle ? 'Shuffle' : sortUpstreamServes('letterboxd-popular', sort);
      const { metas } = await fetchPopularCatalogPublic(skip, true, effectiveSort, includeGenre, decade);
      if (!isReleasedOnly) return withCatalogCache(reply, { metas }, GLOBAL_CATALOG_MAX_AGE);
      const full = await getFullPublicCatalogFromCache('letterboxd-popular', true, effectiveSort, undefined, includeGenre, decade);
      return withCatalogCache(
        reply,
        { metas: full ? sliceReleased(full, skip, CATALOG_PAGE_SIZE, true) : filterUnreleasedFilms(metas, true) },
        GLOBAL_CATALOG_MAX_AGE,
      );
    },
  );

  app.get('/catalog/movie/letterboxd-top250.json', async (_request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Content-Type', 'application/json');
    return withCatalogCache(reply, await fetchTop250CatalogPublic(0, true), GLOBAL_CATALOG_MAX_AGE);
  });

  app.get(
    '/catalog/movie/letterboxd-top250/:extra.json',
    async (request: FastifyRequest<{ Params: { extra: string } }>, reply) => {
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');
      const { skip, sort, isShuffle, isReleasedOnly, includeGenre, decade } = parseCombinedFilter(request.params.extra);
      const effectiveSort = isShuffle ? 'Shuffle' : sortUpstreamServes('letterboxd-top250', sort);
      const { metas } = await fetchTop250CatalogPublic(skip, true, effectiveSort, includeGenre, decade);
      if (!isReleasedOnly) return withCatalogCache(reply, { metas }, GLOBAL_CATALOG_MAX_AGE);
      const full = await getFullPublicCatalogFromCache('letterboxd-top250', true, effectiveSort, undefined, includeGenre, decade);
      return withCatalogCache(
        reply,
        { metas: full ? sliceReleased(full, skip, CATALOG_PAGE_SIZE, true) : filterUnreleasedFilms(metas, true) },
        GLOBAL_CATALOG_MAX_AGE,
      );
    },
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Tier 2: Config-based public routes
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/:config/manifest.json',
    async (request: FastifyRequest<{ Params: { config: string } }>, reply) => {
      const admission = admit(request.params.config);
      if (admission.outcome !== 'served') return sendNotServed(reply, admission.outcome);
      const cfg = admission.config;

      trackTier1('manifest_view', cfg, request);
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');
      reply.header('Cache-Control', 'public, max-age=3600');

      let displayName: string | undefined;
      if (cfg.u) {
        try {
          const member = await callWithAppToken((token) => rawGetMember(token, cfg.u!));
          displayName = member.displayName || member.username;
        } catch {
          displayName = cfg.u;
        }
      }

      const sortKeys = Object.keys(cfg.s || {});
      const orphanListIds = sortKeys
        .filter((k) => k.startsWith('letterboxd-list-'))
        .map((k) => k.slice('letterboxd-list-'.length))
        .filter((id) => !cfg.l.includes(id));
      const allListIds = [...cfg.l, ...orphanListIds];
      const listNames = allListIds.length > 0 ? await resolveListNames(allListIds) : undefined;
      const contributorNames = cfg.f?.length ? resolveContributorNames(cfg.f) : undefined;

      const orphanWatchlistUsers = sortKeys
        .filter((k) => k.startsWith('letterboxd-watchlist-'))
        .map((k) => k.slice('letterboxd-watchlist-'.length));
      const allWatchlistUsers = [...new Set([...(cfg.w || []), ...orphanWatchlistUsers])];

      let watchlistNames: Map<string, string> | undefined;
      if (allWatchlistUsers.length > 0) {
        watchlistNames = new Map<string, string>();
        await Promise.all(
          allWatchlistUsers.map(async (username) => {
            try {
              const member = await callWithAppToken((token) => rawGetMember(token, username));
              watchlistNames!.set(username, member.displayName || member.username);
            } catch {
              watchlistNames!.set(username, username);
            }
          }),
        );
      }

      return generatePublicManifest(cfg, displayName, listNames, watchlistNames, contributorNames);
    },
  );

  app.get(
    '/:config/configure',
    async (_request: FastifyRequest<{ Params: { config: string } }>, reply) => {
      return sendHtml(reply, buildRedirectPage(CONFIGURE_PAGE_URL));
    },
  );

  app.get(
    '/:config/catalog/movie/:id.json',
    catalogRouteConfig,
    async (request: FastifyRequest<{ Params: { config: string; id: string } }>, reply) => {
      const admission = admit(request.params.config);
      if (admission.outcome === 'reinstall') return sendReinstallCatalog(reply, undefined);
      if (admission.outcome !== 'served') return sendNotServed(reply, admission.outcome);
      const cfg = admission.config;

      trackTier1(catalogIdToEvent(request.params.id), cfg, request, { catalog: request.params.id });
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');

      const memberId = cfg.u ? await resolveMemberId(cfg.u) : null;
      return withCatalogCache(
        reply,
        await handlePublicCatalogRequest(cfg, request.params.id, undefined, memberId),
        CONFIG_CATALOG_MAX_AGE,
      );
    },
  );

  app.get(
    '/:config/catalog/movie/:id/:extra.json',
    catalogRouteConfig,
    async (request: FastifyRequest<{ Params: { config: string; id: string; extra: string } }>, reply) => {
      const admission = admit(request.params.config);
      if (admission.outcome === 'reinstall') return sendReinstallCatalog(reply, request.params.extra);
      if (admission.outcome !== 'served') return sendNotServed(reply, admission.outcome);
      const cfg = admission.config;

      trackTier1(catalogIdToEvent(request.params.id), cfg, request, { catalog: request.params.id });
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');

      const memberId = cfg.u ? await resolveMemberId(cfg.u) : null;
      return withCatalogCache(
        reply,
        await handlePublicCatalogRequest(cfg, request.params.id, request.params.extra, memberId),
        CONFIG_CATALOG_MAX_AGE,
      );
    },
  );

  // Meta Route: Tier 2 — pass-through Cinemeta (no auth required)
  app.get(
    '/:config/meta/movie/:imdbId.json',
    async (request: FastifyRequest<{ Params: { config: string; imdbId: string } }>, reply) => {
      const { imdbId } = request.params;
      if (!IMDB_REGEX.test(imdbId)) return reply.status(400).send({ error: 'Invalid IMDb ID' });

      const admission = admit(request.params.config);
      if (admission.outcome !== 'served') return sendNotServed(reply, admission.outcome);

      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');
      reply.header('Cache-Control', 'public, max-age=3600');

      const rawMeta = await getRawCinemetaMeta(imdbId);
      if (!rawMeta) return { meta: null };

      const meta: Record<string, unknown> = { ...rawMeta };
      meta['behaviorHints'] = {
        ...(meta['behaviorHints'] as Record<string, unknown> || {}),
        defaultVideoId: imdbId,
      };

      const letterboxdId = knownLetterboxdId(imdbId);
      if (letterboxdId) {
        const existingLinks = (meta['links'] as Array<Record<string, string>>) || [];
        existingLinks.push({
          name: 'Letterboxd',
          category: 'Letterboxd',
          url: `https://letterboxd.com/film/${letterboxdId}/`,
        });
        meta['links'] = existingLinks;
      }

      return { meta };
    },
  );

  // Some clients append manifest.json twice. Redirect to the canonical path rebuilt
  // from the (re-encoded) param only, never from the raw URL: same-origin, no
  // generic path normalisation.
  app.get(
    '/:config/manifest.json/manifest.json',
    async (request: FastifyRequest<{ Params: { config: string } }>, reply) =>
      reply.redirect(`/${encodeURIComponent(request.params.config)}/manifest.json`, 308),
  );

  app.get(
    '/stremio/:userId/manifest.json/manifest.json',
    async (request: FastifyRequest<{ Params: { userId: string } }>, reply) =>
      reply.redirect(`/stremio/${encodeURIComponent(request.params.userId)}/manifest.json`, 308),
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Tier 3: User-authenticated routes
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/stremio/:userId/manifest.json',
    async (request: FastifyRequest<{ Params: { userId: string } }>, reply) => {
      const { userId } = request.params;
      const user = findMemberById(userId);
      if (!user) {
        logger.warn({ userId }, 'User not found for manifest');
        return reply.status(404).send({ error: 'User not found' });
      }

      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');

      // Kept when the session has expired: the library is then served frozen.
      const watchedCheck = isWatchedCatalogActive(user.id, getUserPreferences(user));

      try {
        const [lists, watched] = await Promise.all([fetchUserLists(user), watchedCheck]);
        const preferences = getUserPreferences(user);
        const orphanListNames = await resolveOrphanListNames(preferences, lists);
        const nativeSync = await isNativeSyncActive(user.id, preferences);
        const manifest = generateDynamicManifest(
          { username: user.letterboxd_username, displayName: user.letterboxd_display_name },
          lists,
          preferences,
          orphanListNames,
          { nativeSync, watched },
        );
        trackEvent('manifest_view', userId, { tier: 2 });
        if (markInstalled(userId)) trackEvent('install', userId);
        logger.info(
          { username: user.letterboxd_username, listsCount: lists.length, hasPreferences: !!preferences },
          'Dynamic manifest generated',
        );
        reply.header('Cache-Control', `public, max-age=${USER_MANIFEST_MAX_AGE}`);
        return manifest;
      } catch (error) {
        // Session expired: keep external lists + preferences instead of the static manifest.
        const preferences = getUserPreferences(user);
        if (error instanceof SessionExpiredError && preferences) {
          logger.warn({ userId }, 'Session expired — dynamic manifest without own lists');
          const orphanListNames = await resolveOrphanListNames(preferences, []);
          return generateDynamicManifest(
            { username: user.letterboxd_username, displayName: user.letterboxd_display_name },
            [],
            preferences,
            orphanListNames,
            { watched: await watchedCheck },
          );
        }
        // Keep every catalog id, in the member's order: Stremio drops the board position
        // of a catalog missing from the manifest and re-adds it at the very bottom.
        if (preferences) {
          logger.warn({ userId, err: error instanceof Error ? error.message : 'unknown' }, 'Lists unavailable — manifest built from preferences');
          return generateDynamicManifest(
            { username: user.letterboxd_username, displayName: user.letterboxd_display_name },
            listsFromPreferences(preferences),
            preferences,
            undefined,
            { watched: await watchedCheck },
          );
        }
        logger.error({ error, userId }, 'Failed to fetch user lists, using static manifest');
        return generateManifest({
          username: user.letterboxd_username,
          displayName: user.letterboxd_display_name,
        });
      }
    },
  );

  app.get(
    '/stremio/:userId/configure',
    async (_request: FastifyRequest<{ Params: { userId: string } }>, reply) => {
      return sendHtml(reply, buildRedirectPage(CONFIGURE_PAGE_URL));
    },
  );

  app.get(
    '/stremio/:userId/catalog/:type/:id.json',
    catalogRouteConfig,
    async (request: FastifyRequest<{ Params: { userId: string; type: string; id: string } }>, reply) => {
      const { userId, type, id } = request.params;
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');
      try {
        return await handleCatalogRequest(userId, type, id);
      } catch {
        return reply.status(404).send({ error: 'User not found' });
      }
    },
  );

  app.get(
    '/stremio/:userId/catalog/:type/:id/:extra.json',
    catalogRouteConfig,
    async (
      request: FastifyRequest<{ Params: { userId: string; type: string; id: string; extra: string } }>,
      reply,
    ) => {
      const { userId, type, id, extra } = request.params;
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');
      try {
        return await handleCatalogRequest(userId, type, id, extra);
      } catch {
        return reply.status(404).send({ error: 'User not found' });
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Stream Route: Letterboxd info & actions as streams
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/stremio/:userId/stream/:type/:id.json',
    async (
      request: FastifyRequest<{ Params: { userId: string; type: string; id: string } }>,
      reply,
    ) => {
      const { userId, type, id } = request.params;
      const user = findMemberById(userId);
      if (!user) return reply.status(404).send({ streams: [] });

      logger.info({ type, id, username: user.letterboxd_username }, 'Stream request');
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');

      if (type !== 'movie') return { streams: [] };

      const imdbId = id.replace(/\.json$/, '');
      try {
        trackEvent('stream', userId, { imdbId });
        const preferences = getUserPreferences(user);
        const showRatings = preferences?.showRatings !== false;
        const freeActions = resolveStreamActions(preferences);
        // Stream State is a Supporter perk, and an undecided Diary is on for Supporters only.
        const needsState =
          showRatings || freeActions.rate || freeActions.watched || freeActions.liked || freeActions.watchlist;
        const entitled = (needsState || isDiaryUndecided(preferences)) && (await getEntitlement(user.id));
        const actions = entitled ? resolveStreamActions(preferences, { entitled }) : freeActions;
        // Nothing to show: skip the member token, the scarcest upstream budget.
        if (!hasStreamAction(actions) && !showRatings) {
          return { streams: [] };
        }
        // Free members are served with the app token: no member token. Diary alone needs no state.
        const withState = needsState && entitled;
        const client = withState ? await createClientForUser(user) : appClient();
        const streams = await buildLetterboxdStreams(client, imdbId, user.id, { actions, showRatings, withState });
        logger.info({ imdbId, streamCount: streams.length }, 'Letterboxd streams returned');
        return { streams };
      } catch (error) {
        logger.error({ err: error, userId, imdbId }, 'Failed to fetch streams');
        return { streams: [] };
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Meta Route: Pass-through Cinemeta + Letterboxd poster badge (Tier 3)
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/stremio/:userId/meta/movie/:imdbId.json',
    async (request: FastifyRequest<{ Params: { userId: string; imdbId: string } }>, reply) => {
      const { userId, imdbId } = request.params;
      if (!IMDB_REGEX.test(imdbId)) return reply.status(400).send({ error: 'Invalid IMDb ID' });

      const user = findMemberById(userId);
      if (!user) return reply.status(404).send({ meta: null });

      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Content-Type', 'application/json');

      const rawMeta = await getRawCinemetaMeta(imdbId);
      if (!rawMeta) return { meta: null };

      let meta: Record<string, unknown> = { ...rawMeta };
      const metadataLanguage = await resolveMetadataLanguage(userId, getUserPreferences(user));
      if (metadataLanguage) meta = await localizeFilmPage(meta, imdbId, metadataLanguage);
      try {
        // Optional extras: under a rate limit they give up at once and wait behind the
        // calls member catalogs need, instead of holding slots for 7s of retries.
        await optionalUpstream(async () => {
          // Film, rating and reviews are the same for every member: no member token needed.
          const client = appClient();
          const letterboxdResult = await findFilmByImdb(client, imdbId);
          if (letterboxdResult) {
            const { letterboxdFilmId } = letterboxdResult;

            // Poster badge (non-critical)
            const metaPreferences = getUserPreferences(user);
            const showRatings = metaPreferences?.showRatings !== false;
            try {
              if (showRatings) {
                const { communityRating } = await getCommunityRating(client, letterboxdFilmId);
                if (communityRating !== null && rawMeta['poster']) {
                  meta['poster'] = `${serverConfig.publicUrl}/poster?url=${encodeURIComponent(rawMeta['poster'] as string)}&rating=${communityRating.toFixed(1)}`;
                }
              }
            } catch {
              // Rating lookup failed — skip badge
            }

            // Letterboxd film page link
            const existingLinks = (meta['links'] as Array<{ name: string; category: string; url: string }>) || [];
            existingLinks.push({
              name: 'Letterboxd',
              category: 'Letterboxd',
              url: `https://letterboxd.com/film/${letterboxdFilmId}/`,
            });
            meta['links'] = existingLinks;

            // Popular reviews
            const showReviews = metaPreferences?.showReviews !== false;
            if (showReviews) {
              try {
                const reviewsText = await getPopularReviewsText(client, letterboxdFilmId);
                if (reviewsText) {
                  const letterboxdUrl = `https://letterboxd.com/film/${letterboxdFilmId}/reviews/`;
                  const reviewLinks = reviewsText.split('\n\n').map((line) => ({
                    name: line,
                    category: 'Letterboxd Popular Reviews',
                    url: letterboxdUrl,
                  }));
                  meta['links'] = [...(meta['links'] as Array<Record<string, string>>), ...reviewLinks];
                }
              } catch {
                // Reviews fetch failed — skip
              }
            }
          }
        });
      } catch {
        // Non-critical — fall through to raw Cinemeta response
      }

      meta['behaviorHints'] = {
        ...(meta['behaviorHints'] as Record<string, unknown> || {}),
        defaultVideoId: imdbId,
      };

      return { meta };
    },
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Action Routes: Toggle watched/liked/watchlist on Letterboxd
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/action/:userId/:action/:filmId',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { params: actionParamsSchema } },
    async (
      request: FastifyRequest<{
        Params: { userId: string; action: string; filmId: string };
        Querystring: { set?: string; imdb?: string; tok?: string };
      }>,
      reply,
    ) => {
      const { userId, action, filmId } = request.params;
      const tok = request.query.tok;

      if (!tok || !verifyAction(userId, filmId, action, tok)) {
        return sendHtml(reply, buildErrorPage('Forbidden'), 403);
      }

      // Free members' buttons carry no state: the click reads it and inverts it.
      const requested = request.query.set === undefined ? undefined : request.query.set === 'true';
      const rawImdbId = request.query.imdb;
      const imdbId = rawImdbId && IMDB_REGEX.test(rawImdbId) ? rawImdbId : undefined;

      const user = findMemberById(userId);
      if (!user) {
        return sendHtml(reply, buildErrorPage('User not found', 'Please re-install the addon.'), 404);
      }

      logger.info({ userId, action, filmId, setValue: requested, imdbId }, 'Action request');

      try {
        const client = await createClientForUser(user);
        if (requested === undefined) {
          // Read now, then redirect to the same action with the target value: the page the
          // member lands on carries set=, so a reload or a second open repeats the same write
          // instead of undoing it.
          const target = !currentRelationshipValue(await client.getFilmRelationship(filmId), action);
          const query = `set=${target}${imdbId ? `&imdb=${imdbId}` : ''}&tok=${encodeURIComponent(tok)}`;
          return reply.redirect(`/action/${userId}/${action}/${filmId}?${query}`, 303);
        }
        const setValue = requested;

        const actionEventMap: Record<string, 'action_watched' | 'action_liked' | 'action_watchlist'> = {
          watched: 'action_watched',
          liked: 'action_liked',
          watchlist: 'action_watchlist',
        };
        const eventType = actionEventMap[action];
        if (eventType) trackEvent(eventType, userId, { filmId, setValue, ...(imdbId && { imdbId }) });

        const update: FilmRelationshipUpdate = {};
        if (action === 'watched') update.watched = setValue;
        if (action === 'liked') update.liked = setValue;
        if (action === 'watchlist') update.inWatchlist = setValue;

        const result = await client.updateFilmRelationship(filmId, update);
        if (action === 'watched') applyWatchFlag(userId, filmId, { watched: setValue });
        invalidateUserCatalogs(userId);
        userRatingCache.delete(`rating:${userId}:${filmId}`);

        const actionLabels: Record<string, { active: string; inactive: string }> = {
          watched: { active: 'Marked as watched', inactive: 'Removed from watched' },
          liked: { active: 'Liked', inactive: 'Unliked' },
          watchlist: { active: 'Added to watchlist', inactive: 'Removed from watchlist' },
        };
        const label = actionLabels[action]!;
        const message = setValue ? label.active : label.inactive;
        const stremioDeepLink = imdbId ? `stremio:///detail/movie/${imdbId}` : null;

        const statusParts: string[] = [];
        if (result.data.watched) statusParts.push('Watched');
        if (result.data.liked) statusParts.push('Liked');
        if (result.data.inWatchlist) statusParts.push('In Watchlist');
        const statusLine = statusParts.join(' · ');

        // One quiet mention, only when marking watched and not already a supporter.
        // getEntitlement fails closed (false), so a lookup failure just shows the line.
        const showUpsell = action === 'watched' && setValue && !(await getEntitlement(userId).catch(() => false));
        const upsell = showUpsell
          ? {
              text: 'Supporters add films to their Letterboxd diary, dated: automatically when they finish, or in one tap with the Diary button.',
              href: new URL('/pricing', polarConfig.frontendUrl).toString(),
            }
          : undefined;

        return sendHtml(
          reply,
          buildActionSuccessPage({
            message,
            statusLine: statusLine || undefined,
            stremioDeepLink,
            upsell,
            redirectDelaySeconds: upsell ? 3 : undefined,
          }),
        );
      } catch (error) {
        logger.error({ error, userId, action, filmId }, 'Failed to perform action');
        return sendHtml(reply, buildErrorPage('Action failed', 'Could not update Letterboxd. Please try again.'), 500);
      }
    },
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Rating Page: Show rating selection UI
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/action/:userId/rate/:filmId',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { params: rateParamsSchema } },
    async (
      request: FastifyRequest<{
        Params: { userId: string; filmId: string };
        Querystring: { imdb?: string; current?: string; name?: string; tok?: string };
      }>,
      reply,
    ) => {
      const { userId, filmId } = request.params;
      const tok = request.query.tok;

      if (!tok || !verifyAction(userId, filmId, 'rate', tok)) {
        return sendHtml(reply, buildErrorPage('Forbidden'), 403);
      }

      const rawImdbId = request.query.imdb;
      const imdbId = rawImdbId && IMDB_REGEX.test(rawImdbId) ? rawImdbId : undefined;
      let currentRating = request.query.current ? parseFloat(request.query.current) : null;
      const filmName = request.query.name || 'this film';

      const user = findMemberById(userId);
      if (!user) {
        return sendHtml(reply, buildErrorPage('User not found'), 404);
      }

      // Free members' Rate button carries no rating: read it on click so "Remove rating"
      // is still offered. A failed read only hides that option.
      if (!request.query.current) {
        try {
          const client = await createClientForUser(user);
          currentRating = (await client.getFilmRelationship(filmId)).rating ?? null;
        } catch (err) {
          logger.warn({ err, userId, filmId }, 'Could not read the current rating for the rate page');
        }
      }

      const safeFilmName = filmName
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

      const submitBase = `/action/${userId}/rate/${filmId}/submit?imdb=${imdbId || ''}&tok=${tok}&rating=`;
      const stremioDeepLink = imdbId ? `stremio:///detail/movie/${imdbId}` : null;

      return sendHtml(
        reply,
        buildRatingPage({ safeFilmName, submitBase, currentRating, stremioDeepLink }),
      );
    },
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // Rating Submit: Actually submit the rating
  // ═══════════════════════════════════════════════════════════════════════════

  app.get(
    '/action/:userId/rate/:filmId/submit',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { params: rateParamsSchema } },
    async (
      request: FastifyRequest<{
        Params: { userId: string; filmId: string };
        Querystring: { rating: string; imdb?: string; tok?: string };
      }>,
      reply,
    ) => {
      const { userId, filmId } = request.params;
      const tok = request.query.tok;

      if (!tok || !verifyAction(userId, filmId, 'rate', tok)) {
        return sendHtml(reply, buildErrorPage('Forbidden'), 403);
      }

      const { rating: ratingStr } = request.query;
      const rawImdbId = request.query.imdb;
      const imdbId = rawImdbId && IMDB_REGEX.test(rawImdbId) ? rawImdbId : undefined;

      const user = findMemberById(userId);
      if (!user) {
        return sendHtml(reply, buildErrorPage('User not found'), 404);
      }

      const isRemove = ratingStr === 'remove';
      const rating = isRemove ? null : parseFloat(ratingStr);

      logger.info({ userId, filmId, rating, isRemove, imdbId }, 'Rating submit request');
      trackEvent('action_rate', userId, { filmId, rating, isRemove, ...(imdbId && { imdbId }) });

      try {
        const client = await createClientForUser(user);
        const update: FilmRelationshipUpdate = { rating: isRemove ? null : rating };
        await client.updateFilmRelationship(filmId, update);
        applyWatchFlag(userId, filmId, { rating: update.rating ?? null });
        invalidateUserCatalogs(userId);
        userRatingCache.delete(`rating:${userId}:${filmId}`);

        const message = isRemove ? 'Rating removed' : `Rated &#9733; ${rating!.toFixed(1)}`;
        const stremioDeepLink = imdbId ? `stremio:///detail/movie/${imdbId}` : null;

        return sendHtml(reply, buildActionSuccessPage({ message, stremioDeepLink }));
      } catch (error) {
        logger.error({ error, userId, filmId, rating }, 'Failed to submit rating');
        return sendHtml(reply, buildErrorPage('Rating failed', 'Could not update Letterboxd. Please try again.'), 500);
      }
    },
  );
}

function currentRelationshipValue(relationship: FilmRelationship, action: string): boolean {
  if (action === 'watched') return relationship.watched;
  if (action === 'liked') return relationship.liked;
  return relationship.inWatchlist;
}
