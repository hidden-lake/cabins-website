/** Gift card emails, sent through Postmark's HTTP API (Workers can't speak SMTP). */
import { Buffer } from 'node:buffer';

const SITE = 'https://thecabinsatcountryroad.com';
const CABINS_URL = `${SITE}/cabins.html?utm_source=gift-card&utm_medium=email`;
const INBOX = 'info@thecabinsatcountryroad.com';
const FROM = `The Cabins at Country Road <${INBOX}>`;
const PERMANENT = [300, 406]; // malformed address; recipient previously bounced or unsubscribed

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const longDate = (day) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

async function send(env, { to, cc, subject, html, text, pdf, code, delivery }) {
  const res = await fetch(`${env.POSTMARK_API || 'https://api.postmarkapp.com'}/email`, {
    method: 'POST',
    headers: { 'X-Postmark-Server-Token': env.POSTMARK_TOKEN, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      From: FROM, ReplyTo: INBOX, To: to, Cc: cc, Subject: subject, HtmlBody: html, TextBody: text, MessageStream: 'outbound', Tag: 'gift-card', Metadata: delivery && { delivery },
      Attachments: pdf && [{ Name: `gift-card-${code}.pdf`, Content: Buffer.from(pdf).toString('base64'), ContentType: 'application/pdf' }],
    }),
  });
  if (res.ok) return;
  const data = await res.json().catch(() => ({}));
  const err = new Error(`Postmark ${res.status}: ${data.Message || 'no details'}`);
  err.permanent = PERMANENT.includes(data.ErrorCode);
  throw err;
}

/** One id per attempt to send a card, so an attempt can be looked up afterwards. */
const deliveryId = (row) => `${row.id}-${row.claimed_at}`;

