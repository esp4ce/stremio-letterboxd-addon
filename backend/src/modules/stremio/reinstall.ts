import type { FastifyReply } from 'fastify';
import { serverConfig } from '../../config/index.js';
import { CONFIGURE_PAGE_URL } from './action/action-html.js';

export const REINSTALL_MESSAGE = `This install link is no longer served. Install Stremboxd again from ${CONFIGURE_PAGE_URL}`;

/** How long a client may keep the catalog of a link no longer served: short, so a link served again shows its films soon. */
const REINSTALL_CATALOG_MAX_AGE = 300;

// Short enough to show whole under the poster, which carries the message itself.
const REINSTALL_NAME = 'Reinstall from stremboxd.com';

/**
 * The catalog of an install link no longer served: one item telling where to install again, where
 * an error would only show a failed row. Following pages, searches and sorts are empty, so the
 * item is shown once.
 */
export function sendReinstallCatalog(reply: FastifyReply, extra: string | undefined) {
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Content-Type', 'application/json');
  reply.header('Cache-Control', `public, max-age=${REINSTALL_CATALOG_MAX_AGE}`);
  if (extra !== undefined) return reply.send({ metas: [] });
  return reply.send({
    metas: [
      {
        id: 'stremboxd-reinstall',
        type: 'movie',
        name: REINSTALL_NAME,
        poster: `${serverConfig.publicUrl}/reinstall-poster.png`,
        posterShape: 'poster',
        description: REINSTALL_MESSAGE,
      },
    ],
  });
}
