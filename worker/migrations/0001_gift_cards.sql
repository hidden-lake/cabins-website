CREATE TABLE gift_cards (
  id                TEXT PRIMARY KEY,
  code              TEXT NOT NULL UNIQUE,
  -- pending (not paid) > scheduled (paid, waiting to send) > sending > sent | failed
  status            TEXT NOT NULL DEFAULT 'pending',
  created_at        INTEGER NOT NULL,
  paid_at           INTEGER,
  send_at           INTEGER NOT NULL,          -- epoch ms; 0 = as soon as it's paid
  send_on           TEXT NOT NULL DEFAULT '',  -- the day the buyer picked, for display
  sent_at           INTEGER,

  guests            INTEGER NOT NULL,
  stay              TEXT NOT NULL,             -- e.g. "A weekend for two"
  stay_cents        INTEGER NOT NULL,
  extra_cents       INTEGER NOT NULL DEFAULT 0,
  total_cents       INTEGER NOT NULL,
  used_cents        INTEGER NOT NULL DEFAULT 0,
  staff_note        TEXT NOT NULL DEFAULT '',

  recipient_name    TEXT NOT NULL,
  recipient_email   TEXT NOT NULL,
  sender_name       TEXT NOT NULL,
  buyer_email       TEXT NOT NULL,
  occasion          TEXT NOT NULL,
  message           TEXT NOT NULL DEFAULT '',

  stripe_session_id TEXT UNIQUE,
  stripe_payment_id TEXT,
  buyer_emailed     INTEGER NOT NULL DEFAULT 0,
  ad_click          TEXT NOT NULL DEFAULT '',  -- JSON: OpenAI ads click reference
  claimed_at        INTEGER,
  attempts          INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX gift_cards_due ON gift_cards (status, send_at);
