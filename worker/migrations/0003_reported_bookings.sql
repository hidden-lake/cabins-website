-- eviivo bookings already sent to OpenAI Ads as conversions (src/bookings.js)
CREATE TABLE reported_bookings (
  transaction_id TEXT PRIMARY KEY,
  reported_at    INTEGER NOT NULL,
  amount_cents   INTEGER NOT NULL
);
