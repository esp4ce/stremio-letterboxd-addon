import { randomBytes } from 'node:crypto';
import { getDb } from '../index.js';

/** The account an address given after the first one belongs to; null for any other string. */
export function findAddressOwner(address: string): string | null {
  const row = getDb().prepare('SELECT user_id FROM member_addresses WHERE address = ?').get(address) as { user_id: string } | undefined;
  return row?.user_id ?? null;
}

/** The address the account was last given, after its first one; null when it never was. */
export function findGivenAddress(userId: string): string | null {
  const row = getDb()
    .prepare('SELECT address FROM member_addresses WHERE user_id = ? ORDER BY created_at DESC, address LIMIT 1')
    .get(userId) as { address: string } | undefined;
  return row?.address ?? null;
}

/** Gives the account a new address, of the shape of an id, that leads back to nothing but the account. */
export function giveAddress(userId: string): string {
  const address = randomBytes(16).toString('hex');
  getDb().prepare('INSERT INTO member_addresses (address, user_id) VALUES (?, ?)').run(address, userId);
  return address;
}

export interface FirstAddressState {
  retired: boolean;
  /** Seen a Supporter, opted in to Native Sync, or linked with another platform: never refused. */
  spared: boolean;
}

/** Whether the first address of this account is retired; null when there is no such account. */
export function firstAddressState(userId: string): FirstAddressState | null {
  const row = getDb()
    .prepare(
      `SELECT u.first_address_retired_at IS NOT NULL AS retired,
              (u.supporter_since IS NOT NULL
               OR COALESCE(json_extract(u.preferences, '$.nativeSync'), 0) = 1
               OR EXISTS (SELECT 1 FROM identities i WHERE i.user_id = u.id AND i.provider <> 'letterboxd')) AS spared
       FROM users u WHERE u.id = ?`,
    )
    .get(userId) as { retired: number; spared: number } | undefined;
  return row ? { retired: row.retired === 1, spared: row.spared === 1 } : null;
}
