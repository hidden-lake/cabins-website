/**
 * Sends conversions to OpenAI (ChatGPT) Ads. OpenAI's endpoint rejects about one
 * request in ten at random ("Unknown name events"), so each send is retried.
 * OpenAI only takes events from the last 7 days, and drops repeats of an event id.
 */
export const PIXEL_ID = '3dcYBbrfEQ3RdMDNiajgGV';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function sendEvents(env, events, { validateOnly = false, attempts = 4 } = {}) {
  let last = { ok: false, status: 0, body: '' };
  for (let i = 0; i < attempts; i++) {
    if (i) await wait(500 * 2 ** i);
    try {
      const res = await fetch(`${env.OPENAI_ADS_API || 'https://bzr.openai.com'}/v1/events?pid=${PIXEL_ID}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.OPENAI_ADS_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ validate_only: validateOnly, events }),
      });
      last = { ok: res.ok, status: res.status, body: (await res.text()).slice(0, 300) };
    } catch (err) {
      last = { ok: false, status: 0, body: err.message };
    }
    // A bad key or an event OpenAI refuses (too old, malformed) won't pass on a retry
    if (last.ok || [401, 403, 422].includes(last.status)) return last;
  }
  return last;
}
