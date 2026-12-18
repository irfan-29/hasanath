// An ayah as a picture to share.
//
// Drawn on a canvas in the reader's own colours: the theme's accent as the
// background with a faint eight-pointed star pattern over it, a card holding
// the ayah (its Arabic, then each translation chosen), and the Hasanath mark
// with the app's mark and name on one line at the foot of the card; the
// link travels beside the picture, as its message. Light or dark follows the app.
//
// Everything is drawn here, nothing is fetched, so the picture is ready at
// once and works offline. The fonts are the ones the page already uses; they
// are waited for before drawing so the canvas does not fall back to another.

const WIDTH = 1080;
const MARGIN = 72;
const CARD_PAD = 64;
const TEXT_WIDTH = WIDTH - MARGIN * 2 - CARD_PAD * 2;

// The Material Symbols "mosque" glyph, as in logo-mark.svg (viewBox 0 -960 960 960).
const MOSQUE = 'M40-180v-449q-18-11-29-27T0-692.13q0-20.12 20.5-49Q41-770 70-798q29 28 49.5 56.87 20.5 28.88 20.5 49Q140-672 129-656q-11 16-29 27v189h110v-102q0-24 18.5-43t47.5-19q-13-22-19.5-43t-6.5-40.62q0-37.38 17.5-69.88Q285-790 316-810l131-88q14.57-11 32.79-11Q498-909 513-898l131 88q31 20 48.5 52.5t17.5 69.88q0 19.62-6.5 40.62-6.5 21-19.5 43 29 0 47.5 19t18.5 43v102h110v-189q-18-11-29-27t-11-36.13q0-20.12 20.5-49Q861-770 890-798q29 28 49.5 56.87 20.5 28.88 20.5 49Q960-672 949-656q-11 16-29 27v449q0 24.75-17.62 42.37Q884.75-120 860-120H560q-12.75 0-21.37-8.63Q530-137.25 530-150v-130q0-21.25-14.32-35.63Q501.35-330 480.18-330q-21.18 0-35.68 14.37Q430-301.25 430-280v130q0 12.75-8.62 21.37Q412.75-120 400-120H100q-24.75 0-42.37-17.63Q40-155.25 40-180Zm356-422h168q36.21 0 61.11-24.75Q650-651.5 650-687.5q0-22.5-10.5-41.5t-27.29-30.58L480-848l-132.21 88.42Q331-748 320.5-729T310-687.5q0 36 24.89 60.75Q359.79-602 396-602ZM100-180h270v-100q0-45.83 32.12-77.92 32.12-32.08 78-32.08T558-357.92q32 32.09 32 77.92v100h270v-200H750q-24.75 0-42.37-17.63Q690-415.25 690-440v-102H270v102q0 24.75-17.62 42.37Q234.75-380 210-380H100v200Zm380-362Zm0-60Zm0-2Z';

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function cssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

// The page's colours right now: the accent's two fill shades and whether the
// app is dark.
export function currentLook() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  return {
    dark,
    fillA: cssVar('--accent-fill-2', '#14b8a6'),
    fillB: cssVar('--accent-fill-3', '#0f766e'),
    accent: `rgb(${cssVar('--accent-rgb', '13 148 136').split(/\s+/).join(', ')})`,
    sans: cssVar('--font-sans', 'system-ui, sans-serif'),
  };
}

