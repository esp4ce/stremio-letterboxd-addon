import { createHmac, hkdfSync } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import type { FastifyRequest } from 'fastify';
import { config } from '../config/index.js';
import { clientIp } from './client-ip.js';

/** Enough to tell one client software from another, and keeps each log line short. */
const MAX_UA_LENGTH = 120;

/**
 * Its own key, derived from the encryption key, so the same network keeps the same hash
 * across days and restarts. Unkeyed, a /24 hash would be reversed by trying all 16M of them.
 */
const networkKey = Buffer.from(
  hkdfSync('sha256', Buffer.from(config.ENCRYPTION_KEY, 'hex'), Buffer.alloc(0), 'stremboxd request-log network', 32),
);

/** Where a request comes from, as its completion line reports it. Never the IP itself. */
export interface RequestSource {
  /** The client's user-agent, cut to MAX_UA_LENGTH. */
  ua?: string;
  /** Keyed hash of the client's network (/24 for IPv4, /48 for IPv6). */
  net?: string;
}

/** An IPv4 address written as IPv6 (::ffff:a.b.c.d), as some proxies pass it on. */
const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

/** The eight groups of an IPv6 address, '::' expanded, each without leading zeros. */
function ipv6Groups(ip: string): string[] {
  const [head = '', tail] = ip.toLowerCase().split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array<string>(8 - start.length - end.length).fill('0');
  return [...start, ...zeros, ...end].map((group) => parseInt(group, 16).toString(16));
}

/** The client's network: /24 for IPv4, /48 for IPv6 (one home or one server, typically). */
function networkOf(ip: string): string | undefined {
  const ipv4 = IPV4_MAPPED.exec(ip)?.[1] ?? ip;
  if (isIPv4(ipv4)) return ipv4.split('.').slice(0, 3).join('.');
  if (isIPv6(ip)) return ipv6Groups(ip).slice(0, 3).join(':');
  return undefined;
}

export function requestSource(request: FastifyRequest): RequestSource {
  const ua = request.headers['user-agent']?.slice(0, MAX_UA_LENGTH);
  const network = networkOf(clientIp(request));
  const net = network && createHmac('sha256', networkKey).update(network).digest('hex').slice(0, 12);
  return { ...(ua && { ua }), ...(net && { net }) };
}
