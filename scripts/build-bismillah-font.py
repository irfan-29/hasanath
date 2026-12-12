"""Builds assets/fonts/bismillah.ttf, the calligraphy on the app's opening screen.

    python3 scripts/build-bismillah-font.py /path/to/Amiri-Bold.ttf

The source is the Bismillah sign (U+FDFD) of Amiri Bold (SIL Open Font
License): a calligraphic Bismillah in which the "s" of "Bism" is drawn out in
one long sweeping line. In the font that line is about half the width of the
whole piece, which on a phone leaves the words small at one end of a long
stroke. This script shortens the sweep to a fifth of its length (KEEP) and
keeps everything else exactly as drawn, then saves a font holding only that
sign.

How the sweep is shortened: every point of the outline is moved by a smooth
rule. Left of SWEEP_FROM nothing moves; between SWEEP_FROM and SWEEP_TO
distances shrink to KEEP of what they were (easing in and out over EASE
units); right of SWEEP_TO everything shifts left by the amount removed.

Squeezing sideways alone is not enough. The sweep is not level: it is a
shallow bowl, sinking towards its middle and rising again. Squeezed to a
fifth of its length with its depth untouched, that bowl turns into a sharp
dip, which reads as a bend in the line. So each point is also moved up or
down by just enough that the line keeps the slope it had at every point: the
bowl becomes a fifth as deep as well as a fifth as long, and the stroke runs
on smoothly as it does in the original. Its thickness is never changed.

Needs fontTools (pip install fonttools). The output is committed, so building
the app does not need this script or the source font.
"""
import sys
from fontTools import subset
from fontTools.pens.basePen import BasePen
from fontTools.pens.filterPen import FilterPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

SIGN = 0xFDFD
SWEEP_FROM, SWEEP_TO = 5100, 10400   # where the long line runs, in font units
EASE = 400                           # how gradually the squeeze starts and stops
KEEP = 0.2                           # the sweep keeps this share of its length
OUT = 'assets/fonts/bismillah.ttf'


def squeeze(x):
    """Where a point at x ends up."""
    a, b, e, k = SWEEP_FROM, SWEEP_TO, EASE, KEEP
    ramp = lambda u: u ** 3 - u ** 4 / 2          # integral of the smooth step
    if x <= a:
        return x
    if x < a + e:
        u = (x - a) / e
        return a + e * (u - (1 - k) * ramp(u))
    start_mid = a + e * (1 + k) / 2
    if x <= b - e:
        return start_mid + k * (x - a - e)
    end_mid = start_mid + k * (b - e - (a + e))
    if x < b:
        u = (x - (b - e)) / e
        return end_mid + e * (k * u + (1 - k) * ramp(u))
    return end_mid + e * (1 + k) / 2 + (x - b)


class Flatten(BasePen):
    """Turns an outline into short straight pieces, for measuring it."""

    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.pieces = []
        self.at = self.start = None

    def _moveTo(self, pt):
        self.at = self.start = pt

    def _lineTo(self, pt):
        self.pieces.append((self.at, pt))
        self.at = pt

    def _curveToOne(self, c1, c2, end):
        p0 = self.at
        for i in range(1, 17):
            u = i / 16
            self._lineTo(tuple(
                (1 - u) ** 3 * p0[k] + 3 * (1 - u) ** 2 * u * c1[k] + 3 * (1 - u) * u * u * c2[k] + u ** 3 * end[k]
                for k in (0, 1)))

    def _qCurveToOne(self, c1, end):
        p0 = self.at
        for i in range(1, 17):
            u = i / 16
            self._lineTo(tuple((1 - u) ** 2 * p0[k] + 2 * (1 - u) * u * c1[k] + u * u * end[k] for k in (0, 1)))

    def _closePath(self):
        if self.at != self.start:
            self._lineTo(self.start)


def lift_table(recording, glyphs):
    """How far up or down to move a point at each x so the sweep keeps its slope.

    Returns (xs, lifts): sample positions along the sweep and the vertical move
    at each. The middle line of the stroke is measured from the outline; the
    new middle line climbs and falls at the same rate as the old one at every
    matching point, over the shorter distance.
    """
    flat = Flatten(glyphs)
    recording.replay(flat)

    def middle(x):
        hits = sorted(
            y0 + (y1 - y0) * (x - x0) / (x1 - x0)
            for (x0, y0), (x1, y1) in flat.pieces if (x0 <= x < x1) or (x1 <= x < x0))
        if len(hits) != 2:
            raise SystemExit(f'expected only the sweep at x={x}, found {len(hits) // 2} strokes')
        return (hits[0] + hits[1]) / 2

    step = 20
    xs = [SWEEP_FROM + i * step for i in range((SWEEP_TO - SWEEP_FROM) // step + 1)]
    mids = [middle(x + 0.37) for x in xs]   # off the grid the outline's points sit on
    new_mid = mids[0]
    lifts = [0.0]
    for i in range(1, len(xs)):
        rate = (squeeze(xs[i]) - squeeze(xs[i - 1])) / step     # how much this stretch shrank
        new_mid += (mids[i] - mids[i - 1]) * rate
        lifts.append(new_mid - mids[i])
    return xs, lifts


class SqueezePen(FilterPen):
    """Passes an outline on with every point moved: sideways by squeeze(), and
    up or down by the lift for its position."""

    def __init__(self, out, xs, lifts):
        super().__init__(out)
        self.xs, self.lifts = xs, lifts

    def _lift(self, x):
        xs, lifts = self.xs, self.lifts
        if x <= xs[0]:
            return 0.0
        if x >= xs[-1]:
            return lifts[-1]
        i = int((x - xs[0]) // (xs[1] - xs[0]))
        u = (x - xs[i]) / (xs[i + 1] - xs[i])
        return lifts[i] + (lifts[i + 1] - lifts[i]) * u

    def _move(self, pt):
        return None if pt is None else (squeeze(pt[0]), pt[1] + self._lift(pt[0]))

    def moveTo(self, pt):
        self._outPen.moveTo(self._move(pt))

    def lineTo(self, pt):
        self._outPen.lineTo(self._move(pt))

    def qCurveTo(self, *points):
        self._outPen.qCurveTo(*[self._move(p) for p in points])

    def curveTo(self, *points):
        self._outPen.curveTo(*[self._move(p) for p in points])


def main(source):
    font = TTFont(source)
    glyphs = font.getGlyphSet()
    name = font.getBestCmap()[SIGN]

    # The sign is assembled from parts; flatten it into one outline first.
    flat = DecomposingRecordingPen(glyphs)
    glyphs[name].draw(flat)
    xs, lifts = lift_table(flat, glyphs)
    pen = TTGlyphPen(None)
    flat.replay(SqueezePen(pen, xs, lifts))
    font['glyf'][name] = pen.glyph()

    advance, _ = font['hmtx'][name]
    removed = SWEEP_TO - squeeze(SWEEP_TO)
    font['hmtx'][name] = (int(round(advance - removed)), font['hmtx'][name][1])

    # This is no longer Amiri as published, so it does not carry its name.
    for record in font['name'].names:
        if record.nameID in (1, 4, 16):
            record.string = 'Hasanath Bismillah'
        elif record.nameID == 6:
            record.string = 'HasanathBismillah'
        elif record.nameID == 3:
            record.string = 'Hasanath Bismillah, from the Bismillah sign of Amiri Bold'

    options = subset.Options()
    options.layout_features = []
    options.name_IDs = ['*']
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=[SIGN])
    subsetter.subset(font)
    subset.save_font(font, OUT, options)
    print(f'{OUT}: sweep shortened by {removed:.0f} units')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
