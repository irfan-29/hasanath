import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';

// The sky over the Salah timings.
//
// It is not a card and has no edges: the sky is a dome of colour that is
// strongest around the arc and thins away to nothing in every direction, on
// a phone right out to the sides of the screen. The caption under it is
// ordinary page text.
//
// One arc from horizon to horizon. By day the sun rides it from sunrise (left)
// to Maghrib (right); by night the moon rides it from Maghrib to the next
// sunrise. Each prayer sits on the arc at its own time, so where the sun or
// moon is against those marks is the answer to "which prayer is it, and how
// long until the next". The sky's colour follows the same clock: deep blue
// before Fajr, rose at dawn, blue through the day, gold towards Asr's end,
// orange at Maghrib, then night with stars.
//
// It can be touched: drag along the arc to move the sun or moon and see the
// sky at another hour. Letting go sends it back to now.
//
// Everything is worked out from the times already on the page. Tomorrow's
// sunrise and yesterday's Maghrib are taken as today's (they differ by a
// minute or two), which is plenty for a picture.

const DAY = 1440;

// "5:12 AM", "17:05" and "05:08 (IST)" all become minutes after midnight.
export function clockMinutes(text) {
  const match = /^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/.exec(String(text || ''));
  if (!match) return null;
  let hours = Number(match[1]) % 24;
  const suffix = (match[3] || '').toLowerCase();
  if (suffix === 'pm' && hours < 12) hours += 12;
  if (suffix === 'am' && hours === 12) hours = 0;
  return hours * 60 + Number(match[2]);
}

// The clock and the calendar day at the saved place, not on this device.
function placeNow(timezone) {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || undefined,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
    const get = (type) => parts.find((p) => p.type === type)?.value || '';
    return {
      dateKey: `${get('year')}-${get('month')}-${get('day')}`,
      minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
    };
  } catch {
    const pad = (n) => String(n).padStart(2, '0');
    return {
      dateKey: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      minutes: now.getHours() * 60 + now.getMinutes(),
    };
  }
}

function showClock(minutes, twelveHour) {
  const m = ((Math.round(minutes) % DAY) + DAY) % DAY;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  if (!twelveHour) return `${String(h).padStart(2, '0')}:${mm}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h >= 12 ? 'PM' : 'AM'}`;
}

function showSpan(minutes) {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  if (!h) return t('{m} min', { m });
  return m % 60 ? t('{h}h {m}m', { h, m: m % 60 }) : t('{h}h', { h });
}

// ---- Sky colour --------------------------------------------------------------