/** Did Postmark accept this attempt's email? */
export async function wasAccepted(env, row) {
  const query = new URLSearchParams({ count: '1', offset: '0', metadata_delivery: deliveryId(row) });
  const res = await fetch(`${env.POSTMARK_API || 'https://api.postmarkapp.com'}/messages/outbound?${query}`, {
    headers: { 'X-Postmark-Server-Token': env.POSTMARK_TOKEN, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Postmark ${res.status} looking up a message`);
  return (await res.json()).TotalCount > 0;
}

const shell = (body) => `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#eceae4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eceae4;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#faf7f0;border-radius:6px;overflow:hidden;">${body}</table>
</td></tr></table></body></html>`;
const SERIF = "font-family:'Playfair Display',Georgia,'Times New Roman',serif;";
const SANS = "font-family:'Open Sans',Helvetica,Arial,sans-serif;";

function cardHtml(card) {
  return `<tr><td><img src="${SITE}/images/gift/garland.jpg" width="600" alt="" style="display:block;width:100%;height:auto;border:0;"></td></tr>
<tr><td><a href="${CABINS_URL}"><img src="${SITE}/images/gift/email-header.jpg" width="600" alt="The Cabins at Country Road, beside Bear Creek" style="display:block;width:100%;height:auto;border:0;"></a></td></tr>
<tr><td align="center" style="padding:36px 32px 8px;${SERIF}color:#434343;font-size:20px;font-style:italic;">${esc(card.greeting)}</td></tr>
<tr><td align="center" style="padding:0 32px;${SERIF}color:#2c4a3e;font-size:36px;line-height:1.25;font-weight:600;">${esc(card.recipient)}</td></tr>
<tr><td align="center" style="padding:14px 32px 0;${SERIF}color:#434343;font-size:22px;">${esc(card.stay)}</td></tr>
${card.extra ? `<tr><td align="center" style="padding:6px 32px 0;${SANS}color:#434343;font-size:15px;">${esc(card.extra)}</td></tr>` : ''}
${card.message ? `<tr><td align="center" style="padding:24px 44px 0;${SERIF}color:#434343;font-size:17px;line-height:1.6;font-style:italic;">${esc(card.message)}</td></tr>` : ''}
<tr><td align="center" style="padding:16px 32px 28px;${SANS}color:#434343;font-size:14px;font-weight:600;">From ${esc(card.sender)}</td></tr>
<tr><td align="center" style="padding:0 32px;"><table role="presentation" cellpadding="0" cellspacing="0" style="border-top:1px solid #2c4a3e;border-bottom:1px solid #2c4a3e;"><tr>
<td style="padding:14px 18px;${SANS}color:#2c4a3e;font-size:18px;font-weight:600;">${esc(card.value)}</td>
<td style="padding:14px 18px;${SANS}color:#2c4a3e;font-size:18px;font-weight:600;letter-spacing:1px;">${esc(card.code)}</td></tr></table></td></tr>`;
}

export function sendRecipientEmail(env, row, card, pdf) {
  const html = shell(`${cardHtml(card)}
<tr><td align="center" style="padding:28px 32px 0;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#2c4a3e" style="border-radius:4px;"><a href="${CABINS_URL}" style="display:inline-block;padding:15px 34px;${SANS}color:#ffffff;font-size:16px;font-weight:600;text-decoration:none;">See the Cabins</a></td></tr></table></td></tr>
<tr><td align="center" style="padding:12px 32px 0;${SANS}font-size:15px;font-weight:600;"><a href="${CABINS_URL}" style="color:#2c4a3e;">thecabinsatcountryroad.com</a></td></tr>
<tr><td align="center" style="padding:20px 40px 36px;${SANS}color:#434343;font-size:14px;line-height:1.7;">To book, call <a href="tel:+13036741901" style="color:#2c4a3e;">(303) 674-1901</a> or reply to this email with your code and dates.</td></tr>`);
  const text = `${card.greeting}, ${card.recipient}!\n\n${card.stay} at The Cabins at Country Road${card.extra ? `, ${card.extra}` : ''}\n${card.message ? `\n"${card.message}"\n` : ''}\nFrom ${card.sender}\n\nValue: ${card.value}\nCode: ${card.code}\n\nTo book, call (303) 674-1901 or reply to this email with your code and dates.\nSee the cabins: ${CABINS_URL}`;
  return send(env, { to: row.recipient_email, cc: INBOX, subject: `${card.sender} sent you a stay at The Cabins at Country Road`, html, text, pdf, code: card.code, delivery: deliveryId(row) });
}

export function sendBuyerEmail(env, row, card, pdf) {
  const selfSend = !row.recipient_email;
  const when = selfSend ? 'Your gift card is attached, ready to send or print.' : row.send_on ? `We'll email it to ${row.recipient_email} on ${longDate(row.send_on)}.` : `We're emailing it to ${row.recipient_email}.`;
  const copy = selfSend ? '' : ' A copy is attached.';
  const html = shell(`<tr><td style="padding:32px 36px;${SANS}color:#434343;font-size:15px;line-height:1.7;">
<div style="${SERIF}color:#2c4a3e;font-size:26px;font-weight:600;padding-bottom:12px;">Your gift for ${esc(card.recipient)}</div>
${esc(when)}${copy}<br><br>
${esc(card.stay)}${card.extra ? `, ${esc(card.extra)}` : ''}<br><strong>${esc(card.value)}</strong> &nbsp;&middot;&nbsp; <strong>${esc(card.code)}</strong><br><br>
Something to change? Reply to this email or call <a href="tel:+13036741901" style="color:#2c4a3e;">(303) 674-1901</a>.</td></tr>`);
  const text = `Your gift for ${card.recipient}\n\n${when}${copy}\n\n${card.stay}${card.extra ? `, ${card.extra}` : ''}\n${card.value} - ${card.code}\n\nSomething to change? Reply to this email or call (303) 674-1901.`;
  return send(env, { to: row.buyer_email, cc: selfSend ? INBOX : undefined, subject: `Your gift card for ${card.recipient}`, html, text, pdf, code: card.code });
}

export function sendFailureAlert(env, row, reason) {
  const text = `Gift card ${row.code} for ${row.recipient_name} could not be emailed to ${row.recipient_email || 'its buyer'}.\n\n${reason}\n\nIt was bought by ${row.sender_name} (${row.buyer_email}). Correct the address and send it again from the staff gift card page.`;
  return send(env, { to: INBOX, subject: `Gift card ${row.code} was not delivered`, text, html: `<pre style="${SANS}white-space:pre-wrap;">${esc(text)}</pre>` });
}
