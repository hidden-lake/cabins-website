/**
 * Cabin bookings → OpenAI (ChatGPT) Ads conversions.
 *
 * Guests book on eviivo (book.thecabinsatcountryroad.com), where the OpenAI
 * pixel can't run. eviivo does send Google Analytics a `purchase` for every
 * booking, and our Book Now links carry the ChatGPT ad click (`oppref`) and
 * OpenAI's visitor code (`obref`) into eviivo's address (js/tracking.js).
 * Google Analytics keeps that address as the eviivo visit's landing page.
 *
 * Once a day this asks Google Analytics for the last few days' eviivo
 * purchases, and sends each one that carries `oppref` or `obref` to OpenAI as
 * `order_created`. Each booking is sent once (table reported_bookings).
 *
 * Needs: GA_SERVICE_ACCOUNT (secret, the service account's JSON key, Viewer on
 * the property), GA_PROPERTY_ID and OPENAI_ADS_KEY. Without them it does nothing.
 * BOOKINGS_VALIDATE_ONLY = "1" has OpenAI check the events without counting them.
 */

import { sendEvents, PIXEL_ID } from './openai-ads.js';

const EVIIVO_STREAM = '5760061250';
const BOOKING_SITE = 'https://book.thecabinsatcountryroad.com/';

export const bookingsConfigured = (env) =>
  Boolean(env.DB && env.GA_SERVICE_ACCOUNT && env.GA_PROPERTY_ID && env.OPENAI_ADS_KEY);

// ---- Google sign-in for the service account ----
const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (s) => b64url(new TextEncoder().encode(s));

export async function googleToken(account, now = Date.now(), tokenUrl = 'https://oauth2.googleapis.com/token') {
  const iat = Math.floor(now / 1000);
  const claims = {
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/analytics.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat,
    exp: iat + 3600,
  };
  const unsigned = `${b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64urlText(JSON.stringify(claims))}`;
  const pem = account.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${b64url(signature)}`,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google sign-in ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
  return data.access_token;
}

// ---- Reading the bookings ----
export async function eviivoPurchases(env, token, days = 4) {
  const api = env.GA_API || 'https://analyticsdata.googleapis.com';
  const res = await fetch(`${api}/v1beta/properties/${env.GA_PROPERTY_ID}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate: `${days}daysAgo`, endDate: 'today' }],
      dimensions: [{ name: 'transactionId' }, { name: 'dateHourMinute' }, { name: 'landingPagePlusQueryString' }],
      metrics: [{ name: 'purchaseRevenue' }],
      dimensionFilter: { filter: { fieldName: 'streamId', stringFilter: { matchType: 'EXACT', value: EVIIVO_STREAM } } },
      limit: 10000,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google Analytics ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  return readRows(data);
}

/** One booking per transaction; a booking can come back on several rows. */
export function readRows(report) {
  const found = new Map();
  for (const row of report.rows || []) {
    const [id, minute, landing] = row.dimensionValues.map((d) => d.value);
    const revenue = Number(row.metricValues[0].value) || 0;
    if (!id || id === '(not set)' || revenue <= 0) continue;
    const ad = adFrom(landing);
    const known = found.get(id);
    if (!known) found.set(id, { id, minute, revenue, ...ad });
    else {
      known.oppref = known.oppref || ad.oppref;
      known.obref = known.obref || ad.obref;
    }
  }
  return [...found.values()];
}

export function adFrom(landing) {
  if (!landing || landing.indexOf('?') === -1) return { oppref: '', obref: '' };
  let params;
  try { params = new URLSearchParams(landing.slice(landing.indexOf('?') + 1)); } catch { return { oppref: '', obref: '' }; }
  const clean = (v) => (v && /^[\w.~:-]{1,500}$/.test(v) ? v : '');
  return { oppref: clean(params.get('oppref')), obref: clean(params.get('obref')) };
}

