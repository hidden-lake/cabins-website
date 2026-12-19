-- When each step was last tried, so interrupted or failed work is picked up again
ALTER TABLE gift_cards ADD COLUMN checked_at INTEGER NOT NULL DEFAULT 0;       -- payment last looked up in Stripe
ALTER TABLE gift_cards ADD COLUMN buyer_claimed_at INTEGER NOT NULL DEFAULT 0; -- buyer's copy last attempted
ALTER TABLE gift_cards ADD COLUMN alert_pending INTEGER NOT NULL DEFAULT 0;    -- staff still to be told it failed
