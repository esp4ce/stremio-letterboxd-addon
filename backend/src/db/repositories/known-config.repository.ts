import { getDb } from '../index.js';

/**
 * Most configs kept. An install config can be written by anyone, in any number: past this, none
 * is added, so the table cannot be filled. Far above the installs in use.
 */
export const MAX_KNOWN_CONFIGS = 200_000;

export function isKnownConfig(hash: string): boolean {
  return getDb().prepare('SELECT 1 FROM known_configs WHERE hash = ?').get(hash) !== undefined;
}

export function countKnownConfigs(): number {
  return (getDb().prepare('SELECT COUNT(*) AS count FROM known_configs').get() as { count: number }).count;
}

/** Keeps the hash. True when it was not kept yet. */
export function addKnownConfig(hash: string, seenAt: number): boolean {
  return getDb().prepare('INSERT OR IGNORE INTO known_configs (hash, first_seen_at) VALUES (?, ?)').run(hash, seenAt).changes > 0;
}
