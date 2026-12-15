// Once a day, while there is a connection, read what a reader will want later
// without one, whether or not they opened those screens today: the Qur'an
// page (ayah of the day, last read), the Islamic calendar, the settings, and
// the prayer times for today and the week ahead.
//
// Nothing is shown; the answers are simply kept (services/offline/answers.js).
// A screen already opened today is not asked for again, and a day already
// kept is never asked for twice, so after the first run this is one or two
// small requests a day.
import * as answers from './answers';
import { localDateKey, shiftDateKey } from '../../utils/date';

const FLAG = 'hasanath-kept-ahead';
const DAYS_AHEAD = 7;
const SCREENS = ['/quran/index', '/calendar', '/settings'];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function savingData() {
  const c = typeof navigator !== 'undefined' ? navigator.connection : null;
  return Boolean(c && c.saveData);
}

let running = false;
// Who asked last, so the same can be done again after a settings change.
let last = null;

// The place or the method has changed: the days kept under the old one are
// gone (answers.forget), so keep the week again shortly, without waiting for
// tomorrow. Only where it was already running (the installed apps).
export function keepAgain() {
  try { localStorage.removeItem(FLAG); } catch { /* nothing to clear */ }
  if (!last) return;
  const { get, who } = last;
  setTimeout(() => { keepForLater(get, who); }, 4000);
}

// `get` is the app's own reader (api.get). `who` tells one account's day from
// another's, so signing in on the same day starts it again.
export async function keepForLater(get, who) {
  last = { get, who };
  if (running || typeof navigator === 'undefined' || navigator.onLine === false || savingData()) return;
  const today = localDateKey();
  const stamp = `${today}|${who || 'guest'}`;
  try {
    if (localStorage.getItem(FLAG) === stamp) return;
  } catch { /* no storage: it simply runs again next start */ }

  running = true;
  try {
    const quiet = async (path) => {
      try { return await get(path); } catch { return null; }
    };

    for (const path of SCREENS) {
      if (await answers.keptToday(path)) continue;
      await quiet(path);
      await pause(300);
    }

    // Prayer times: today's first. With no place chosen there is nothing to
    // keep for the days after it.
    let today0 = null;
    if (!(await answers.keptToday('/salah-timings'))) today0 = await quiet('/salah-timings');
    else today0 = (await answers.find('/salah-timings'))?.payload || null;
    if (!today0 || today0.needsLocation || !today0.details) return;

    let complete = true;
    for (let i = 1; i <= DAYS_AHEAD; i += 1) {
      const path = `/salah-timings?date=${shiftDateKey(today, i)}`;
      if (await answers.has(path)) continue;
      const answer = await quiet(path);
      if (!answer) { complete = false; break; }
      await pause(400);
    }
    if (complete) {
      try { localStorage.setItem(FLAG, stamp); } catch { /* as above */ }
    }
  } finally {
    running = false;
  }
}
