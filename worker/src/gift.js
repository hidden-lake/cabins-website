/**
 * Gift cards: checkout, payment confirmation, and delivery by email.
 *
 * POST /gift/checkout   create the record and a Stripe Checkout session
 * GET  /gift/status     ?session_id= confirm payment, return what to show the buyer
 * GET  /gift/card.pdf   ?session_id= download the card
 *
 * There is no Stripe webhook. Whether a card is paid is always read from Stripe
 * itself, when the buyer lands back on the site and again by the 5-minute cron,
 * so a buyer who closes the tab still gets their card sent.
 */
import config from '../../data/gift-cards.json';
import { giftCardPdf, printable } from './gift-pdf.js';
import { sendRecipientEmail, sendBuyerEmail, sendFailureAlert } from './gift-email.js';

const SITE = 'https://thecabinsatcountryroad.com';
const PHONE = '(303) 674-1901';
const ZONE = 'America/Denver';
const SEND_HOUR = 8;
const MAX_ATTEMPTS = 24; // one every 5 minutes: two hours of retries
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const EMAIL_RE = /^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WORDS = { 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine', 10: 'Ten', 11: 'Eleven', 12: 'Twelve', 13: 'Thirteen', 14: 'Fourteen' };

class UserError extends Error {}

export const dollars = (cents) =>
  '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0 });

// ---- Pricing (js/gift-cards.js has the same sums for display) ----

export function priceStay(guests, stay, nights) {
  const rate = config.nightly[guests];
  const people = guests === 4 ? 'four' : 'two';
  if (!rate) throw new UserError('Please choose 2 or 4 guests.');
  if (stay === 'one') return { cents: rate.weeknight, label: `One night for ${people}` };
  if (stay === 'two') return { cents: rate.weeknight * 2, label: `Two nights for ${people}` };
  if (stay === 'weekend') return { cents: rate.weekend * 2, label: `A weekend for ${people}` };
  if (stay === 'more' && Number.isInteger(nights) && nights >= 3 && nights <= config.maxNights) {
    const weekend = 2 * Math.floor(nights / 7) + Math.min(2, nights % 7);
    return {
      cents: weekend * rate.weekend + (nights - weekend) * rate.weeknight,
      label: `${WORDS[nights]} nights for ${people}`,
    };
  }
  throw new UserError('Please choose how long the stay is.');
}

// ---- Dates ----

const denverDate = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: ZONE });

/** Epoch ms of 8 AM in Evergreen on a YYYY-MM-DD day, whatever the DST offset. */
export function sendTime(day) {
  // Noon UTC is already past the 2 AM clock change, so its offset is the one in force at 8 AM.
  const noon = Date.parse(`${day}T12:00:00Z`);
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(noon));
  return noon + (SEND_HOUR - hour) * 60 * MINUTE;
}

// ---- Validation ----

function text(value, max, missing) {
  const s = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!s && missing) throw new UserError(missing);
  if (s.length > max) throw new UserError(`Please keep that under ${max} characters.`);
  return s;
}

function email(value, missing) {
  const s = text(value, 254, missing);
  if (!EMAIL_RE.test(s)) throw new UserError(`${s} doesn't look like an email address.`);
  return s;
}

function name(value, missing) {
  const s = text(value, 50, missing);
  if (!printable(s)) throw new UserError('Please write names in Latin letters so they print on the card.');
  return s;
}

