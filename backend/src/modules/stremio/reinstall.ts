import type { FastifyReply } from 'fastify';
import { serverConfig } from '../../config/index.js';
import { ADDON_VERSION } from './stremio.service.js';
import { CONFIGURE_PAGE_URL } from './action/action-html.js';

export const REINSTALL_MESSAGE = `This install link is no longer served. Install Stremboxd again from ${CONFIGURE_PAGE_URL}`;

/** How long a client may keep the catalog of a link no longer served: short, so a link served again shows its films soon. */
const REINSTALL_CATALOG_MAX_AGE = 300;

const REINSTALL_ID = 'stremboxd-reinstall';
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
        id: REINSTALL_ID,
        type: 'movie',
        name: REINSTALL_NAME,
        poster: `${serverConfig.publicUrl}/reinstall-poster.png`,
        posterShape: 'poster',
        description: REINSTALL_MESSAGE,
      },
    ],
  });
}

/**
 * The manifest of a member's install link no longer served: one catalog, which holds the item
 * above. It names no member and asks nothing upstream.
 */
export function sendReinstallManifest(reply: FastifyReply) {
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Content-Type', 'application/json');
  reply.header('Cache-Control', `public, max-age=${REINSTALL_CATALOG_MAX_AGE}`);
  return reply.send({
    id: 'community.stremboxd',
    version: ADDON_VERSION,
    name: 'Stremboxd',
    description: REINSTALL_MESSAGE,
    logo: `${serverConfig.publicUrl}/logo.png`,
    resources: ['catalog'],
    types: ['movie'],
    catalogs: [{ type: 'movie', id: REINSTALL_ID, name: REINSTALL_NAME }],
    behaviorHints: { configurable: true, configurationRequired: false },
  });
}
