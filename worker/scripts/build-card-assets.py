"""Rebuild the fonts and artwork embedded in the gift card PDF (worker/src/card/).

Only needed when the card's photo, logo or fonts change:
  pip install fonttools brotli pillow
  python worker/scripts/build-card-assets.py            (run from the repo root)
  python worker/scripts/build-card-assets.py --images   (leave the fonts as they are)
"""
import io, json, re, sys, urllib.request, zlib
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from PIL import Image, ImageOps
from holiday_art import garland, panel

OUT = Path('worker/src/card')
PAPER = (250, 247, 240)  # must match PAPER in worker/src/gift-pdf.js
GREEN = (44, 74, 62)
FONTS = {
    'heading': 'Playfair+Display:wght@600',
    'italic': 'Playfair+Display:ital,wght@1,500',
    'body': 'Open+Sans:wght@400',
    'bold': 'Open+Sans:wght@600',
}

def download(url, agent='Mozilla/4.0'):  # the old agent makes Google Fonts serve plain TTF
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': agent})).read()

chars = [bytes([b]).decode('cp1252', 'ignore') for b in range(256)]
meta = json.loads((OUT / 'meta.json').read_text()) if '--images' in sys.argv else {}
for key, family in ({} if meta else FONTS).items():
    css = download(f'https://fonts.googleapis.com/css2?family={family}').decode()
    font = TTFont(io.BytesIO(download(re.search(r'https://[^)]+\.ttf', css).group(0))))
    opts = subset.Options(layout_features=[], hinting=False, notdef_outline=True)
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=[ord(c) for c in chars if c and ord(c) >= 32])
    sub.subset(font)
    buf = io.BytesIO(); font.save(buf); raw = buf.getvalue()
    (OUT / f'{key}.bin').write_bytes(zlib.compress(raw, 9))
    cmap, hmtx, scale = font.getBestCmap(), font['hmtx'], 1000 / font['head'].unitsPerEm
    meta[key] = {
        'length': len(raw),
        'ascent': round(font['hhea'].ascent * scale), 'descent': round(font['hhea'].descent * scale),
        'bbox': [round(getattr(font['head'], k) * scale) for k in ('xMin', 'yMin', 'xMax', 'yMax')],
        'widths': [round(hmtx[cmap[ord(c)]][0] * scale) if c and ord(c) in cmap else 0 for c in chars][32:],
    }

# Holiday look. For the year-round one: images/property/HDR2.jpg, centering (0.62, 0.5) for the card
# and (0.5, 0.45) for the email header, and panel(..., sprays=False).
photo = ImageOps.exif_transpose(Image.open('images/property/IMG_1171.jpeg')).convert('RGB')
w, h = photo.size
card = ImageOps.fit(photo.crop((int(w * .03), int(h * .10), int(w * .67), int(h * .80))), (900, 1320), Image.LANCZOS)
card.save(OUT / 'photo.bin', 'JPEG', quality=80, optimize=True)
card.resize((600, 880), Image.LANCZOS).save('images/gift/card-photo.jpg', quality=78, optimize=True, progressive=True)
ImageOps.fit(photo, (1200, 520), Image.LANCZOS, centering=(0.5, 0.36)).save(
    'images/gift/email-header.jpg', quality=76, optimize=True, progressive=True)

art = panel(342, 396, PAPER, GREEN)
art.save(OUT / 'panel.bin', 'JPEG', quality=88, optimize=True, subsampling=0)
art.save('images/gift/card-panel.jpg', quality=86, optimize=True, progressive=True, subsampling=0)
garland(600, 74, PAPER).save('images/gift/garland.jpg', quality=86, optimize=True, progressive=True, subsampling=0)

logo = Image.open('logo.png').convert('RGBA')
logo = logo.crop(logo.getchannel('A').getbbox())
alpha = logo.getchannel('A')
flat = Image.new('RGB', logo.size, PAPER)
flat.paste(Image.new('RGB', logo.size, GREEN), mask=alpha)
flat.thumbnail((700, 700), Image.LANCZOS)
flat.save(OUT / 'logo.bin', 'JPEG', quality=92, optimize=True, subsampling=0)
meta['images'] = {'photo': list(card.size), 'panel': list(art.size), 'logo': list(flat.size)}
(OUT / 'meta.json').write_text(json.dumps(meta, separators=(',', ':')))
print({p.name: p.stat().st_size for p in OUT.iterdir()})
