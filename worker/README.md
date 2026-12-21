# cabins-checkout worker

A tiny Cloudflare Worker that creates Stripe Checkout sessions for enhancement
orders placed on the guest guidebook (`guidebook.html`). Prices come from
`data/enhancements.json`, which is bundled into the worker at deploy time — the
browser only sends item ids and quantities, so prices can't be tampered with.

## One-time setup

1. **Get a Stripe key.** In the Stripe dashboard → Developers → API keys →
   *Create restricted key* with these permissions (all others "None"):
   - Checkout Sessions: **Write**
   - Products: **Write** and Prices: **Write** (Checkout creates ad-hoc prices
     from `price_data` under the hood)
   - Customers: **Write** (Checkout may create a customer record for receipts)
   - Payment Intents: **Read** (powers the guidebook's "already ordered"
     panel via GET /orders, which searches paid orders by stay metadata)

   A standard secret key also works, but a restricted key is safer.
   Start with a **test mode** key first (`rk_test_...` / `sk_test_...`).

2. **Deploy the worker** (needs a free Cloudflare account; the domain's DNS is
   already on Cloudflare):

   ```bash
   cd worker
   npx wrangler login          # interactive, opens browser
   npx wrangler deploy
   npx wrangler secret put STRIPE_SECRET_KEY   # paste the key when prompted
   ```

   `deploy` prints the worker URL, e.g. `https://cabins-checkout.<account>.workers.dev`.

3. **Point the site at it.** In `js/guidebook.js`, set `CHECKOUT_ENDPOINT` to
   that URL (replacing the `CHANGE-ME` placeholder) and deploy the site.

4. **Test in test mode.** Open the guidebook, add items, check out with card
   `4242 4242 4242 4242`, any future expiry/CVC. Confirm the payment appears in
   the Stripe test dashboard with the guest name / cabin / delivery date in the
   payment's metadata. Then swap the secret to the live key
   (`npx wrangler secret put STRIPE_SECRET_KEY` again) — no redeploy needed.

5. **Stripe email settings** (Settings → Emails): turn on *Successful payments*
   receipts for customers, and enable payment notifications for yourselves so
   orders don't go unnoticed. Each payment's metadata shows guest name, cabin,
   stay dates, delivery date, special request, and an order summary.

## Gift cards

`gift-certificates.html` sells gift cards through this worker. Each one is stored
in a Cloudflare D1 database and paid through Stripe. The buyer is always emailed the PDF.
If they ask us to, we also email it to the recipient, right away or at 8 AM Mountain Time
on the chosen day. info@ is copied on the recipient's email, or the buyer's if it's the only one.

Set up once, **before** the new gift page goes live:

1. The database already exists (its id is in `wrangler.toml`). After adding a file to
   `migrations/`, apply it:

   ```bash
   cd worker
   npx wrangler d1 migrations apply cabins-gift-cards --remote
   ```

2. In Postmark, verify `thecabinsatcountryroad.com` as a sender domain (add the
   DKIM and Return-Path records it shows to DNS).
3. Add the secrets, then deploy:

   ```bash
   npx wrangler secret put POSTMARK_TOKEN    # Postmark Server API token (same value as the SMTP username)
   npx wrangler secret put ADMIN_PASSWORD    # long and random; opens /admin
   npx wrangler secret put OPENAI_ADS_KEY    # optional: OpenAI Ads conversions API key
   npx wrangler deploy
   ```

Until the database, Stripe key and Postmark token are all in place, the page tells
buyers gift cards aren't available and charges nothing.

**Staff list:** `<worker URL>/admin`, any username, password `ADMIN_PASSWORD`. Look up
a code, fix an email address and resend, and record what has been spent. eviivo can't
take these codes, so staff check the balance here and take it off the booking by hand.

**Prices and limits** are in `data/gift-cards.json`. Change them, then deploy the site
**and** the worker. If the two differ, buyers see "prices just changed" and aren't charged. `sale` takes a percentage off what
buyers pay between two dates (Mountain Time, inclusive); the card keeps its full value.

**Card design:** `src/gift-pdf.js`, with a holiday photo and border for now (`scripts/build-card-assets.py` says how to switch back). Rebuild its fonts and photo with
`scripts/build-card-assets.py`, and keep `css/gift-cards.css` matching.

A job runs every 5 minutes to send scheduled cards, retry failed emails and pick up
payments where the buyer closed the tab. If a card can't be delivered, info@ gets an email.

## Updating the catalog

Edit `data/enhancements.json` (names, prices, items) and:

- deploy the site (updates both `enhancements.html` and the guidebook), and
- redeploy the worker: `cd worker && npx wrangler deploy` (updates the prices
  Stripe charges).

Both read the same file, so keep them in step — if only the site is deployed,
orders still charge the old worker-side price.

## Notes

- Validation enforced server-side: known item ids, quantity 1–10, ≤20 line
  items, and the 24-hour-notice rule (delivery date must be at least a day out,
  America/Denver).
- CORS/Origin is locked to thecabinsatcountryroad.com (plus localhost for
  development).
- Optional: give the worker a custom domain (e.g.
  `checkout.thecabinsatcountryroad.com`) in the Cloudflare dashboard → Worker →
  Settings → Domains & Routes, then update `CHECKOUT_ENDPOINT` to match.

## Cabin bookings → ChatGPT ads (src/bookings.js)

Every day at 16:00 UTC the worker reads the last four days of eviivo `purchase`
events from Google Analytics. It sends those whose eviivo landing page carries
`oppref` or `obref` to OpenAI Ads as `order_created`. Our Book Now links put both
there (js/tracking.js). Setup:

1. Google Cloud: create a service account, enable the **Google Analytics Data
   API**, and create a JSON key for it.
2. Google Analytics: Admin › Property access management, add the service
   account's email as **Viewer**.
3. `npx wrangler secret put GA_SERVICE_ACCOUNT < key.json`, and set
   `GA_PROPERTY_ID` in wrangler.toml.
4. `BOOKINGS_VALIDATE_ONLY = "1"` has OpenAI check the events without counting
   them. Set it to `"0"` once the logs show them accepted.
