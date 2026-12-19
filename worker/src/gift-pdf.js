/**
 * Draws the gift card as a one-page PDF. Written by hand rather than with a
 * PDF library: fonts and images are pre-compressed at build time (see
 * scripts/build-card-assets.py), so this is just text layout and costs almost
 * no CPU, which matters on Cloudflare Workers.
 */
import meta from './card/meta.json';
import headingFont from './card/heading.bin';
import italicFont from './card/italic.bin';
import bodyFont from './card/body.bin';
import boldFont from './card/bold.bin';
import photo from './card/photo.bin';
import logo from './card/logo.bin';

const W = 612;
const H = 396;
const PHOTO_W = 270;
const CENTER = PHOTO_W + (W - PHOTO_W) / 2;
const TEXT_W = 270;
const PAPER = '0.980 0.969 0.941';
const GREEN = '0.173 0.290 0.243';
const INK = '0.263 0.263 0.263';

// Windows-1252 slots 0x80-0x9F that differ from Latin-1
const CP1252 = {
  '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137,
  'Š': 138, '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149,
  '–': 150, '—': 151, '˜': 152, '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159,
};

function charCode(ch) {
  const code = ch.codePointAt(0);
  if ((code >= 32 && code < 127) || (code >= 160 && code < 256)) return code;
  return CP1252[ch] || 0;
}

