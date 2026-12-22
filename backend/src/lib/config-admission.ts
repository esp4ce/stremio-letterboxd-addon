import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { accessConfig, config } from '../config/index.js';
import { addKnownConfig, countKnownConfigs, isKnownConfig, MAX_KNOWN_CONFIGS } from '../db/repositories/known-config.repository.js';
import { countConfigAdmission } from './access-counts.js';
import { readConfig, type PublicConfig } from './config-encoding.js';

/**
 * Between an install config and its signature. Never part of an encoded config, whichever base64
 * alphabet a client sends it in, so a signed segment is told from an unsigned one at a glance.
 */
const SEPARATOR = '.';
const SIGNATURE_BYTES = 12;
const SIGNATURE = /^[A-Za-z0-9_-]{16}$/;

/**
 * Each use has its own key, derived from the encryption key: the one secret that never rotates
 * while members' tokens are stored with it, so an install URL signed today stays good.
 */
const keyFor = (purpose: string) =>
  Buffer.from(hkdfSync('sha256', Buffer.from(config.ENCRYPTION_KEY, 'hex'), Buffer.alloc(0), purpose, 32));
const signatureKey = keyFor('stremboxd install config signature');
const knownKey = keyFor('stremboxd known install config');

const signatureOf = (encoded: string) =>
  createHmac('sha256', signatureKey).update(encoded).digest().subarray(0, SIGNATURE_BYTES);

/** The segment of an install URL for this encoded config: only the backend can write its end. */
export function signConfig(encoded: string): string {
  return `${encoded}${SEPARATOR}${signatureOf(encoded).toString('base64url')}`;
}

function isSignedBy(encoded: string, signature: string): boolean {
  return SIGNATURE.test(signature) && timingSafeEqual(Buffer.from(signature, 'base64url'), signatureOf(encoded));
}

/**
 * What a known config is kept as: a keyed hash, since the config itself names a member. A client
 * may pad the segment or send it in the plain base64 alphabet: the same config either way.
 */
function knownHashOf(segment: string): string {
  const canonical = segment.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return createHmac('sha256', knownKey).update(canonical).digest('hex').slice(0, 32);
}

/** The unsigned configs the backend has seen, by their hash. */
export interface KnownConfigs {
  has(hash: string): boolean;
  add(hash: string): void;
}

/** What an install config was counted as. */
export type AdmissionKind = 'signed' | 'unsigned' | 'foreign' | 'unknown' | 'invalid';

export type ConfigAdmission =
  | { outcome: 'served'; config: PublicConfig }
  /** Not an install config: answered as a bad request, as ever. */
  | { outcome: 'invalid' }
  /** A config the backend no longer serves: its member is told to install again from the site. */
  | { outcome: 'reinstall' };

export interface ConfigAdmissionOptions {
  /**
   * Tells an unsigned config that the site did not write, from its JSON as it was written. What
   * it looks at is kept out of the code: it is a setting. Without it, no config is foreign.
   */
  foreignPattern?: RegExp | undefined;
  /** Whether a foreign config is still served. */
  foreign: 'accept' | 'refuse';
  /**
   * Unsigned configs, which every install made before signatures carries. `learn` serves them and
   * keeps each one's hash; `known-only` then serves those alone, so an install already made goes
   * on working while a new one has to come from the site.
   */
  unsigned: 'accept' | 'learn' | 'known-only';
  known: KnownConfigs;
  onAdmission?: (kind: AdmissionKind, outcome: ConfigAdmission['outcome']) => void;
}

const INVALID: ConfigAdmission = { outcome: 'invalid' };
const REINSTALL: ConfigAdmission = { outcome: 'reinstall' };

/**
 * Decides whether the config of an install URL is served. A signed one always is. A fault of the
 * known configs' store never refuses anyone: the config is served.
 */
export function createConfigAdmission({ foreignPattern, foreign, unsigned, known, onAdmission }: ConfigAdmissionOptions) {
  const counted = (kind: AdmissionKind, admission: ConfigAdmission): ConfigAdmission => {
    onAdmission?.(kind, admission.outcome);
    return admission;
  };

  const isKnown = (hash: string): boolean => {
    try {
      return known.has(hash);
    } catch {
      return true;
    }
  };

  const learn = (hash: string): void => {
    try {
      known.add(hash);
    } catch {
      // Learnt on a later request.
    }
  };

  return function admit(segment: string): ConfigAdmission {
    const at = segment.lastIndexOf(SEPARATOR);
    if (at !== -1) {
      const encoded = segment.slice(0, at);
      const read = isSignedBy(encoded, segment.slice(at + 1)) ? readConfig(encoded) : null;
      return read ? counted('signed', { outcome: 'served', config: read.config }) : counted('invalid', INVALID);
    }

    const read = readConfig(segment);
    if (!read) return counted('invalid', INVALID);
    const served: ConfigAdmission = { outcome: 'served', config: read.config };

    // Never learnt: once only known configs are served, it has to be installed again.
    if (foreignPattern?.test(read.json)) {
      return counted('foreign', foreign === 'refuse' || unsigned === 'known-only' ? REINSTALL : served);
    }

    if (unsigned === 'learn') learn(knownHashOf(segment));
    if (unsigned === 'known-only' && !isKnown(knownHashOf(segment))) return counted('unknown', REINSTALL);
    return counted('unsigned', served);
  };
}

/** Hashes this process already found in the database: most requests come from installs seen before. */
const MAX_REMEMBERED = 50_000;

/** The known configs as the database keeps them, up to MAX_KNOWN_CONFIGS. */
export function storedKnownConfigs(): KnownConfigs {
  const remembered = new Set<string>();
  let kept: number | null = null;
  const remember = (hash: string) => {
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.add(hash);
  };
  return {
    has(hash) {
      if (remembered.has(hash)) return true;
      const known = isKnownConfig(hash);
      if (known) remember(hash);
      return known;
    },
    add(hash) {
      if (remembered.has(hash)) return;
      kept ??= countKnownConfigs();
      if (kept >= MAX_KNOWN_CONFIGS) return;
      if (addKnownConfig(hash, Date.now())) kept++;
      remember(hash);
    },
  };
}

/** The admission every install URL goes through, as the settings ask (env.schema.ts). */
export const admitConfig = createConfigAdmission({
  foreignPattern: accessConfig.foreignConfigPattern,
  foreign: accessConfig.foreignConfigs,
  unsigned: accessConfig.unsignedConfigs,
  known: storedKnownConfigs(),
  onAdmission: countConfigAdmission,
});
