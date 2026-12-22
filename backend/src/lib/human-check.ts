import type { FastifyReply, FastifyRequest } from 'fastify';
import { accessConfig } from '../config/index.js';
import { countHumanCheck } from './access-counts.js';
import { clientIp } from './client-ip.js';
import { createChildLogger } from './logger.js';

const logger = createChildLogger('human-check');

/** https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ */
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5_000;
/** Turnstile's own limit: a longer string is not one of its tokens. */
const MAX_TOKEN_LENGTH = 2048;

/** Error codes that say the check could not be made, rather than that the token is not good. */
const OUR_FAULT = new Set(['missing-input-secret', 'invalid-input-secret', 'internal-error']);

declare module 'fastify' {
  interface FastifyRequest {
    /** How the human check of this request ended; undefined when none was asked for. */
    humanCheck?: 'passed' | 'refused' | 'unavailable';
  }
}

/** Where a token can be required, as TURNSTILE_REQUIRED_ON names them. */
export type HumanCheckScope = (typeof accessConfig.turnstileRequiredOn)[number];

/** Whether Cloudflare takes the token; `unavailable` when it could not be asked, or not rightly. */
async function verify(secret: string, token: string, remoteIp: string): Promise<'passed' | 'refused' | 'unavailable'> {
  let answer: { success?: unknown; 'error-codes'?: unknown };
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret, response: token, remoteip: remoteIp }),
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`siteverify answered ${response.status}`);
    answer = (await response.json()) as typeof answer;
  } catch (error) {
    // The error's name only: its message may carry the request.
    logger.warn({ err: (error as Error)?.name }, 'Human check unavailable: Turnstile could not be asked');
    return 'unavailable';
  }
  if (answer.success === true) return 'passed';

  const codes = Array.isArray(answer['error-codes']) ? answer['error-codes'].filter((code) => typeof code === 'string') : [];
  if (codes.some((code) => OUR_FAULT.has(code))) {
    // A wrong secret key would otherwise lock every member out, and go unseen.
    logger.error({ codes }, 'Human check unavailable: Turnstile refused the request itself');
    return 'unavailable';
  }
  return 'refused';
}

/**
 * For a route only a person on one of the sites should reach: asks for the token the Turnstile
 * widget gave the page (`turnstileToken` in the JSON body) and has Cloudflare check it. Only a
 * page served from the widget's hostnames gets one, each good once and for five minutes, which a
 * program calling the route by itself cannot make up.
 *
 * Does nothing until the route is named in TURNSTILE_REQUIRED_ON. When the check itself cannot be
 * made, the request goes on: a fault of Cloudflare's or of ours never locks members out.
 */
export function requireHuman(scope: HumanCheckScope) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const secret = accessConfig.turnstileSecretKey;
    if (!secret || !accessConfig.turnstileRequiredOn.includes(scope)) return;

    const token = (request.body as { turnstileToken?: unknown } | null | undefined)?.turnstileToken;
    if (typeof token !== 'string' || token === '' || token.length > MAX_TOKEN_LENGTH) {
      countHumanCheck('missing');
      return reply.status(403).send({ error: 'Verification required', code: 'HUMAN_CHECK_REQUIRED' });
    }

    const outcome = await verify(secret, token, clientIp(request));
    countHumanCheck(outcome);
    request.humanCheck = outcome;
    if (outcome === 'refused') return reply.status(403).send({ error: 'Verification failed', code: 'HUMAN_CHECK_FAILED' });
  };
}