/** Google Analytics gives "YYYYMMDDHHmm" in the property's time zone. */
export function minuteToMs(minute, timeZone = 'America/Denver') {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(minute || '');
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const offset = (at) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(at).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - at;
  };
  const first = asUtc - offset(asUtc);
  return asUtc - offset(first);
}

// ---- Sending them ----
const report = (env, booking, timestamp) => sendEvents(env, [{
  id: `booking-${booking.id}`,
  type: 'order_created',
  timestamp_ms: timestamp,
  source_url: BOOKING_SITE,
  action_source: 'web',
  ...(booking.oppref && { oppref: booking.oppref }),
  ...(booking.obref && { user: { obref: booking.obref } }),
  data: {
    type: 'contents',
    amount: Math.round(booking.revenue * 100),
    currency: 'USD',
    contents: [{ id: 'cabin-stay', name: 'Cabin stay', content_type: 'product', quantity: 1 }],
  },
}], { validateOnly: env.BOOKINGS_VALIDATE_ONLY === '1' });

export async function runBookingsCron(env, now = Date.now()) {
  if (!bookingsConfigured(env)) return { skipped: true };
  const summary = { found: 0, fromChatGPT: 0, sent: 0, already: 0, failed: 0 };
  try {
    const token = await googleToken(JSON.parse(env.GA_SERVICE_ACCOUNT), now, env.GOOGLE_TOKEN_URL);
    const bookings = await eviivoPurchases(env, token);
    summary.found = bookings.length;
    const validateOnly = env.BOOKINGS_VALIDATE_ONLY === '1';
    for (const booking of bookings) {
      if (!booking.oppref && !booking.obref) continue;
      summary.fromChatGPT++;
      const done = await env.DB.prepare('SELECT 1 FROM reported_bookings WHERE transaction_id = ?').bind(booking.id).first();
      if (done) { summary.already++; continue; }
      const timestamp = minuteToMs(booking.minute, env.GA_TIMEZONE) || now;
      const result = await report(env, booking, timestamp);
      if (!result.ok) {
        summary.failed++;
        console.error('OpenAI booking conversion rejected', booking.id, result.status, result.body);
        continue;
      }
      summary.sent++;
      if (!validateOnly) {
        await env.DB.prepare('INSERT OR IGNORE INTO reported_bookings (transaction_id, reported_at, amount_cents) VALUES (?, ?, ?)')
          .bind(booking.id, now, Math.round(booking.revenue * 100)).run();
      }
    }
  } catch (err) {
    console.error('Booking conversions failed', err.message);
    summary.error = err.message;
  }
  console.log('Booking conversions', JSON.stringify(summary));
  return summary;
}

/** TEMPORARY: runs one Google Analytics report for setup checks. Remove with DIAG_TOKEN. */
export async function handleDiag(request, env) {
  const token = new URL(request.url).searchParams.get('token') || '';
  if (!env.DIAG_TOKEN || token.length < 32 || token !== env.DIAG_TOKEN) return new Response('Not found', { status: 404 });
  if (request.method === 'GET') return Response.json({ client_email: JSON.parse(env.GA_SERVICE_ACCOUNT).client_email, project_id: JSON.parse(env.GA_SERVICE_ACCOUNT).project_id });
  if (new URL(request.url).searchParams.get('run') === 'bookings') return Response.json(await runBookingsCron(env));
  if (new URL(request.url).searchParams.get('openai') === 'check') {
    // Always check-only: OpenAI validates the events and counts nothing
    const body = { ...(await request.json()), validate_only: true };
    const res = await fetch(`https://bzr.openai.com/v1/events?pid=${PIXEL_ID}`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_ADS_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return new Response(`${res.status} ${(await res.text()).slice(0, 1500)}`);
  }
  try {
    const access = await googleToken(JSON.parse(env.GA_SERVICE_ACCOUNT));
    const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${env.GA_PROPERTY_ID}:runReport`, {
      method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' }, body: await request.text(),
    });
    return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
}
