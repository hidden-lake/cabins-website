/** Staff gift card list at /admin, behind the ADMIN_PASSWORD secret (any username). */
import { dollars, resend } from './gift.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (ms) => (ms ? new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Denver', month: 'short', day: 'numeric', year: 'numeric' }) : '');

async function sameSecret(a, b) {
  const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return x.reduce((diff, v, i) => diff | (v ^ y[i]), 0) === 0;
}

async function allowed(request, env) {
  const [scheme, value] = (request.headers.get('Authorization') || '').split(' ');
  if (scheme !== 'Basic' || !value || !env.ADMIN_PASSWORD) return false;
  let pair;
  try { pair = new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0))); } catch { return false; }
  return sameSecret(pair.slice(pair.indexOf(':') + 1), env.ADMIN_PASSWORD);
}

function statusText(r) {
  if (r.status === 'sent') return `Sent ${when(r.sent_at)}`;
  if (r.status === 'buyer') return 'Buyer is sending it';
  if (r.status === 'failed') return `<b class="bad">Not delivered</b><br><small>${esc(r.last_error)}</small>`;
  return `Sends ${r.send_on ? when(r.send_at) : 'now'}${r.last_error ? `<br><small>${esc(r.last_error)}</small>` : ''}`;
}

const row = (r) => `<tr>
<td><b>${esc(r.code)}</b><br><small>Bought ${when(r.paid_at)}</small></td>
<td>${esc(r.recipient_name)}<br><small>From ${esc(r.sender_name)}, ${esc(r.buyer_email)}</small></td>
<td>${esc(r.stay)}<br><small>${esc(r.occasion.replace('-', ' '))}${r.extra_cents ? `, ${dollars(r.extra_cents)} extra` : ''}</small></td>
<td>${statusText(r)}<form method="post"><input type="hidden" name="id" value="${esc(r.id)}"><input name="email" type="email" required value="${esc(r.recipient_email)}" aria-label="Recipient email"><button name="do" value="send">${r.status === 'sent' ? 'Send again' : 'Send now'}</button></form></td>
<td><b>${dollars(r.total_cents - r.used_cents)}</b> of ${dollars(r.total_cents)}<form method="post"><input type="hidden" name="id" value="${esc(r.id)}"><label>Used $<input name="used" inputmode="decimal" required value="${(r.used_cents / 100).toFixed(2)}"></label><input name="note" maxlength="300" placeholder="Note" value="${esc(r.staff_note)}"><button name="do" value="use">Save</button></form></td></tr>`;

function page(rows, q, notice) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Gift cards</title><style>
body{font:15px/1.5 -apple-system,"Open Sans",sans-serif;color:#333;margin:0;background:#f8f8f8}main{max-width:1200px;margin:auto;padding:24px}h1{font:600 28px Georgia,serif;color:#2c4a3e;margin:0 0 16px}
.wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;background:#fff;min-width:900px}td,th{padding:12px;border-bottom:1px solid #e5e5e5;text-align:left;vertical-align:top}small{color:#666}.bad{color:#a12}
input{font:inherit;padding:6px 8px;border:1px solid #ccc;border-radius:3px;max-width:200px}input[name=used]{width:84px}td form{margin-top:8px;display:flex;gap:6px;flex-wrap:wrap}
button{font:600 13px inherit;padding:7px 12px;border:1px solid #2c4a3e;border-radius:3px;background:#fff;color:#2c4a3e;cursor:pointer}.notice{background:#fff;border-left:4px solid #2c4a3e;padding:10px 14px;margin-bottom:16px}
</style></head><body><main><h1>Gift cards</h1>${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ''}
<form style="margin-bottom:16px"><input type="search" name="q" value="${esc(q)}" placeholder="Code, name or email" aria-label="Search"> <button>Search</button></form>
<div class="wrap"><table><thead><tr><th>Code</th><th>For</th><th>Stay</th><th>Delivery</th><th>Balance</th></tr></thead><tbody>${rows.map(row).join('') || `<tr><td colspan="5">${q ? 'No matches' : 'No gift cards yet'}</td></tr>`}</tbody></table></div></main></body></html>`;
}

async function act(env, form) {
  const id = String(form.get('id') || '');
  if (form.get('do') === 'send') {
    await resend(env, id, String(form.get('email') || ''));
    const r = await env.DB.prepare('SELECT * FROM gift_cards WHERE id = ?').bind(id).first();
    return r.status === 'sent' ? `${r.code} sent to ${r.recipient_email}` : `${r.code} was not sent: ${r.last_error}`;
  }
  const used = Math.round(Number(String(form.get('used')).replace(/[$,]/g, '')) * 100);
  const r = await env.DB.prepare('SELECT code, total_cents FROM gift_cards WHERE id = ?').bind(id).first();
  if (!r) return 'Gift card not found';
  if (!Number.isInteger(used) || used < 0 || used > r.total_cents) return `Enter an amount from $0 to ${dollars(r.total_cents)}`;
  await env.DB.prepare('UPDATE gift_cards SET used_cents = ?, staff_note = ? WHERE id = ?').bind(used, String(form.get('note') || '').slice(0, 300), id).run();
  return `${r.code} saved`;
}

export async function handleAdmin(request, env, url) {
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" };
  if (!(await allowed(request, env))) {
    return new Response('Password required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Gift cards", charset="UTF-8"', 'Cache-Control': 'no-store' } });
  }
  if (!env.DB) return new Response('The gift card database is not set up.', { status: 503 });
  let notice = '';
  if (request.method === 'POST') {
    // The browser re-sends the password on its own, so make sure the form is ours
    if (request.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    try { notice = await act(env, await request.formData()); } catch (err) { notice = err.message; }
  }
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const { results } = await env.DB.prepare(
    `SELECT * FROM gift_cards WHERE status != 'pending' AND (code LIKE ?1 ESCAPE '\\' OR recipient_name LIKE ?1 ESCAPE '\\' OR recipient_email LIKE ?1 ESCAPE '\\'
     OR sender_name LIKE ?1 ESCAPE '\\' OR buyer_email LIKE ?1 ESCAPE '\\') ORDER BY paid_at DESC LIMIT 200`
  ).bind(like).all();
  return new Response(page(results, q, notice), { headers });
}
