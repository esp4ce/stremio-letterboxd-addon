-- Migration: 019_create_member_addresses
-- A member's install URL is /stremio/<address>/. The first address of an account is its id, which
-- is also what its Polar customer, its sessions and its action links are kept under: the id never
-- changes. An account can be given another address here, and its first one can be retired: it then
-- tells the member to install again from the site (modules/stremio/personal-address.ts).

CREATE TABLE IF NOT EXISTS member_addresses (
  address TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_member_addresses_user ON member_addresses (user_id);

-- ISO-8601 UTC; NULL while the account is served at its first address, as every account is by default.
ALTER TABLE users ADD COLUMN first_address_retired_at TEXT;
