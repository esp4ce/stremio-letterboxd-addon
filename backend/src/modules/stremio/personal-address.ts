import type { FastifyReply, FastifyRequest } from 'fastify';
import { accessConfig } from '../../config/index.js';
import { findAddressOwner, firstAddressState } from '../../db/repositories/member-address.repository.js';
import { countAddress } from '../../lib/access-counts.js';
import { createChildLogger } from '../../lib/logger.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { sendReinstallCatalog } from './reinstall.js';

const logger = createChildLogger('personal-address');

/**
 * A member's install URL is /stremio/<address>/. The first address of an account is its id; it
 * may be given another one, and its first one retired (migration 019). Every route under that
 * path goes through `servePersonalAddress`, and every install URL handed out through
 * `installUrlOf` (lib/install-url.ts), so no route reads the address by itself.
 */

/** The route patterns of a member's install URL all start with this. */
const ADDRESS_ROUTES = '/stremio/:userId/';

type Resolution = { outcome: 'served'; userId: string } | { outcome: 'reinstall' };

/**
 * A retired first address is refused only for a member Polar says is not a Supporter: when Polar
 * cannot be asked, the member is served.
 */
async function isSpared(userId: string, spared: boolean): Promise<boolean> {
  if (spared) return true;
  const { entitled, trustworthy } = await getEntitlementStatus(userId);
  return entitled || !trustworthy;
}

async function resolve(address: string): Promise<Resolution> {
  // An address given after the first one is served whatever the setting, so that setting it back
  // to `off` cuts nobody.
  const owner = findAddressOwner(address);
  if (owner) {
    countAddress('given');
    return { outcome: 'served', userId: owner };
  }
  const served: Resolution = { outcome: 'served', userId: address };
  if (accessConfig.retiredAddresses === 'off') return served;

  const state = firstAddressState(address);
  if (!state?.retired) return served;
  if (await isSpared(address, state.spared)) {
    countAddress('spared');
    return served;
  }
  countAddress('retired');
  if (accessConfig.retiredAddresses !== 'refuse') return served;
  countAddress('refused');
  return { outcome: 'reinstall' };
}

/** What an addon client asks a member's install URL for. The configure link and the doubled manifest path only redirect. */
const RESOURCES = ['manifest.json', 'catalog', 'stream', 'meta', 'player', 'library'] as const;
type Resource = (typeof RESOURCES)[number];

function resourceOf(route: string | undefined): Resource | null {
  if (!route?.startsWith(ADDRESS_ROUTES) || route.endsWith('/manifest.json/manifest.json')) return null;
  const first = route.slice(ADDRESS_ROUTES.length).split('/')[0];
  return RESOURCES.find((resource) => resource === first) ?? null;
}

/**
 * What a client is answered at an address no longer served, by what it asked for. The manifest is
 * not one of them: it stays the member's, so a client that reads it again keeps every catalog in
 * its place, each showing where to install again, and an address served again finds them there.
 */
function sendReinstall(request: FastifyRequest, reply: FastifyReply, resource: Exclude<Resource, 'manifest.json'>) {
  if (resource === 'catalog') return sendReinstallCatalog(reply, (request.params as { extra?: string }).extra);

  reply.header('Access-Control-Allow-Origin', '*');
  if (resource === 'stream') return reply.send({ streams: [] });
  if (resource === 'meta') return reply.send({ meta: null });
  // A playback event: the client ignores the answer. Counted, so that a member whose viewings are lost shows.
  countAddress('lostEvents');
  return reply.send({ success: true });
}

/**
 * `preHandler` of the routes of a member's install URL: the handler then reads the account's id
 * where the address was, or the client is told to install again. A fault here refuses nobody:
 * the address is served as it always was.
 */
export async function servePersonalAddress(request: FastifyRequest, reply: FastifyReply) {
  const resource = resourceOf(request.routeOptions.url);
  if (!resource) return;
  const params = request.params as { userId: string };

  let resolution: Resolution;
  try {
    resolution = await resolve(params.userId);
  } catch (error) {
    logger.error({ err: (error as Error)?.name }, 'Address not resolved: served as its first address');
    return;
  }
  if (resolution.outcome === 'served') {
    params.userId = resolution.userId;
    return;
  }
  if (resource === 'manifest.json') return;
  return sendReinstall(request, reply, resource);
}