export function readOrder(body, now = Date.now()) {
  if (!body || typeof body !== 'object') throw new UserError('Invalid request.');
  const stay = priceStay(body.guests, body.stay, body.nights);
  const extra = body.extra || 0;
  if (!Number.isInteger(extra) || extra < 0 || extra > config.maxExtra || extra % 100) {
    throw new UserError(`The extra amount must be between $0 and ${dollars(config.maxExtra)}.`);
  }
  if (!Object.hasOwn(config.occasions, body.occasion)) throw new UserError('Please choose an occasion.');

  let sendAt = 0;
  const sendOn = body.sendOn || '';
  if (sendOn) {
    const valid = typeof sendOn === 'string' && DATE_RE.test(sendOn) && !Number.isNaN(Date.parse(sendOn))
      && new Date(sendOn).toISOString().startsWith(sendOn);
    if (!valid || sendOn <= denverDate(now)) throw new UserError('Please choose a day from tomorrow on.');
    if (sendOn > denverDate(now + config.maxDaysAhead * DAY)) throw new UserError('Please choose a day within the next year.');
    sendAt = sendTime(sendOn);
  }

  const total = stay.cents + extra;
  if (body.total !== total) throw new UserError('Our prices just changed. Please refresh the page and try again.');

  const clean = (v) => (typeof v === 'string' && v.length <= 2000 ? v : '');
  return {
    guests: body.guests,
    stay: stay.label,
    stay_cents: stay.cents,
    extra_cents: extra,
    total_cents: total,
    send_on: sendOn,
    send_at: sendAt,
    recipient_name: name(body.recipientName, 'Please add their name.'),
    recipient_email: email(body.recipientEmail, 'Please add their email.'),
    sender_name: name(body.senderName, 'Please add your name.'),
    buyer_email: email(body.buyerEmail, 'Please add your email.'),
    occasion: body.occasion,
    message: text(body.message, config.maxMessage),
    ad_click: JSON.stringify({ oppref: clean(body.oppref), obref: clean(body.obref) }),
  };
}

/** No 0/O, 1/I/L: codes get read out over the phone. */
function newCode() {
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  let out = '';
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 8) out += alphabet[b % 31];
    }
  }
  return `CR-${out.slice(0, 4)}-${out.slice(4)}`;
}

// ---- Stripe ----

async function stripe(env, path, form, idempotencyKey) {
  const res = await fetch(`${env.STRIPE_API || 'https://api.stripe.com'}/v1/${path}`, {
    method: form ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(form && { 'Content-Type': 'application/x-www-form-urlencoded' }),
      ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
    },
    body: form ? form.toString() : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    console.error('Stripe error', path.split('/')[0], res.status, JSON.stringify(data.error || {}).slice(0, 400));
    throw new Error('stripe');
  }
  return data;
}

