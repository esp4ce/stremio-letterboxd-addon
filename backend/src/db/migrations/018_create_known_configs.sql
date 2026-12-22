-- Migration: 018_create_known_configs
-- The unsigned install configs seen while INSTALL_CONFIG_UNSIGNED is `learn`, so that those
-- alone are served once it is `known-only` (lib/config-admission.ts). A config names a member:
-- only a keyed hash of it is kept, which leads back to nobody.

CREATE TABLE IF NOT EXISTS known_configs (
  hash TEXT PRIMARY KEY,
  first_seen_at INTEGER NOT NULL   -- ms since epoch
) WITHOUT ROWID;
