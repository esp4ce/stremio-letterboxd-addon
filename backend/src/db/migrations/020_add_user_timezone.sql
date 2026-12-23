-- Migration: 020_add_user_timezone
-- The timezone a member's browser gave when they linked Trakt, for a member who never saved one
-- in their preferences (they never opened /configure). Their Diary Entries are dated in it;
-- NULL means none is known, and UTC applies. A timezone saved in the preferences always wins.

ALTER TABLE users ADD COLUMN timezone TEXT;
