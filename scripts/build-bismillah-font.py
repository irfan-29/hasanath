"""Builds assets/fonts/bismillah.ttf, the calligraphy on the app's opening screen.

    python3 scripts/build-bismillah-font.py /path/to/Amiri-Bold.ttf

The source is the Bismillah sign (U+FDFD) of Amiri Bold (SIL Open Font
License): a calligraphic Bismillah in which the "s" of "Bism" is drawn out in
one long sweeping line. In the font that line is about half the width of the
whole piece, which on a phone leaves the words small at one end of a long
stroke. This script shortens the sweep to a fifth of its length (KEEP) and
keeps everything else exactly as drawn, then saves a font holding only that
sign.

How the sweep is shortened: every point of the outline is moved sideways by a
smooth rule. Left of SWEEP_FROM nothing moves; between SWEEP_FROM and
SWEEP_TO distances shrink to KEEP of what they were (easing in and out over EASE units, so the
line keeps a smooth curve where the squeeze starts and stops); right of
SWEEP_TO everything shifts left by the amount removed. Heights never change,
so the thickness of the stroke is untouched.

Needs fontTools (pip install fonttools). The output is committed, so building
the app does not need this script or the source font.
"""
import sys
from fontTools import subset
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


class SqueezePen(FilterPen):
    """Passes an outline on with every point moved by squeeze()."""

    @staticmethod
    def _move(pt):
        return None if pt is None else (squeeze(pt[0]), pt[1])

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
    pen = TTGlyphPen(None)
    flat.replay(SqueezePen(pen))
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
