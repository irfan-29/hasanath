import { useEffect, useRef, useState } from 'react';
import { CELEBRATE_EVENT } from '../services/celebrate';
import { tx } from '../i18n';

// A burst from both sides of the screen, for something just finished (see
// services/celebrate.js for when, and for which look it takes this time). It
// is drawn on one canvas over the page that takes no taps, so nothing under it
// is blocked, and it is gone in about two and a half seconds.
//
// When what was finished keeps a streak going, the count comes with it: a badge
// in the middle of the screen with a flame, "5 day streak". It takes no taps
// either and leaves by itself.
//
// Someone who has asked their phone for less motion gets no burst: the page's
// own words ("5 of 5 logged", "Target reached") already say it. The streak is
// still shown, standing still.

// The colours of the Salah ring: the app's own colour in four tones, and the
// ring's warm end, so a burst matches whichever app colour is chosen.
const TONES = ['--accent-fill-1', '--accent-fill-2', '--accent-fill-bright', '--accent-fill-3'];
const WARM = '#e6bd74';
const FALLBACK = ['#0d9488', '#14b8a6', '#5eead4', '#0f766e'];

// A quick shot that the air soon slows, then a flutter down at about 360px a
// second, as paper falls: most of what the eye gets is the fall.
const GRAVITY = 1150;   // px per second, per second
const DRAG = 3.2;       // how fast the air takes the speed away, per second
const MOST = 320;       // pieces on the screen at once

// A streak is a run: one day is only its start, so the badge begins at two.
const SHORTEST_STREAK = 2;
const STREAK_STAYS = 2600;    // ms on the screen before it starts to leave
const STREAK_LEAVES = 300;    // ms it takes to leave

// What each look throws. 'side' is how many pieces one side throws in a full
// celebration (a small one throws about a third); 'mix' is each kind of piece
// with its share of them.
const LOOKS = {
  confetti: { side: 70, mix: [['paper', 66], ['dot', 20], ['ribbon', 14]] },
  stars: { side: 50, mix: [['star', 46], ['crescent', 22], ['dot', 32]] },
  flowers: { side: 48, mix: [['flower', 48], ['petal', 24], ['dot', 28]] },
  sparkles: { side: 52, mix: [['spark', 54], ['dot', 46]] },
  gifts: { side: 48, mix: [['gift', 30], ['ribbon', 22], ['paper', 26], ['dot', 22]] }
};

// The smallest and largest size of each kind of piece, in px.
const SIZES = {
  paper: [6, 12],
  dot: [5, 9],
  ribbon: [4, 4],
  star: [13, 21],
  crescent: [13, 20],
  flower: [14, 22],
  petal: [9, 14],
  spark: [13, 24],
  gift: [17, 25]
};

// The drawn pieces, one unit across and centred, made once.
function shapes() {
  if (typeof Path2D === 'undefined') return null;
  const circle = (path, x, y, r) => {
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, Math.PI * 2);
  };

  const star = new Path2D();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 ? 0.21 : 0.46;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    if (i) star.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else star.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  star.closePath();

  // A crescent: a circle with a smaller one, set a little to the right, taken out.
  const R = 0.5;
  const r = 0.41;
  const d = 0.2;
  const x = (R * R - r * r + d * d) / (2 * d);
  const y = Math.sqrt(R * R - x * x);
  const outer = Math.atan2(y, x);
  const inner = Math.atan2(y, x - d);
  const crescent = new Path2D();
  crescent.arc(-0.06, 0, R, outer, Math.PI * 2 - outer);
  crescent.arc(d - 0.06, 0, r, Math.PI * 2 - inner, inner, true);
  crescent.closePath();

  const flower = new Path2D();
  for (let i = 0; i < 5; i += 1) {
    const a = -Math.PI / 2 + i * Math.PI * 2 / 5;
    circle(flower, Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0.21);
  }
  const flowerHeart = new Path2D();
  circle(flowerHeart, 0, 0, 0.15);

  const petal = new Path2D();
  petal.moveTo(0, -0.5);
  petal.quadraticCurveTo(0.44, 0, 0, 0.5);
  petal.quadraticCurveTo(-0.44, 0, 0, -0.5);

  // A sparkle: four points drawn in towards the middle.
  const spark = new Path2D();
  spark.moveTo(0, -0.5);
  spark.quadraticCurveTo(0.07, -0.07, 0.5, 0);
  spark.quadraticCurveTo(0.07, 0.07, 0, 0.5);
  spark.quadraticCurveTo(-0.07, 0.07, -0.5, 0);
  spark.quadraticCurveTo(-0.07, -0.07, 0, -0.5);

  // A gift: a box with a wider lid, and a ribbon tied in a bow.
  const gift = new Path2D();
  gift.rect(-0.4, -0.1, 0.8, 0.58);
  gift.rect(-0.48, -0.28, 0.96, 0.2);
  const giftRibbon = new Path2D();
  giftRibbon.rect(-0.085, -0.28, 0.17, 0.76);
  circle(giftRibbon, -0.15, -0.39, 0.125);
  circle(giftRibbon, 0.15, -0.39, 0.125);

  return { star, crescent, flower, flowerHeart, petal, spark, gift, giftRibbon };
}