async function checkout(env, body, origin) {
  const order = readOrder(body);
  const id = crypto.randomUUID();
  const row = { id, code: newCode(), created_at: Date.now(), ...order };
  const cols = Object.keys(row);
  await env.DB.prepare(`INSERT INTO gift_cards (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .bind(...Object.values(row)).run();

  // A local preview gets its buyer back; everyone else returns to the live site
  const local = /^http:\/\/(localhost|127\.0\.0\.1):8000$/.test(origin || '') && origin;
  const page = `${env.SITE_URL || local || SITE}/gift-certificates.html`;
  const form = new URLSearchParams({
    mode: 'payment',
    submit_type: 'pay',
    customer_email: order.buyer_email,
    'payment_method_types[0]': 'card', // settles immediately; includes Apple Pay and Google Pay
    expires_at: String(Math.floor(Date.now() / 1000) + 60 * 60),
    success_url: `${page}?gift=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${page}?gift=cancelled`,
    'payment_intent_data[description]': `Gift card ${row.code} - ${order.stay}`,
  });
  const lines = [[`Gift card: ${order.stay}`, order.stay_cents]];
  if (order.extra_cents) lines.push(['Gift card: extra for enhancements', order.extra_cents]);
  lines.forEach(([label, cents], i) => {
    form.set(`line_items[${i}][quantity]`, '1');
    form.set(`line_items[${i}][price_data][currency]`, 'usd');
    form.set(`line_items[${i}][price_data][unit_amount]`, String(cents));
    form.set(`line_items[${i}][price_data][product_data][name]`, label);
  });
  const metadata = { source: 'gift-card', gift_id: id, gift_code: row.code };
  for (const [k, v] of Object.entries(metadata)) {
    form.set(`metadata[${k}]`, v);
    form.set(`payment_intent_data[metadata][${k}]`, v);
  }

  const session = await stripe(env, 'checkout/sessions', form, id);
  await env.DB.prepare('UPDATE gift_cards SET stripe_session_id = ? WHERE id = ?').bind(session.id, id).run();
  return session.url;
}

// ---- Payment confirmation and delivery ----

const bySession = (env, sessionId) =>
  env.DB.prepare('SELECT * FROM gift_cards WHERE stripe_session_id = ?').bind(sessionId).first();
const byId = (env, id) => env.DB.prepare('SELECT * FROM gift_cards WHERE id = ?').bind(id).first();

/** Ask Stripe whether a pending card has been paid, and act on the answer. */
async function confirmPayment(env, row) {
  if (row.status !== 'pending') return row;
  const session = await stripe(env, `checkout/sessions/${encodeURIComponent(row.stripe_session_id)}`);
  if (session.status === 'expired') {
    await env.DB.prepare("DELETE FROM gift_cards WHERE id = ? AND status = 'pending'").bind(row.id).run();
    return null;
  }
  if (session.payment_status !== 'paid') return row;
  if (session.amount_total !== row.total_cents || session.currency !== 'usd') {
    console.error('Gift card amount mismatch', row.id, session.amount_total, row.total_cents);
    return row;
  }
  const won = await env.DB.prepare(
    "UPDATE gift_cards SET status = 'scheduled', paid_at = ?, stripe_payment_id = ? WHERE id = ? AND status = 'pending'"
  ).bind(Date.now(), session.payment_intent || '', row.id).run();
  const paid = await byId(env, row.id);
  if (won.meta.changes === 1) await reportConversion(env, paid);
  return paid;
}

export function cardFor(row) {
  return {
    greeting: config.occasions[row.occasion]?.greeting || 'A gift for you',
    recipient: row.recipient_name,
    sender: row.sender_name,
    stay: row.stay,
    extra: row.extra_cents ? `plus ${dollars(row.extra_cents)} for enhancements` : '',
    message: row.message,
    value: dollars(row.total_cents),
    code: row.code,
    terms: config.terms,
  };
}

/** Email the card to its recipient if it's due. The claim stops two runs sending it twice. */
async function deliver(env, row, now = Date.now()) {
  if (row.status !== 'scheduled' || row.send_at > now) return;
  const claim = await env.DB.prepare(
    "UPDATE gift_cards SET status = 'sending', claimed_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'scheduled'"
  ).bind(now, row.id).run();
  if (claim.meta.changes !== 1) return;
  try {
    await sendRecipientEmail(env, row, cardFor(row), giftCardPdf(cardFor(row)));
    await env.DB.prepare("UPDATE gift_cards SET status = 'sent', sent_at = ?, last_error = '' WHERE id = ?")
      .bind(Date.now(), row.id).run();
  } catch (err) {
    const gaveUp = err.permanent || row.attempts + 1 >= MAX_ATTEMPTS;
    console.error('Gift card email failed', row.id, err.message);
    await env.DB.prepare('UPDATE gift_cards SET status = ?, last_error = ? WHERE id = ?')
      .bind(gaveUp ? 'failed' : 'scheduled', String(err.message).slice(0, 300), row.id).run();
    if (gaveUp) await sendFailureAlert(env, row, err.message).catch(() => {});
  }
}

async function tellBuyer(env, row) {
  if (row.status === 'pending' || row.buyer_emailed) return;
  const claim = await env.DB.prepare('UPDATE gift_cards SET buyer_emailed = 1 WHERE id = ? AND buyer_emailed = 0').bind(row.id).run();
  if (claim.meta.changes !== 1) return;
  try {
    await sendBuyerEmail(env, row, cardFor(row), giftCardPdf(cardFor(row)));
  } catch (err) {
    console.error('Buyer email failed', row.id, err.message);
    // A rejected address won't start working; anything else is worth another go
    if (!err.permanent) await env.DB.prepare('UPDATE gift_cards SET buyer_emailed = 0 WHERE id = ?').bind(row.id).run();
  }
}

/** Server-side copy of the browser's order_created event; same id, so OpenAI counts one. */
async function reportConversion(env, row) {
  if (!env.OPENAI_ADS_KEY) return;
  try {
    const { oppref, obref } = JSON.parse(row.ad_click || '{}');
    const res = await fetch(`${env.OPENAI_ADS_API || 'https://bzr.openai.com'}/v1/events?pid=3dcYBbrfEQ3RdMDNiajgGV`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.OPENAI_ADS_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [{
          id: row.id,
          type: 'order_created',
          timestamp_ms: Date.now(),
          source_url: `${SITE}/gift-certificates.html`,
          action_source: 'web',
          ...(oppref && { oppref }),
          ...(obref && { user: { obref } }),
          data: { type: 'contents', amount: row.total_cents, currency: 'USD', contents: [{ id: 'gift-card', name: row.stay, content_type: 'product', quantity: 1 }] },
        }],
      }),
    });
    if (!res.ok) console.error('OpenAI conversion rejected', res.status, (await res.text()).slice(0, 300));
  } catch (err) {
    console.error('OpenAI conversion failed', err.message);
  }
}

// ---- Entry points ----

export const giftsConfigured = (env) => Boolean(env.DB && env.STRIPE_SECRET_KEY && env.POSTMARK_TOKEN);

export async function handleGift(request, env, ctx, url, reply) {
  if (!giftsConfigured(env)) return reply(503, { error: `Online gift cards aren't available right now. Please call us at ${PHONE}.` });

  if (request.method === 'POST' && url.pathname === '/gift/checkout') {
    let body;
    try { body = await request.json(); } catch { return reply(400, { error: 'Invalid request.' }); }
    try {
      return reply(200, { url: await checkout(env, body, request.headers.get('Origin')) });
    } catch (err) {
      if (err instanceof UserError) return reply(400, { error: err.message });
      console.error('Gift checkout failed', err.message);
      return reply(502, { error: `We couldn't open the payment page. Please try again, or call us at ${PHONE}.` });
    }
  }

  if (request.method === 'GET' && (url.pathname === '/gift/status' || url.pathname === '/gift/card.pdf')) {
    const sessionId = url.searchParams.get('session_id') || '';
    if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(sessionId)) return reply(400, { error: 'Invalid reference.' });
    try {
      let row = await bySession(env, sessionId);
      if (row) row = await confirmPayment(env, row);
      if (!row) return reply(404, { error: 'We couldn\'t find that gift card.' });
      if (row.status === 'pending') return reply(200, { paid: false });

      if (url.pathname === '/gift/card.pdf') {
        return new Response(giftCardPdf(cardFor(row)), {
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="gift-card-${row.code}.pdf"`,
            'Cache-Control': 'private, no-store',
          },
        });
      }
      ctx.waitUntil(Promise.all([deliver(env, row), tellBuyer(env, row)]));
      return reply(200, { paid: true, id: row.id, sendOn: row.send_on, total: row.total_cents, guests: row.guests, card: cardFor(row) });
    } catch (err) {
      console.error('Gift status failed', err.message);
      return reply(502, { error: 'Could not look up that gift card right now.' });
    }
  }
  return reply(404, { error: 'Not found.' });
}

export async function runGiftCron(env, now = Date.now()) {
  if (!giftsConfigured(env)) return;
  const all = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;

  // A run that died mid-send: release it
  await env.DB.prepare("UPDATE gift_cards SET status = 'scheduled' WHERE status = 'sending' AND claimed_at < ?").bind(now - 10 * MINUTE).run();
  // Never reached Stripe
  await env.DB.prepare("DELETE FROM gift_cards WHERE status = 'pending' AND stripe_session_id IS NULL AND created_at < ?").bind(now - DAY).run();

  // Oldest-checked first isn't needed: Stripe sessions expire after an hour, so this list stays short
  for (const row of await all("SELECT * FROM gift_cards WHERE status = 'pending' AND stripe_session_id IS NOT NULL AND created_at < ? ORDER BY created_at LIMIT 15", now - 2 * MINUTE)) {
    await confirmPayment(env, row).catch((err) => console.error('Payment check failed', row.id, err.message));
  }
  for (const row of await all("SELECT * FROM gift_cards WHERE buyer_emailed = 0 AND paid_at IS NOT NULL LIMIT 5")) await tellBuyer(env, row);
  for (const row of await all("SELECT * FROM gift_cards WHERE status = 'scheduled' AND send_at <= ? ORDER BY send_at LIMIT 10", now)) await deliver(env, row, now);
}

/** Staff action: send (or re-send) a card now, optionally to a corrected address. */
export async function resend(env, id, address) {
  const to = email(address, 'Add an email address.');
  const done = await env.DB.prepare(
    "UPDATE gift_cards SET status = 'scheduled', send_at = 0, attempts = 0, last_error = '', recipient_email = ? WHERE id = ? AND status IN ('scheduled', 'sent', 'failed')"
  ).bind(to, id).run();
  if (done.meta.changes !== 1) throw new UserError('That card is being sent right now. Try again in a few minutes.');
  await deliver(env, await byId(env, id));
}
