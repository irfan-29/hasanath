// The questions the Android app asks about the phone itself.
//
// Up to 1.2.3 the app drew these in Android's own dialog, which cannot be
// made to look or read like the app, and which came up over the first page
// of the first-time setup. From 1.2.4 the app calls window.__hsAsk(kind)
// instead and the page asks, in the app's dialog and the reader's language
// (components/PhonePrompts.jsx), when nothing else is asking; the answer
// goes back with HasanathAndroid.promptAnswer(kind, yes).
//
//   notifications   may the app send notifications (Android 13 and later)
//   exactAlarms     may it set alarms, so prayer reminders come on the minute
//   links           should Hasanath links open in the app
//
// An app that cannot be answered (no promptAnswer) is told the page will not
// ask, and shows its own dialog as it always has. The app counts a question
// as asked only once it is answered, so one that was still waiting when the
// app was closed is asked again the next time.
//
// What is waiting is kept for the session, because choosing a language in
// the first-time setup reloads the page.

const KINDS = ['notifications', 'exactAlarms', 'links'];
const KEPT = 'hasanath-phone-asks';

const listeners = new Set();
// Questions the first-time setup has put to the reader on a page of its own.
const inSetup = new Set();

function bridge() {
  const b = typeof window !== 'undefined' ? window.HasanathAndroid : null;
  return b && typeof b.promptAnswer === 'function' ? b : null;
}

function read() {
  try {
    const list = JSON.parse(sessionStorage.getItem(KEPT) || '[]');
    return Array.isArray(list) ? list.filter((kind) => KINDS.includes(kind)) : [];
  } catch {
    return [];
  }
}

let waiting = read();

function changed() {
  try { sessionStorage.setItem(KEPT, JSON.stringify(waiting)); } catch { /* kept in memory only */ }
  listeners.forEach((listener) => listener());
}

// The questions waiting to be asked, in the order the app raised them.
export function pending() {
  return bridge() ? waiting : [];
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Called by the app. True: the page will ask, and answer.
function ask(kind) {
  if (!bridge() || !KINDS.includes(kind)) return false;
  if (!waiting.includes(kind)) {
    waiting = [...waiting, kind];
    changed();
  }
  return true;
}

// The answer: the reader's, or the page's own when there was nothing left to
// ask. Either way the app is told, and does what "yes" means.
export function answer(kind, yes) {
  waiting = waiting.filter((entry) => entry !== kind);
  changed();
  const b = bridge();
  try { if (b) b.promptAnswer(kind, Boolean(yes)); } catch { /* asked again next time */ }
}

// The first-time setup asks about notifications on a page of its own.
export function askedInSetup(kind) {
  inSetup.add(kind);
}

export function wasAskedInSetup(kind) {
  return inSetup.has(kind);
}

if (typeof window !== 'undefined') window.__hsAsk = ask;