// Words into lines no wider than `width`. A single word wider than the line
// (a long URL) is left to overflow rather than broken mid-word.
function wrap(ctx, text, width) {
  const lines = [];
  for (const paragraph of String(text || '').split(/\n+/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const tryLine = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(tryLine).width > width) {
        lines.push(line);
        line = word;
      } else {
        line = tryLine;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// A light lattice of eight-pointed stars (two squares, one turned by 45°).
function pattern(ctx, w, h, colour) {
  const step = 132;
  const size = 34;
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  for (let row = 0, y = step / 2; y < h + step; row += 1, y += step) {
    for (let x = (row % 2 ? step : step / 2); x < w + step; x += step) {
      for (const angle of [0, Math.PI / 4]) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.strokeRect(-size / 2, -size / 2, size, size);
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Fonts the drawing needs, waited for (briefly) so the first picture is right.
async function fontsReady(families) {
  if (!document.fonts || !document.fonts.load) return;
  const loads = families.map((family) => document.fonts.load(`40px ${family}`).catch(() => {}));
  await Promise.race([Promise.all(loads), new Promise((resolve) => setTimeout(resolve, 1500))]);
}

const FOOT_GAP = 34;
const FOOT_ROW = 64;

// One ayah: its reference over the card, and its number in the Arabic's
// end-of-ayah marks.
export function drawAyahImage({ surahName, surahNo, ayahNo, arabic, arabicFont, parts, look }) {
  return drawShareImage({
    heading: `${surahName} · ${surahNo}:${ayahNo}`,
    arabic,
    arabicFont,
    arabicEnd: ` ﴿${String(ayahNo).replace(/\d/g, (d) => ARABIC_DIGITS[d])}﴾`,
    parts,
    look,
  });
}

// Anything shared as a picture (an ayah, a hadith, a dua): `heading` over the
// card, then the Arabic ('' to leave it out, with `arabicEnd` after it), then
// each of `parts` ([{ label, text }]) in order. Returns a canvas.
export async function drawShareImage({ heading, arabic, arabicFont, arabicEnd = '', parts, look = currentLook() }) {
  const quranFamily = `'${arabicFont || 'QPC-Hafs'}', serif`;
  const textFamily = `'Mukta Malar', ${look.sans}`;
  await fontsReady([quranFamily, textFamily, look.sans]);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const ink = look.dark ? '#e7eef6' : '#0f172a';
  const muted = look.dark ? 'rgba(231, 238, 246, 0.62)' : 'rgba(15, 23, 42, 0.55)';
  const rule = look.dark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(15, 23, 42, 0.09)';

  // ---- Measure: every line and its height, before anything is drawn.
  const blocks = [];
  // A long heading (a dua's title) wraps; the room left is for its letter
  // spacing, which measuring does not count.
  const labelFont = `800 28px ${look.sans}`;
  ctx.font = labelFont;
  const labelLines = wrap(ctx, String(heading || '').toUpperCase(), TEXT_WIDTH - 120);
  blocks.push({ kind: 'label', font: labelFont, lines: labelLines, lineHeight: 42, gapAfter: 34 });

  if (arabic) {
    // Long Arabic (a hadith with its chain) is set a little smaller.
    const long = arabic.length > 420;
    const font = `${long ? 46 : 56}px ${quranFamily}`;
    ctx.font = font;
    ctx.direction = 'rtl';
    const lines = wrap(ctx, `${arabic}${arabicEnd}`, TEXT_WIDTH);
    blocks.push({ kind: 'arabic', font, lines, lineHeight: long ? 88 : 104, rtl: true, gapAfter: parts.length ? 30 : 0 });
  }

  parts.forEach((part, i) => {
    if (arabic || i > 0) blocks.push({ kind: 'rule', height: 2, gapAfter: 30 });
    if (part.label) blocks.push({ kind: 'edition', font: `800 22px ${look.sans}`, lines: [String(part.label).toUpperCase()], height: 30, gapAfter: 12 });
    const rtl = RTL.test(part.text);
    const font = rtl ? `40px ${textFamily}` : `36px ${textFamily}`;
    ctx.font = font;
    ctx.direction = rtl ? 'rtl' : 'ltr';
    blocks.push({ kind: 'text', font, lines: wrap(ctx, part.text, TEXT_WIDTH), lineHeight: rtl ? 66 : 56, rtl, gapAfter: 26 });
  });

  const blockHeight = (b) => (b.lineHeight ? b.lines.length * b.lineHeight : b.height);
  let cardHeight = CARD_PAD * 2;
  blocks.forEach((b, i) => { cardHeight += blockHeight(b) + (i < blocks.length - 1 ? b.gapAfter : 0); });
  // The foot of the card: a rule, then the mark and the name.
  cardHeight += FOOT_GAP * 2 + 2 + FOOT_ROW;
  // Even room for the background above and below the card.
  const height = MARGIN * 2 + cardHeight;

  canvas.width = WIDTH;
  canvas.height = height;

  // ---- Background: the accent, deeper when the app is dark, with the pattern.
  const bg = ctx.createLinearGradient(0, 0, WIDTH, height);
  bg.addColorStop(0, look.fillA);
  bg.addColorStop(1, look.fillB);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WIDTH, height);
  if (look.dark) {
    ctx.fillStyle = 'rgba(3, 10, 20, 0.55)';
    ctx.fillRect(0, 0, WIDTH, height);
  }
  pattern(ctx, WIDTH, height, look.dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.13)');

  // ---- The card.
  const cardX = MARGIN;
  const cardY = MARGIN;
  const cardW = WIDTH - MARGIN * 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 18;
  roundRect(ctx, cardX, cardY, cardW, cardHeight, 44);
  ctx.fillStyle = look.dark ? '#0f1a2b' : '#ffffff';
  ctx.fill();
  ctx.restore();

  let y = cardY + CARD_PAD;
  const left = cardX + CARD_PAD;
  const right = cardX + cardW - CARD_PAD;
  const middle = WIDTH / 2;
  ctx.textBaseline = 'alphabetic';
  blocks.forEach((b, i) => {
    if (b.kind === 'rule') {
      ctx.fillStyle = rule;
      ctx.fillRect(left, y, TEXT_WIDTH, 2);
    } else if (b.kind === 'label' || b.kind === 'edition') {
      ctx.font = b.font;
      ctx.direction = 'ltr';
      ctx.fillStyle = b.kind === 'label' ? look.accent : muted;
      if ('letterSpacing' in ctx) ctx.letterSpacing = b.kind === 'label' ? '4px' : '2px';
      ctx.textAlign = b.kind === 'label' ? 'center' : 'left';
      if (b.kind === 'label') {
        b.lines.forEach((line, n) => ctx.fillText(line, middle, y + (n + 1) * b.lineHeight - 12));
      } else {
        ctx.fillText(b.lines[0], left, y + b.height - 10);
      }
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    } else {
      ctx.font = b.font;
      ctx.direction = b.rtl ? 'rtl' : 'ltr';
      ctx.fillStyle = ink;
      // The Arabic is centred; a translation keeps to its own reading edge.
      const align = b.kind === 'arabic' ? 'center' : b.rtl ? 'right' : 'left';
      ctx.textAlign = align;
      const x = align === 'center' ? middle : align === 'right' ? right : left;
      b.lines.forEach((line, n) => {
        ctx.fillText(line, x, y + (n + 1) * b.lineHeight - b.lineHeight * 0.3);
      });
    }
    y += blockHeight(b) + (i < blocks.length - 1 ? b.gapAfter : 0);
  });

  // ---- The mark and the name on one line, at the foot of the card.
  y += FOOT_GAP;
  ctx.fillStyle = rule;
  ctx.fillRect(left, y, right - left, 2);
  y += 2 + FOOT_GAP;
  // Like a store listing: the mark, then the name over the web address.
  const tile = FOOT_ROW;
  const name = 'Hasanath';
  const site = 'hasanath.app';
  ctx.direction = 'ltr';
  ctx.font = `800 32px ${look.sans}`;
  const nameWidth = ctx.measureText(name).width;
  ctx.font = `600 22px ${look.sans}`;
  const textWidth = Math.max(nameWidth, ctx.measureText(site).width);
  const rowX = middle - (tile + 18 + textWidth) / 2;
  ctx.save();
  roundRect(ctx, rowX, y, tile, tile, 18);
  ctx.fillStyle = look.fillB;
  ctx.fill();
  ctx.translate(rowX + 12, y + 12 + 40);
  ctx.scale(40 / 960, 40 / 960);
  ctx.fillStyle = '#ffffff';
  ctx.fill(new Path2D(MOSQUE));
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  ctx.font = `800 32px ${look.sans}`;
  ctx.fillText(name, rowX + tile + 18, y + 30);
  ctx.fillStyle = muted;
  ctx.font = `600 22px ${look.sans}`;
  ctx.fillText(site, rowX + tile + 18, y + 58);

  return canvas;
}

export function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no-image'))), 'image/png');
  });
}
