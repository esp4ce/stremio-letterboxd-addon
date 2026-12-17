-- Migration: 016_add_user_conversion
-- Unseen's free → Supporter conversion, measured at D+30 (esp4ce/unseen-core#22): where a
-- Stremboxd Account was created, and when Stremboxd first saw it a Supporter. Polar only tells
-- whether an account is a Supporter now, so the first time it says so is kept here.

-- 'unseen' for an account created on Unseen; NULL for one created on Stremboxd.
ALTER TABLE users ADD COLUMN created_via TEXT;
-- ISO-8601 UTC; NULL until supporter access is first seen. Never cleared.
ALTER TABLE users ADD COLUMN supporter_since TEXT;

-- Accounts already created on Unseen are those born from Stremio or Nuvio: their first Linked
-- Identity is not Letterboxd (a tie goes to Letterboxd).
UPDATE users SET created_via = 'unseen'
WHERE (
  SELECT provider FROM identities WHERE user_id = users.id
  ORDER BY created_at, CASE provider WHEN 'letterboxd' THEN 0 ELSE 1 END
  LIMIT 1
) IN ('stremio', 'nuvio');
