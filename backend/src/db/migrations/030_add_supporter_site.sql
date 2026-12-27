-- Migration: 030_add_supporter_site
-- Which site an account became a Supporter on: 'stremboxd', 'unseen' or 'traktboxd'. Billing only
-- tells whether an account is a Supporter now, so the site of the last checkout it opened is kept,
-- and copied the first time supporter access is seen (supporter_since).

-- The site of the last checkout opened for the account, paid or not. NULL: none since this migration.
ALTER TABLE users ADD COLUMN last_checkout_site TEXT;
-- Set once, with supporter_since. NULL for a Supporter from before this migration: not known here.
ALTER TABLE users ADD COLUMN supporter_site TEXT;