const hex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
const mix = (a, b, t) => {
  const x = hex(a);
  const y = hex(b);
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(' ')})`;
};

const NIGHT = ['#0a0f26', '#1a2452'];

// Colours pinned to the day's own events, top of the sky then horizon.
function skyStops(t) {
  return [
    [t.fajr - 45, NIGHT],
    [t.fajr, ['#131a40', '#3a3e78']],
    [t.sunrise - 8, ['#3f4b8c', '#f0a17e']],
    [t.sunrise + 45, ['#4a9be0', '#bfe0f6']],
    [t.dhuhr, ['#2f8ad8', '#a9d4f3']],
    [t.asr, ['#417fce', '#cfdff0']],
    [t.maghrib - 50, ['#5479c0', '#f5c684']],
    [t.maghrib, ['#47387a', '#f08a5c']],
    [t.maghrib + 35, ['#211d4d', '#7a4a79']],
    [Math.max(t.isha + 20, t.maghrib + 70), NIGHT],
  ];
}

function skyAt(minute, t) {
  const stops = skyStops(t);
  if (minute <= stops[0][0] || minute >= stops[stops.length - 1][0]) return NIGHT;
  for (let i = 1; i < stops.length; i += 1) {
    if (minute <= stops[i][0]) {
      const [m0, c0] = stops[i - 1];
      const [m1, c1] = stops[i];
      const f = m1 === m0 ? 1 : (minute - m0) / (m1 - m0);
      return [mix(c0[0], c1[0], f), mix(c0[1], c1[1], f)];
    }
  }
  return NIGHT;
}

// 0 in full daylight, 1 in full night: fades the stars in and the clouds out.
function darkness(minute, t) {
  if (minute < t.fajr - 45 || minute > t.isha + 20) return 1;
  if (minute < t.sunrise) return 1 - (minute - (t.fajr - 45)) / (t.sunrise - (t.fajr - 45));
  if (minute <= t.maghrib) return 0;
  return Math.min(1, (minute - t.maghrib) / Math.max(1, t.isha + 20 - t.maghrib));
}

// ---- The moon as it actually looks tonight -----------------------------------

// The lunar month is the Hijri month, so the day of the month is the phase:
// a thin crescent on the 1st, full on the 14th or 15th, thin again at the end.
function moonPath(hijriDay, r) {
  // Kept a little away from the new moon, so there is always a crescent to see.
  const day = Math.min(27.5, Math.max(2.6, Number(hijriDay) || 14));
  const angle = (2 * Math.PI * (day - 0.3)) / 29.53;
  const lit = (1 - Math.cos(angle)) / 2;
  const waxing = day <= 15;
  const rx = Math.max(0.01, Math.abs(Math.cos(angle)) * r);
  const sweep = lit < 0.5 ? 0 : 1;
  return {
    d: `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${sweep} 0 ${-r}Z`,
    flip: !waxing,
  };
}

// Fixed, scattered star positions (fractions of the sky's width and height).
const STARS = Array.from({ length: 34 }, (_, i) => {
  const a = Math.sin(i * 127.1 + 3.7) * 43758.5453;
  const b = Math.sin(i * 269.5 + 1.3) * 24634.6345;
  const c = Math.sin(i * 71.9 + 9.1) * 1532.2371;
  return { x: a - Math.floor(a), y: (b - Math.floor(b)) * 0.92, s: 0.5 + (c - Math.floor(c)) * 0.9, i };
});

const LABELS = {
  Fajr: 'Fajr', Sunrise: 'Sunrise', Dhuhr: 'Dhuhr', Jummah: 'Jummah', Asr: 'Asr', Maghrib: 'Maghrib', Isha: 'Isha',
};

export default function SkyArc({ prayerTimes, dateKey, timezone, hijriDay }) {
  const boxRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [bleed, setBleed] = useState(0);
  const [clock, setClock] = useState(() => placeNow(timezone));
  // Where the body is drawn (0 = left horizon, 1 = right). It eases towards
  // where it should be, which is also what plays the opening sweep.
  const [shown, setShown] = useState(0);
  const [drag, setDrag] = useState(null);
  const pressRef = useRef(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const measure = () => {
      setWidth(el.clientWidth);
      // The sky may run into the page's own side padding, so on a phone it
      // reaches the edges of the screen instead of stopping short of them.
      const page = el.closest('.main-content');
      if (!page) { setBleed(0); return; }
      const box = el.getBoundingClientRect();
      const outer = page.getBoundingClientRect();
      const room = Math.min(box.left - outer.left, outer.right - box.right);
      setBleed(Math.max(0, Math.min(40, Math.floor(room))));
    };
    measure();
    window.addEventListener('resize', measure);
    let observer = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', measure);
      if (observer) observer.disconnect();
    };
  }, []);

  useEffect(() => {
    setClock(placeNow(timezone));
    const timer = window.setInterval(() => setClock(placeNow(timezone)), 20000);
    return () => window.clearInterval(timer);
  }, [timezone]);

  // The day's events in minutes, and how the cards wrote their times.
  const model = useMemo(() => {
    const minutesOf = {};
    const text = {};
    let twelveHour = false;
    for (const row of prayerTimes || []) {
      const key = row.timeType === 'Jummah' ? 'dhuhr' : String(row.timeType || '').toLowerCase();
      const minutes = clockMinutes(row.time);
      if (minutes === null) continue;
      minutesOf[key] = minutes;
      text[key] = { name: t(LABELS[row.timeType] || row.timeType), time: String(row.time).replace(/\s*\(.*\)$/, '') };
      if (/[ap]m/i.test(row.time)) twelveHour = true;
    }
    const complete = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'].every((k) => Number.isFinite(minutesOf[k]))
      && minutesOf.fajr < minutesOf.sunrise && minutesOf.sunrise < minutesOf.dhuhr && minutesOf.dhuhr < minutesOf.asr && minutesOf.asr < minutesOf.maghrib && minutesOf.maghrib < minutesOf.isha;
    return complete ? { t: minutesOf, text, twelveHour } : null;
  }, [prayerTimes]);

  const isToday = Boolean(model) && clock.dateKey === dateKey;
  const now = clock.minutes;
  // Named `times`, not `t`: `t` is the translator from ../i18n, and a local of
  // the same name would be called in its place.
  const times = model ? model.t : null;
  // Night shows only for today, after Maghrib or before sunrise. Another day
  // has no "now", so it shows its daylight arc with the sun at noon.
  const night = isToday && (now >= times.maghrib || now < times.sunrise);
  const nightLength = times ? times.sunrise + DAY - times.maghrib : 1;
  const dayLength = times ? times.maghrib - times.sunrise : 1;

  // Position on the arc for a time of day, and the time for a position.
  const toP = (minute) => {
    if (!night) return (minute - times.sunrise) / dayLength;
    const since = minute >= times.maghrib ? minute - times.maghrib : minute + DAY - times.maghrib;
    return since / nightLength;
  };
  const toMinute = (p) => (night ? (times.maghrib + p * nightLength) % DAY : times.sunrise + p * dayLength);

  let target = 0.5;
  if (times) target = isToday ? Math.min(1, Math.max(0, toP(now))) : toP(times.dhuhr);

  // Ease the body towards its place (a sweep from the horizon on arrival, a
  // glide home after a drag, an imperceptible step each minute).
  const shownRef = useRef(0);
  useEffect(() => {
    if (!times || drag !== null) return undefined;
    const still = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = shownRef.current;
    if (still || Math.abs(target - from) < 0.002) {
      shownRef.current = target;
      setShown(target);
      return undefined;
    }
    const duration = 500 + 1100 * Math.min(1, Math.abs(target - from));
    const start = performance.now();
    let frame = 0;
    const step = (time) => {
      const f = Math.min(1, (time - start) / duration);
      const eased = 1 - (1 - f) ** 3;
      shownRef.current = from + (target - from) * eased;
      setShown(shownRef.current);
      if (f < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [target, drag, night, Boolean(times)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!model) return null;

  // ---- Geometry (in CSS pixels; the drawing is as wide as the card) ----------
  // The drawing is the card's width plus the padding it spills into.
  const inner = Math.max(280, width || 328);
  const W = inner + 2 * bleed;
  const horizon = 172;
  const cx = W / 2;
  const rx = Math.min(inner / 2 - 30, 330);
  const ry = 104;
  // The sky is a dome of colour with no edge anywhere. It is full strength
  // around the arc and thins out to nothing well beyond it: sideways to the
  // edge of the drawing and upwards past the top of the arc. Underneath it
  // ends level, in a short straight fade just below the horizon.
  const domeX = Math.min(W / 2, rx / 0.72);
  const domeUp = ry / 0.64;
  const domeDown = 28;
  const skyTopY = horizon - domeUp;
  const H = horizon + 56;
  const at = (p) => ({ x: cx - rx * Math.cos(Math.PI * p), y: horizon - ry * Math.sin(Math.PI * p) });

  const p = drag !== null ? drag : shown;
  const body = at(p);
  // While dragging, the sky and the caption follow the finger's hour.
  const viewMinute = drag !== null ? toMinute(drag) : (isToday ? now : times.dhuhr);
  const [skyTop, skyLow] = skyAt(viewMinute, times);
  const dark = darkness(viewMinute, times);

  // The prayers on this arc. Its two ends are the horizon events.
  const marks = (night
    ? [['maghrib', 0], ['isha', toP(times.isha)], ['fajr', toP(times.fajr)], ['sunrise', 1]]
    : [['sunrise', 0], ['dhuhr', toP(times.dhuhr)], ['asr', toP(times.asr)], ['maghrib', 1]]
  ).map(([key, mp]) => ({ key, p: mp, ...at(mp), ...model.text[key] }));

  // Which prayer's time it is at the viewed minute, and what comes next.
  const order = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
  const upcoming = order.find((key) => times[key] > viewMinute);
  const nextKey = upcoming || 'fajr';
  const untilNext = upcoming ? times[upcoming] - viewMinute : times.fajr + DAY - viewMinute;
  let current = '';
  if (viewMinute >= times.isha || viewMinute < times.fajr) current = 'Isha';
  else if (viewMinute >= times.maghrib) current = 'Maghrib';
  else if (viewMinute >= times.asr) current = 'Asr';
  else if (viewMinute >= times.dhuhr) current = model.text.dhuhr.name;
  else if (viewMinute < times.sunrise) current = 'Fajr';

  let kicker;
  let headline;
  if (drag !== null) {
    kicker = current ? t('{current} time', { current: t(current) }) : t('After sunrise');
    headline = showClock(viewMinute, model.twelveHour);
  } else if (isToday) {
    kicker = current ? t('Now · {current}', { current: t(current) }) : t('Now · after sunrise');
    headline = t('{name} in {span}', { name: model.text[nextKey].name, span: showSpan(untilNext) });
  } else {
    kicker = t('Daylight');
    headline = showSpan(dayLength);
  }

  // ---- Dragging --------------------------------------------------------------
  const pFromEvent = (event) => {
    const rect = boxRef.current.getBoundingClientRect();
    const x = event.clientX - rect.left + bleed;
    const c = Math.max(-1, Math.min(1, (cx - x) / rx));
    return Math.acos(c) / Math.PI;
  };
  // A finger that goes down here may be about to scroll the page, so the body
  // only starts to follow once the movement is clearly sideways. A mouse has
  // no such doubt.
  const onDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.pointerType === 'mouse') {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setDrag(pFromEvent(event));
      return;
    }
    pressRef.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };
  const onMove = (event) => {
    if (drag !== null) {
      setDrag(pFromEvent(event));
      return;
    }
    const press = pressRef.current;
    if (!press || press.id !== event.pointerId) return;
    const dx = Math.abs(event.clientX - press.x);
    const dy = Math.abs(event.clientY - press.y);
    if (dx > 8 && dx > dy) {
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setDrag(pFromEvent(event));
    }
  };
  const onUp = () => {
    pressRef.current = null;
    if (drag === null) return;
    shownRef.current = drag;
    setShown(drag);
    setDrag(null);
  };

  const moon = moonPath(hijriDay, 13);
  const arcPath = `M${cx - rx} ${horizon}A${rx} ${ry} 0 0 1 ${cx + rx} ${horizon}`;
  // The part of the arc already travelled, drawn brighter.
  const donePath = `M${cx - rx} ${horizon}A${rx} ${ry} 0 0 1 ${body.x} ${body.y}`;

  return (
    <div
      className={`sky-card${night ? ' is-night' : ''}${drag !== null ? ' is-dragging' : ''}`}
      ref={boxRef}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      role="img"
      aria-label={`${kicker}. ${headline}.`}
    >
      <svg
        className="sky-art"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: `calc(100% + ${2 * bleed}px)`, marginLeft: -bleed, marginRight: -bleed }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="sky-fill" gradientUnits="userSpaceOnUse" x1="0" y1={skyTopY + domeUp * 0.25} x2="0" y2={horizon}>
            <stop offset="0" className="sky-stop" style={{ stopColor: skyTop }} />
            <stop offset="1" className="sky-stop" style={{ stopColor: skyLow }} />
          </linearGradient>
          <radialGradient id="sky-sun-glow" gradientUnits="objectBoundingBox">
            <stop offset="0" stopColor="#fff6d6" stopOpacity="0.95" />
            <stop offset="0.35" stopColor="#ffd98a" stopOpacity="0.45" />
            <stop offset="1" stopColor="#ffd98a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="sky-moon-glow" gradientUnits="objectBoundingBox">
            <stop offset="0" stopColor="#e8eeff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#e8eeff" stopOpacity="0" />
          </radialGradient>
          <clipPath id="sky-above"><rect x="0" y="0" width={W} height={horizon} /></clipPath>
          {/* The dome: solid in the middle, thinning to nothing at its rim.
              The same falloff is stretched to one ellipse above the horizon
              and a much flatter one below it. */}
          <radialGradient id="sky-dome-up" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1"
            gradientTransform={`translate(${cx} ${horizon}) scale(${domeX} ${domeUp})`}>
            <stop offset="0" stopColor="#fff" stopOpacity="1" />
            <stop offset="0.7" stopColor="#fff" stopOpacity="1" />
            <stop offset="0.8" stopColor="#fff" stopOpacity="0.8" />
            <stop offset="0.9" stopColor="#fff" stopOpacity="0.38" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          {/* Below the horizon the sky ends level: a short, straight fade
              downwards, softened at the two sides so its corners are round
              instead of square. */}
          <linearGradient id="sky-dome-down" gradientUnits="userSpaceOnUse" x1="0" y1={horizon} x2="0" y2={horizon + domeDown}>
            <stop offset="0" stopColor="#fff" stopOpacity="1" />
            <stop offset="0.35" stopColor="#fff" stopOpacity="0.8" />
            <stop offset="0.7" stopColor="#fff" stopOpacity="0.32" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="sky-dome-sides" gradientUnits="userSpaceOnUse" x1={cx - domeX} y1="0" x2={cx + domeX} y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="0.05" stopColor="#fff" stopOpacity="0.38" />
            <stop offset="0.1" stopColor="#fff" stopOpacity="0.8" />
            <stop offset="0.15" stopColor="#fff" stopOpacity="1" />
            <stop offset="0.85" stopColor="#fff" stopOpacity="1" />
            <stop offset="0.9" stopColor="#fff" stopOpacity="0.8" />
            <stop offset="0.95" stopColor="#fff" stopOpacity="0.38" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="sky-dome-side-mask" maskUnits="userSpaceOnUse" x="0" y={horizon} width={W} height={domeDown}>
            <rect x="0" y={horizon} width={W} height={domeDown} fill="url(#sky-dome-sides)" />
          </mask>
          <mask id="sky-dome" maskUnits="userSpaceOnUse" x="0" y={skyTopY} width={W} height={domeUp + domeDown}>
            {/* The halves meet exactly on the horizon; any overlap would show
                as a bright hairline. */}
            <rect x="0" y={skyTopY} width={W} height={domeUp} fill="url(#sky-dome-up)" shapeRendering="crispEdges" />
            <rect x="0" y={horizon} width={W} height={domeDown} fill="url(#sky-dome-down)" mask="url(#sky-dome-side-mask)" shapeRendering="crispEdges" />
          </mask>
        </defs>

        <g mask="url(#sky-dome)">
        <rect x="0" y={skyTopY} width={W} height={domeUp + domeDown} fill="url(#sky-fill)" />

        <g className="sky-stars" style={{ opacity: dark }}>
          {STARS.map((star) => (
            <circle
              key={star.i}
              className="sky-star"
              cx={star.x * W}
              cy={skyTopY + 14 + star.y * (domeUp - 34)}
              r={star.s}
              style={{ animationDelay: `${(star.i % 7) * 0.45}s` }}
            />
          ))}
        </g>

        <g className="sky-clouds" style={{ opacity: (1 - dark) * 0.9 }}>
          <g className="sky-cloud sky-cloud--a">
            <ellipse cx={W * 0.2} cy="70" rx="30" ry="9" />
            <ellipse cx={W * 0.2 + 20} cy="64" rx="20" ry="9" />
          </g>
          <g className="sky-cloud sky-cloud--b">
            <ellipse cx={W * 0.72} cy="106" rx="34" ry="8" />
            <ellipse cx={W * 0.72 - 18} cy="101" rx="18" ry="8" />
          </g>
        </g>
        </g>

        {/* A mosque on the skyline. */}
        <g className="sky-skyline" transform={`translate(${cx} ${horizon})`}>
          <rect x="-34" y="-12" width="68" height="12" />
          <path d="M-16 -12a16 16 0 0 1 32 0z" />
          <path d="M-1.2 -34h2.4l-1.2 -5z" />
          <rect x="-1" y="-30" width="2" height="4" />
          <rect x="-44" y="-34" width="6" height="34" />
          <path d="M-45.5 -34h9l-4.5 -9z" />
          <rect x="38" y="-34" width="6" height="34" />
          <path d="M36.5 -34h9l-4.5 -9z" />
        </g>

        <path className="sky-path" d={arcPath} />
        <path className="sky-path-done" d={donePath} />

        {marks.map((mark) => {
          // End marks are labelled under the horizon; the ones near an end sit
          // inside the arc, the ones near the top sit above it.
          const end = mark.p < 0.04 || mark.p > 0.96;
          const high = Math.abs(mark.p - 0.5) < 0.2;
          let lx = mark.x;
          let ly = mark.y - 15;
          let anchor = 'middle';
          if (end) {
            lx = mark.p < 0.5 ? Math.max(8, mark.x - 14) : Math.min(W - 8, mark.x + 14);
            ly = horizon + 40;
            anchor = mark.p < 0.5 ? 'start' : 'end';
          } else if (!high) {
            lx = mark.x + (mark.p < 0.5 ? 12 : -12);
            ly = mark.y + 6;
            anchor = mark.p < 0.5 ? 'start' : 'end';
          }
          const passed = p >= mark.p - 0.001;
          return (
            <g key={mark.key} className={`sky-mark${passed ? ' is-passed' : ''}${end ? ' sky-mark--ground' : ''}`}>
              <circle cx={mark.x} cy={mark.y} r="4.5" />
              <text x={lx} y={high ? ly - 11 : ly} textAnchor={anchor} className="sky-mark-name">{mark.name}</text>
              <text x={lx} y={high ? ly : ly + 11} textAnchor={anchor} className="sky-mark-time">{mark.time}</text>
            </g>
          );
        })}

        {/* The glow belongs to the sky, so it thins out with the dome instead
            of being cut off in a straight line at the horizon. */}
        <g mask="url(#sky-dome)">
          <circle
            cx={body.x}
            cy={body.y}
            r={night ? 34 : 46}
            fill={night ? 'url(#sky-moon-glow)' : 'url(#sky-sun-glow)'}
          />
        </g>
        {/* The sun or moon itself sets behind the horizon. */}
        <g clipPath="url(#sky-above)">
          {night ? (
            <g transform={`translate(${body.x} ${body.y})`} className="sky-moon">
              <circle r="13" className="sky-moon-dark" />
              <path d={moon.d} className="sky-moon-lit" transform={moon.flip ? 'scale(-1 1)' : undefined} />
            </g>
          ) : (
            <g transform={`translate(${body.x} ${body.y})`} className="sky-sun">
              <g className="sky-sun-rays">
                {Array.from({ length: 12 }, (_, i) => (
                  <line key={i} x1="0" y1="-19" x2="0" y2="-25" transform={`rotate(${i * 30})`} />
                ))}
              </g>
              <circle r="13" className="sky-sun-disc" />
            </g>
          )}
        </g>
      </svg>

      <div className="sky-caption">
        <span className="sky-kicker">{kicker}</span>
        <strong className="sky-headline">{headline}</strong>
        <span className="sky-hint">
          <svg className="sky-hint-icon" viewBox="0 0 24 12" aria-hidden="true">
            <path d="M6 2 2 6l4 4M18 2l4 4-4 4M3 6h18" />
          </svg>
          {t('Slide across the sky to see another hour')}
        </span>
      </div>
    </div>
  );
}
