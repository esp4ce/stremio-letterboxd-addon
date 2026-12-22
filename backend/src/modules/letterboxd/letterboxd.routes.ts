import { callTokenEndpoint } from '../../lib/token-endpoint.js';
import { siteOnly } from '../../middleware/site-only.middleware.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { resolveFilmQuerySchema, filmRatingQuerySchema } from './letterboxd.schemas.js';
import {
  resolveFilm,
  getFilmRating,
  parseLetterboxdListUrl,
  resolveExternalList,
  resolveListById,
} from './letterboxd.service.js';
import { parseShortLink, NOT_A_LIST_SHORT_LINK } from '../../lib/list-id.js';
import { verifyUserToken } from '../../lib/jwt.js';
import { sessionMiddleware } from '../../middleware/auth.middleware.js';
import {
  findMemberById,
  getDecryptedRefreshToken,
} from '../../db/repositories/user.repository.js';
import {
  createAuthenticatedClient,
  refreshAccessToken,
} from './letterboxd.client.js';
import { updateUser } from '../../db/repositories/user.repository.js';
import { sendUpstreamFailure } from '../auth/auth.service.js';
import { createChildLogger } from '../../lib/logger.js';

const logger = createChildLogger('letterboxd-routes');

async function getClientFromToken(userToken: string) {
  const payload = await verifyUserToken(userToken);
  if (!payload) {
    return null;
  }

  const user = findMemberById(payload.sub);
  // A token is only good while it was issued after the user's revocation
  // cut-off — see sessionMiddleware, which enforces the same check.
  if (!user || (payload.iat ?? 0) <= user.session_epoch) {
    return null;
  }

  return getClientForUserId(payload.sub);
}

async function getClientForUserId(userId: string) {
  const user = findMemberById(userId);
  if (!user) {
    return null;
  }

  const refreshToken = getDecryptedRefreshToken(user);
  const tokens = await callTokenEndpoint('refresh_token', () => refreshAccessToken(refreshToken));

  updateUser(user.id, {
    refreshToken: tokens.refresh_token,
    tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
  });

  const client = createAuthenticatedClient(
    tokens.access_token,
    tokens.refresh_token,
    user.letterboxd_id,
    (newTokens) => {
      updateUser(user.id, {
        refreshToken: newTokens.refresh_token,
        tokenExpiresAt: new Date(Date.now() + newTokens.expires_in * 1000),
      });
    }
  );

  return { client, user };
}

export async function letterboxdRoutes(app: FastifyInstance) {
  // Every route here is called by the sites alone.
  app.addHook('preValidation', siteOnly);

  app.get(
    '/v1/resolve-film',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            year: { type: 'number' },
            imdbId: { type: 'string' },
            tmdbId: { type: 'string' },
          },
        },
      },
    },
    async (
      request: FastifyRequest<{
        Querystring: {
          title?: string;
          year?: number;
          imdbId?: string;
          tmdbId?: string;
        };
        Headers: { authorization?: string };
      }>,
      reply
    ) => {
      const authHeader = request.headers.authorization;
      if (!authHeader?.startsWith('Bearer ')) {
        return reply.status(401).send({ error: 'Missing authorization header' });
      }

      const userToken = authHeader.slice(7);
      try {
        const result = await getClientFromToken(userToken);

        if (!result) {
          return reply.status(401).send({ error: 'Invalid or expired token' });
        }

        const query = resolveFilmQuerySchema.safeParse(request.query);
        if (!query.success) {
          return reply.status(400).send({ error: query.error.issues });
        }

        if (!query.data.title && !query.data.imdbId && !query.data.tmdbId) {
          return reply
            .status(400)
            .send({ error: 'At least one of title, imdbId, or tmdbId is required' });
        }

        const film = await resolveFilm(result.client, query.data);

        if (!film) {
          return reply.status(404).send({ error: 'Film not found' });
        }

        return film;
      } catch (error) {
        if (sendUpstreamFailure(reply, error)) return reply;
        throw error;
      }
    }
  );

  app.get(
    '/v1/film-rating',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            filmId: { type: 'string' },
          },
          required: ['filmId'],
        },
      },
    },
    async (
      request: FastifyRequest<{
        Querystring: { filmId: string };
        Headers: { authorization?: string };
      }>,
      reply
    ) => {
      const authHeader = request.headers.authorization;
      if (!authHeader?.startsWith('Bearer ')) {
        return reply.status(401).send({ error: 'Missing authorization header' });
      }

      const userToken = authHeader.slice(7);
      try {
        const result = await getClientFromToken(userToken);

        if (!result) {
          return reply.status(401).send({ error: 'Invalid or expired token' });
        }

        const query = filmRatingQuerySchema.safeParse(request.query);
        if (!query.success) {
          return reply.status(400).send({ error: query.error.issues });
        }

        const rating = await getFilmRating(
          result.client,
          query.data.filmId,
          result.user.letterboxd_id
        );

        return rating;
      } catch (error) {
        if (sendUpstreamFailure(reply, error)) return reply;
        throw error;
      }
    }
  );

  app.post(
    '/letterboxd/resolve-list',
    {
      preHandler: sessionMiddleware,
      schema: {
        body: {
          type: 'object',
          properties: {
            url: { type: 'string' },
          },
          required: ['url'],
        },
      },
    },
    async (
      request: FastifyRequest<{
        Body: { url: string };
      }>,
      reply
    ) => {
      const { url } = request.body;

      try {
        // A short link is read by ID with the app token: the member's client is not needed.
        const shortLink = parseShortLink(url);
        if (shortLink) {
          if (shortLink.kind !== 'list') {
            return reply.status(400).send({ error: NOT_A_LIST_SHORT_LINK });
          }
          const list = await resolveListById(shortLink.id);
          if (!list) {
            return reply.status(404).send({ error: 'List not found' });
          }
          return list;
        }

        const result = await getClientForUserId(request.userPayload!.sub);
        if (!result) {
          return reply.status(401).send({ error: 'Invalid or expired token' });
        }

        const parsed = parseLetterboxdListUrl(url);
        if (!parsed) {
          return reply
            .status(400)
            .send({ error: 'Invalid Letterboxd list URL. Expected format: letterboxd.com/username/list/list-name/' });
        }

        const list = await resolveExternalList(
          result.client,
          parsed.username,
          parsed.slug
        );

        if (!list) {
          return reply.status(404).send({ error: 'List not found' });
        }

        return list;
      } catch (error) {
        // Same answer as /auth/login when upstream (or the token-endpoint limiter) refuses.
        if (sendUpstreamFailure(reply, error)) return reply;
        logger.error({ err: error }, 'resolve-list failed');
        return reply.status(500).send({ error: 'Failed to resolve list' });
      }
    }
  );
}
