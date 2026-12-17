-- Migration: 014_users_without_letterboxd
-- A Stremboxd Account may be created from any Linked Identity (ADR 0006), so an
-- account linked with Stremio only has no Letterboxd id nor username. Only the
-- NOT NULL constraints go; reads move to identities later (step 2).
--
-- SQLite cannot drop NOT NULL in place: the table is rebuilt (SQLite's 12-step
-- procedure). DROP TABLE with foreign keys on would cascade and empty every
-- table that points at users, and PRAGMA foreign_keys has no effect inside a
-- transaction, so this marker makes runMigrations turn them off before it and
-- run PRAGMA foreign_key_check before committing:
-- migrate: foreign-keys-off

CREATE TABLE users_v3 (
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    letterboxd_id TEXT UNIQUE,
    letterboxd_username TEXT,
    letterboxd_display_name TEXT,
    encrypted_refresh_token TEXT,
    tier INTEGER NOT NULL DEFAULT 2,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    last_login_at TEXT DEFAULT (datetime('now')),
    token_expires_at TEXT,
    preferences TEXT,
    session_epoch INTEGER NOT NULL DEFAULT 0,
    installed_at TEXT
);

INSERT INTO users_v3 (id, letterboxd_id, letterboxd_username, letterboxd_display_name, encrypted_refresh_token,
                      tier, created_at, updated_at, last_login_at, token_expires_at, preferences, session_epoch, installed_at)
    SELECT id, letterboxd_id, letterboxd_username, letterboxd_display_name, encrypted_refresh_token,
           tier, created_at, updated_at, last_login_at, token_expires_at, preferences, session_epoch, installed_at
    FROM users;

DROP TABLE users;
ALTER TABLE users_v3 RENAME TO users;

CREATE INDEX IF NOT EXISTS idx_users_letterboxd_id ON users(letterboxd_id);
CREATE INDEX IF NOT EXISTS idx_users_tier ON users(tier);