/** Text the card's fonts can print: other accents are simplified, emoji dropped. */
export function printable(text) {
  let out = '';
  for (const ch of String(text || '').normalize('NFC').replace(/\s+/g, ' ')) {
    if (charCode(ch)) { out += ch; continue; }
    for (const part of ch.normalize('NFKD')) if (charCode(part)) out += part;
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

function width(text, font, size, spacing = 0) {
  let total = 0;
  for (const ch of text) total += meta[font].widths[charCode(ch) - 32];
  return (total * size) / 1000 + spacing * Math.max(0, text.length - 1);
}

function hex(text) {
  let out = '';
  for (const ch of text) out += charCode(ch).toString(16).padStart(2, '0');
  return `<${out}>`;
}

function centered(text, font, size, y, color, spacing = 0) {
  const x = CENTER - width(text, font, size, spacing) / 2;
  return `BT /${font} ${size} Tf ${color} rg ${spacing} Tc ${x.toFixed(2)} ${y.toFixed(2)} Td ${hex(text)} Tj ET\n`;
}

function fit(text, font, size, min) {
  while (size > min && width(text, font, size) > TEXT_W) size -= 1;
  while (width(text, font, size) > TEXT_W) text = text.replace(/.…?$/, '…');
  return { text, size };
}

function wrap(text, font, size) {
  const lines = [];
  let line = '';
  for (let word of text.split(' ')) {
    while (width(word, font, size) > TEXT_W) { // one very long word
      let cut = word.length - 1;
      while (width(word.slice(0, cut), font, size) > TEXT_W) cut -= 1;
      if (line) { lines.push(line); line = ''; }
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    const next = line ? `${line} ${word}` : word;
    if (width(next, font, size) > TEXT_W) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const WEBSITE = 'thecabinsatcountryroad.com';
const CONTACT = 'To book: (303) 674-1901 or info@thecabinsatcountryroad.com';
const CABINS_URL = 'https://thecabinsatcountryroad.com/cabins.html?utm_source=gift-card&utm_medium=pdf';

/** Tappable areas: photo, logo and web address open the site; phone and email do what they say. */
function links() {
  const contactLeft = CENTER - width(CONTACT, 'body', 7.6) / 2;
  const at = (part) => contactLeft + width(CONTACT.slice(0, CONTACT.indexOf(part)), 'body', 7.6);
  const half = width(WEBSITE, 'bold', 11) / 2;
  const phone = '(303) 674-1901';
  const email = 'info@thecabinsatcountryroad.com';
  return [
    [0, 0, PHOTO_W, H, CABINS_URL],
    [CENTER - 70, H - 80, CENTER + 70, H - 26, CABINS_URL],
    [CENTER - half - 4, 50, CENTER + half + 4, 67, CABINS_URL],
    [at(phone), 37, at(phone) + width(phone, 'body', 7.6), 48, 'tel:+13036741901'],
    [at(email), 37, at(email) + width(email, 'body', 7.6), 48, `mailto:${email}`],
  ].map(([x1, y1, x2, y2, uri]) =>
    `<< /Type /Annot /Subtype /Link /Rect [${[x1, y1, x2, y2].map((n) => n.toFixed(1)).join(' ')}] /Border [0 0 0] /A << /S /URI /URI (${uri}) >> >>`).join(' ');
}

/** card: { greeting, recipient, sender, stay, extra, message, value, code, terms } - all strings */
function drawing(card) {
  const [lw, lh] = meta.images.logo;
  const logoH = 50;
  const logoW = (lw / lh) * logoH;
  let s = `${PAPER} rg 0 0 ${W} ${H} re f\n`;
  s += `q ${PHOTO_W} 0 0 ${H} 0 0 cm /photo Do Q\n`;
  s += `q ${GREEN} RG 0.6 w ${PHOTO_W + 14} 14 ${W - PHOTO_W - 28} ${H - 28} re S Q\n`;
  s += `q ${logoW.toFixed(2)} 0 0 ${logoH} ${(CENTER - logoW / 2).toFixed(2)} ${H - 28 - logoH} cm /logo Do Q\n`;

  const name = fit(printable(card.recipient), 'heading', 29, 11);
  const stay = fit(printable(card.stay), 'heading', 17, 12);
  const sender = fit(`From ${printable(card.sender)}`, 'bold', 9.5, 7.5);
  let size = 10.5; // long messages get smaller until all of it fits
  let message = wrap(printable(card.message), 'italic', size);
  while (message.length * size * 1.33 > 85) { size -= 0.5; message = wrap(printable(card.message), 'italic', size); }
  const lineH = size * 1.33;

  // Top block hangs from the logo, message block is centred in what's left
  let y = H - 106;
  s += centered(printable(card.greeting), 'italic', 14, y, INK);
  y -= 32;
  s += centered(name.text, 'heading', name.size, y, GREEN);
  y -= 26;
  s += centered(stay.text, 'heading', stay.size, y, INK);
  if (card.extra) {
    y -= 16;
    s += centered(printable(card.extra), 'body', 9.5, y, INK);
  }
  const blockH = message.length * lineH + (message.length ? 8 : 0) + 8;
  let my = y - 10 - Math.max(0, (y - 10 - 104 - blockH) / 2) - 8;
  for (const line of message) { s += centered(line, 'italic', size, my, INK); my -= lineH; }
  if (message.length) my -= 6;
  s += centered(sender.text, 'bold', sender.size, my, INK);

  s += `q ${GREEN} RG 0.4 w ${CENTER - 120} 93 m ${CENTER + 120} 93 l S Q\n`;
  s += centered(`${card.value}   ·   ${card.code}`, 'bold', 12.5, 74, GREEN, 0.6);
  s += centered(WEBSITE, 'bold', 11, 55, GREEN);
  s += centered(CONTACT, 'body', 7.6, 40, INK);
  s += centered(card.terms, 'body', 7.6, 28, INK);
  return s;
}

const latin1 = (str) => Uint8Array.from(str, (c) => c.charCodeAt(0));

export function giftCardPdf(card) {
  const fonts = { heading: headingFont, italic: italicFont, body: bodyFont, bold: boldFont };
  const images = { photo, logo };
  const objects = []; // each: [dictionary, optional stream bytes]
  const add = (dict, stream) => objects.push([dict, stream]);

  const fontRefs = [];
  const imageRefs = [];
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(''); // page, filled in below once the resource ids are known
  const content = latin1(drawing(card));
  add(`<< /Length ${content.length} >>`, content);
  for (const [key, data] of Object.entries(fonts)) {
    const m = meta[key];
    const id = objects.length + 1;
    const file = new Uint8Array(data);
    const name = `CRC${key}`;
    fontRefs.push(`/${key} ${id} 0 R`);
    add(`<< /Type /Font /Subtype /TrueType /BaseFont /${name} /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${m.widths.join(' ')}] /FontDescriptor ${id + 1} 0 R >>`);
    add(`<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${m.bbox.join(' ')}] /ItalicAngle ${key === 'italic' ? -12 : 0} /Ascent ${m.ascent} /Descent ${m.descent} /CapHeight 700 /StemV 80 /FontFile2 ${id + 2} 0 R >>`);
    add(`<< /Length ${file.length} /Length1 ${m.length} /Filter /FlateDecode >>`, file);
  }
  for (const [key, data] of Object.entries(images)) {
    const [w, h] = meta.images[key];
    const file = new Uint8Array(data);
    imageRefs.push(`/${key} ${objects.length + 1} 0 R`);
    add(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${file.length} >>`, file);
  }
  add('<< /Title (Gift card - The Cabins at Country Road) >>');
  const infoId = objects.length;
  objects[2] = [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents 4 0 R /Annots [${links()}] /Resources << /Font << ${fontRefs.join(' ')} >> /XObject << ${imageRefs.join(' ')} >> >> >>`];

  const chunks = [latin1('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n')];
  let offset = chunks[0].length;
  const push = (bytes) => { chunks.push(bytes); offset += bytes.length; };
  const offsets = [];
  objects.forEach(([dict, stream], i) => {
    offsets.push(offset);
    push(latin1(`${i + 1} 0 obj\n${dict}\n${stream ? 'stream\n' : ''}`));
    if (stream) { push(stream); push(latin1('\nendstream\n')); }
    push(latin1('endobj\n'));
  });
  const xref = offset;
  push(latin1(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  ));

  const out = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
