// A small celebration for something a person has just finished: a burst from
// both sides of the screen (components/Celebration.jsx draws it).
//
//   celebrate('salah:2027-01-01')                   a full burst
//   celebrate('checkin:<id>', { size: 'small' })    a lighter one
//   celebrate('salah:2027-01-01', { streak: 5 })    with "5 day streak" and a flame
//
// The key names the thing that was finished. Each key sets it off once a day
// on this device, so taking a status away and putting it back, or opening the
// page again, does not set it off a second time.
//
// It is a surprise each time: the burst takes a different look from the one
// before (confetti, stars and crescents, flowers, sparkles, little gifts).
import { localDateKey } from '../utils/date';

export const CELEBRATE_EVENT = 'hasanath:celebrate';
export const CELEBRATION_LOOKS = ['confetti', 'stars', 'flowers', 'sparkles', 'gifts'];

const KEY = 'hasanath-celebrated';
const MOST_KEYS = 200;
const memory = { day: '', keys: [], hand: [], last: '' };   // for a browser that keeps nothing

function read() {
  const today = localDateKey();
  let stored = memory;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && Array.isArray(raw.keys)) stored = raw;
  } catch {
    // Unreadable: what this visit remembers is enough.
  }
  return {
    day: today,
    // What was celebrated is kept for the day; the looks carry on from day to day.
    keys: stored.day === today ? stored.keys.slice(-MOST_KEYS) : [],
    hand: Array.isArray(stored.hand) ? stored.hand.filter((look) => CELEBRATION_LOOKS.includes(look)) : [],
    last: CELEBRATION_LOOKS.includes(stored.last) ? stored.last : ''
  };
}

function remember(state) {
  Object.assign(memory, state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable: it is remembered for this visit only.
  }
}

// The looks are dealt like a hand of cards: every one is shown before any comes
// round again, and a new hand never opens with the look the last one closed on.
// The very first celebration on a device is the confetti.
function nextLook(state) {
  if (!state.hand.length) {
    const hand = CELEBRATION_LOOKS.slice();
    for (let i = hand.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [hand[i], hand[j]] = [hand[j], hand[i]];
    }
    if (!state.last) hand.unshift(...hand.splice(hand.indexOf('confetti'), 1));
    else if (hand[0] === state.last) hand.push(hand.shift());
    state.hand = hand;
  }
  state.last = state.hand.shift();
  return state.last;
}

// True when the celebration was set off, false when this key has had its
// celebration today already.
export function celebrate(key, { size = 'big', streak = 0 } = {}) {
  if (typeof window === 'undefined') return false;
  const state = read();
  if (key) {
    if (state.keys.includes(key)) return false;
    state.keys.push(key);
  }
  const look = nextLook(state);
  remember(state);
  window.dispatchEvent(new CustomEvent(CELEBRATE_EVENT, {
    detail: { size: size === 'small' ? 'small' : 'big', look, streak: Math.max(0, Math.floor(Number(streak)) || 0) }
  }));
  return true;
}
