"""Fir branches and berries for the holiday gift card and emails. Used by build-card-assets.py."""
import math, random
from PIL import Image, ImageDraw

GREENS = [(44, 74, 62), (58, 96, 78), (76, 117, 92), (101, 140, 112)]
WOOD = (104, 80, 60)
BERRY, BERRY_DARK, GLINT = (158, 42, 47), (122, 29, 35), (226, 150, 150)
SS = 3  # drawn this much larger, then scaled down for smooth edges


class Art:
    def __init__(self, w, h, scale, paper, seed=7):
        self.size, self.k = (round(w * scale), round(h * scale)), scale * SS
        self.img = Image.new('RGB', (self.size[0] * SS, self.size[1] * SS), paper)
        self.d, self.rng = ImageDraw.Draw(self.img), random.Random(seed)

    def line(self, x1, y1, x2, y2, color, width):
        k = self.k
        self.d.line((x1 * k, y1 * k, x2 * k, y2 * k), fill=color, width=max(1, round(width * k)))

    def branch(self, x, y, angle, length, needle=11, bend=0.0, twigs=True):
        """One fir branch; angle in degrees, 0 = right, 90 = down."""
        r, steps = self.rng, int(length / 1.1)
        a = math.radians(angle)
        for i in range(steps):
            t = i / steps
            nx, ny = x + math.cos(a) * length / steps, y + math.sin(a) * length / steps
            self.line(x, y, nx, ny, WOOD, 1.3 * (1 - t) + 0.4)
            x, y = nx, ny
            a += math.radians(bend) / steps
            reach = needle * (1 - 0.55 * t) * r.uniform(0.75, 1.1)
            for side in (-1, 1):
                b = a + side * math.radians(r.uniform(32, 58))
                self.line(x, y, x + math.cos(b) * reach, y + math.sin(b) * reach, r.choice(GREENS), 0.62)
            if twigs and i and i % max(1, steps // 4) == 0 and t < 0.8:
                side = 1 if (i // max(1, steps // 4)) % 2 else -1
                self.branch(x, y, math.degrees(a) + side * 38, length * 0.36 * (1 - 0.4 * t), needle * 0.72, twigs=False)

    def berry(self, x, y, size):
        k = self.k
        def dot(cx, cy, s, c):
            self.d.ellipse(((cx - s) * k, (cy - s) * k, (cx + s) * k, (cy + s) * k), fill=c)
        dot(x, y, size, BERRY_DARK)
        dot(x - size * 0.08, y - size * 0.1, size * 0.88, BERRY)
        dot(x - size * 0.34, y - size * 0.38, size * 0.22, GLINT)

    def done(self):
        return self.img.resize(self.size, Image.LANCZOS)


def panel(w, h, paper, green, scale=3, sprays=True):
    """Right side of the card: paper, border, and a spray of fir in each top corner."""
    art = Art(w, h, scale, paper)
    k, m = art.k, 14
    art.d.rectangle((m * k, m * k, (w - m) * k, (h - m) * k), outline=green, width=round(0.7 * k))
    for flip in (False, True) if sprays else ():
        X = (lambda v: w - v) if flip else (lambda v: v)
        for angle, length, bend in ((82, 78, 10), (6, 88, -4), (60, 54, 8), (30, 60, -6)):
            art.branch(X(7), 7, 180 - angle if flip else angle, length, 10, -bend if flip else bend)
        for bx, by, s in ((17, 19, 4.6), (27, 13, 3.9), (13, 30, 3.8), (29, 24, 3.3), (43, 16, 2.6), (16, 47, 2.6)):
            art.berry(X(bx), by, s)
    return art.done()


def garland(w, h, paper, scale=2):
    """A strip of garland that hangs across the top of an email."""
    art = Art(w, h, scale, paper, seed=11)
    swags, sag = 3, h * 0.42
    span = w / swags
    at = lambda x: 5 + sag * (1 - (2 * ((x % span) / span) - 1) ** 2)
    x = -10.0
    while x < w + 10:
        slope = math.degrees(math.atan2(at(x + 1) - at(x), 1)) if (x % span) < span - 1 else 0
        art.branch(x, at(x), slope + art.rng.uniform(-24, 24), 34, 11, twigs=False)
        x += 9
    for i in range(swags + 1):
        for dx, dy, s in ((0, 3, 5), (-9, 7, 4), (9, 8, 4.2), (1, 12, 3.6)):
            art.berry(i * span + dx, 5 + dy, s)
    for i in range(swags):
        for f in (0.26, 0.5, 0.74):
            art.berry((i + f) * span, at((i + f) * span) + art.rng.uniform(-1, 3), 2.9)
    return art.done()
