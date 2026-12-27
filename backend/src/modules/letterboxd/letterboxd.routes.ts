import { callTokenEndpoint } from '../../lib/token-endpoint.js';
import { siteOnly } from '../../middleware/site-only.middleware.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  parseLetterboxdListUrl,
  resolveExternalList,
  resolveListById,
} from './letterboxd.service.js';
import { parseShortLink, NOT_A_LIST_SHORT_LINK } from '../../lib/list-id.js';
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