function colours() {
  const style = getComputedStyle(document.documentElement);
  const tones = TONES.map((name) => style.getPropertyValue(name).trim()).filter(Boolean);
  const own = tones.length ? tones : FALLBACK;
  return { own, all: [...own, ...own, WARM, WARM] };
}

const between = (least, most) => least + Math.random() * (most - least);
const oneOf = (list) => list[Math.floor(Math.random() * list.length)];

function kindFrom(mix) {
  let at = Math.random() * mix.reduce((sum, [, share]) => sum + share, 0);
  const found = mix.find(([, share]) => {
    at -= share;
    return at < 0;
  });
  return (found || mix[0])[0];
}

// One side of the burst, from the left edge (side -1) or the right (side 1):
// it throws its pieces up and in towards the middle of the screen.
function throwFrom(side, width, height, count, mix, palette, force) {
  // A phone is the measure: a taller screen is thrown higher, a wider one further in.
  const up = Math.min(1.5, Math.max(0.7, height / 780)) * force;
  const across = Math.min(1.8, Math.max(0.8, width / 360)) * force;
  const pieces = [];
  for (let i = 0; i < count; i += 1) {
    const angle = between(50, 84) * Math.PI / 180;
    const speed = between(900, 2400);
    const kind = kindFrom(mix);
    const colour = oneOf(palette.all);
    pieces.push({
      kind,
      x: side < 0 ? -8 : width + 8,
      y: height * between(0.74, 0.8),
      vx: -side * Math.cos(angle) * speed * across,
      vy: -Math.sin(angle) * speed * up,
      drag: DRAG * between(0.85, 1.25),
      size: between(SIZES[kind][0], SIZES[kind][1]),
      length: kind === 'ribbon' ? 22 : between(8, 16),
      turn: Math.random() * Math.PI * 2,
      spin: between(-7, 7) * (kind === 'gift' ? 0.6 : 1),
      flip: Math.random() * Math.PI * 2,
      flipSpeed: between(6, 14),
      sway: Math.random() * Math.PI * 2,
      swaySpeed: between(4, 7),
      colour,
      // For a piece of two colours (a gift's ribbon, the middle of a flower).
      second: colour === WARM ? oneOf(palette.own) : WARM,
      age: 0,
      life: between(2, 3)
    });
  }
  return pieces;
}

function drawPiece(context, piece, paths) {
  const { kind, size } = piece;
  context.fillStyle = piece.colour;
  context.translate(piece.x, piece.y);
  context.rotate(piece.turn);

  if (kind === 'dot') {
    context.beginPath();
    context.arc(0, 0, size / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  if (kind === 'paper' || kind === 'ribbon') {
    // A flat piece of paper turning over as it falls; a ribbon is a long thin one.
    context.scale(1, Math.cos(piece.flip) * 0.9 + 0.1);
    context.fillRect(-size / 2, -piece.length / 2, size, piece.length);
    return;
  }

  // A drawn piece turns over too, but never edge-on, so it can be made out.
  const over = kind === 'gift' ? 1 : 0.45 + 0.55 * Math.abs(Math.cos(piece.flip));
  context.scale(size, size * over);
  context.fill(paths[kind]);
  if (kind === 'star' || kind === 'gift') {
    // Rounded corners.
    context.lineJoin = 'round';
    context.lineWidth = 0.09;
    context.strokeStyle = piece.colour;
    context.stroke(paths[kind]);
  }
  if (kind === 'gift' || kind === 'flower') {
    context.fillStyle = piece.second;
    context.fill(kind === 'gift' ? paths.giftRibbon : paths.flowerHeart);
  }
}

export default function Celebration() {
  const ref = useRef(null);
  // The streak badge on the screen, if any: { count, turn, leaving }.
  const [streak, setStreak] = useState(null);

  // The streak badge: shown with the celebration, then taken away.
  useEffect(() => {
    let turn = 0;
    let timers = [];
    const clear = () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers = [];
    };
    const onCelebrate = (event) => {
      const count = Math.floor(Number(event.detail && event.detail.streak)) || 0;
      if (count < SHORTEST_STREAK) return;
      clear();
      turn += 1;
      const mine = turn;
      setStreak({ count, turn: mine, leaving: false });
      timers.push(window.setTimeout(() => {
        setStreak((current) => (current && current.turn === mine ? { ...current, leaving: true } : current));
      }, STREAK_STAYS));
      timers.push(window.setTimeout(() => {
        setStreak((current) => (current && current.turn === mine ? null : current));
      }, STREAK_STAYS + STREAK_LEAVES));
    };
    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    return () => {
      window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
      clear();
    };
  }, []);

  // The burst.
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    if (!context) return undefined;

    const paths = shapes();
    let pieces = [];
    let frame = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    let bursts = 0;

    const stop = () => {
      window.cancelAnimationFrame(frame);
      frame = 0;
      pieces = [];
      context.clearRect(0, 0, width, height);
      canvas.hidden = true;
    };

    const draw = (now) => {
      const step = Math.min(0.034, Math.max(0, (now - last) / 1000));
      last = now;
      context.clearRect(0, 0, width, height);

      pieces = pieces.filter((piece) => piece.age < piece.life && piece.y < height + 40);
      pieces.forEach((piece) => {
        piece.age += step;
        const slowed = Math.exp(-piece.drag * step);
        piece.vx *= slowed;
        piece.vy = piece.vy * slowed + GRAVITY * step;
        piece.x += piece.vx * step + Math.sin(piece.sway + piece.age * piece.swaySpeed) * 70 * step;
        piece.y += piece.vy * step;
        piece.turn += piece.spin * step;
        piece.flip += piece.flipSpeed * step;

        context.save();
        context.globalAlpha = Math.min(1, Math.max(0, (piece.life - piece.age) / (piece.life * 0.3)));
        drawPiece(context, piece, paths);
        context.restore();
      });

      if (pieces.length) frame = window.requestAnimationFrame(draw);
      else stop();
    };

    const onCelebrate = (event) => {
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const detail = event.detail || {};
      // A browser that cannot draw the shapes gets the confetti, which needs none.
      const name = paths && LOOKS[detail.look] ? detail.look : 'confetti';
      const look = LOOKS[name];

      // Fit the canvas to the screen as it is now, sharp on a dense display.
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);

      // A small one throws about a third as much, and not as far.
      const small = detail.size === 'small';
      const count = small ? Math.round(look.side * 0.37) : look.side;
      const force = small ? 0.8 : 1;
      const palette = colours();
      pieces = pieces
        .concat(
          throwFrom(-1, width, height, count, look.mix, palette, force),
          throwFrom(1, width, height, count, look.mix, palette, force)
        )
        .slice(-MOST);

      bursts += 1;
      canvas.dataset.bursts = String(bursts);
      canvas.dataset.look = name;
      canvas.hidden = false;
      if (!frame) {
        last = window.performance.now();
        frame = window.requestAnimationFrame(draw);
      }
    };

    window.addEventListener(CELEBRATE_EVENT, onCelebrate);
    return () => {
      window.removeEventListener(CELEBRATE_EVENT, onCelebrate);
      stop();
    };
  }, []);

  return (
    <>
      <canvas ref={ref} className="celebration" aria-hidden="true" hidden />
      {streak && (
        <div key={streak.turn} className={`celebration-streak${streak.leaving ? ' is-leaving' : ''}`} role="status">
          <span className="celebration-streak-flame" aria-hidden="true">
            <span className="material-symbols-rounded">local_fire_department</span>
          </span>
          <span className="celebration-streak-text">
            {tx('{streak} day streak', {
              streak: <strong className="celebration-streak-count">{streak.count}</strong>
            })}
          </span>
        </div>
      )}
    </>
  );
}
