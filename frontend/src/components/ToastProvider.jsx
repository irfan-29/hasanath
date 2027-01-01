import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

// The app's popups: a short message over the screen, under the header, that
// goes away by itself. Two uses:
//
//   const toast = useToast();
//   toast('Challenge deleted', { kind: 'delete' });   // after a write succeeded
//
//   const fail = useErrorToast();
//   fail('Could not save that change.');               // something just failed
//
// An error is said here and not in a strip at the top of the page: whoever
// tapped a button half-way down a long page never saw that strip, and tapped
// again. A popup is in view wherever the page is scrolled to.
//
// Kinds: 'ok' (the default, a tick), 'delete' (a removal, so it never reads
// as a celebration) and 'error'. An error stays twice as long, since it has to
// be read; any popup goes at once when it is tapped.
//
// The same message asked for again while it is still showing does not stack a
// second copy: the one on screen gives a small nudge and its time starts over.
const ToastContext = createContext(() => {});

const LIFE = { ok: 2600, delete: 2600, error: 5200 };
// The sign in the popup's disc. An error's is a plain "!" set in type: the
// icon font's own is a ringed one, a circle inside the disc.
const ICON = { ok: 'check', delete: 'delete', error: '' };
// No more than this many at once; the oldest makes room.
const MOST = 3;
// The time the leaving animation takes (styles.css, .app-toast.is-leaving).
const LEAVE_MS = 170;

let nextId = 0;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  // The list as it is right now, for the timers (they run outside a render).
  const list = useRef([]);
  const timers = useRef(new Map());

  const show = useCallback((next) => { list.current = next; setToasts(next); }, []);

  const drop = useCallback((id) => {
    const handle = timers.current.get(id);
    if (handle) { clearTimeout(handle); timers.current.delete(id); }
    show(list.current.filter((entry) => entry.id !== id));
  }, [show]);

  // Fade out, then go.
  const leave = useCallback((id) => {
    if (!list.current.some((entry) => entry.id === id && !entry.leaving)) return;
    show(list.current.map((entry) => (entry.id === id ? { ...entry, leaving: true } : entry)));
    const handle = timers.current.get(id);
    if (handle) clearTimeout(handle);
    timers.current.set(id, setTimeout(() => drop(id), LEAVE_MS));
  }, [drop, show]);

  const arm = useCallback((id, life) => {
    const handle = timers.current.get(id);
    if (handle) clearTimeout(handle);
    timers.current.set(id, setTimeout(() => leave(id), life));
  }, [leave]);

  const toast = useCallback((message, { kind = 'ok', duration } = {}) => {
    if (message === null || message === undefined || message === '' || message === false) return;
    const look = kind in ICON ? kind : 'ok';
    const life = Number(duration) > 0 ? Number(duration) : LIFE[look];

    // Already on screen: nudge it and start its time again.
    const same = typeof message === 'string'
      ? list.current.find((entry) => !entry.leaving && entry.kind === look && entry.message === message)
      : null;
    if (same) {
      show(list.current.map((entry) => (entry === same ? { ...entry, nudge: entry.nudge + 1 } : entry)));
      arm(same.id, life);
      return;
    }

    const id = nextId += 1;
    let next = [...list.current, { id, message, kind: look, nudge: 0, leaving: false }];
    const showing = next.filter((entry) => !entry.leaving);
    if (showing.length > MOST) {
      const oldest = showing[0];
      const handle = timers.current.get(oldest.id);
      if (handle) { clearTimeout(handle); timers.current.delete(oldest.id); }
      next = next.filter((entry) => entry !== oldest);
    }
    show(next);
    arm(id, life);
  }, [arm, show]);

  // Nothing is left ticking when the app goes.
  useEffect(() => {
    const all = timers.current;
    return () => { all.forEach((handle) => clearTimeout(handle)); all.clear(); };
  }, []);

  const value = useMemo(() => toast, [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="app-toast-stack">
        {toasts.map((entry) => (
          // An error is announced at once (alert); the rest wait their turn.
          // Tapping one sends it away. The key changes with a nudge, so the
          // small animation plays again.
          <div
            key={`${entry.id}:${entry.nudge}`}
            className={`app-toast app-toast-${entry.kind}${entry.leaving ? ' is-leaving' : ''}${entry.nudge ? ' is-nudged' : ''}`}
            role={entry.kind === 'error' ? 'alert' : 'status'}
            onClick={() => leave(entry.id)}
          >
            <span className="app-toast-icon" aria-hidden="true">
              {ICON[entry.kind]
                ? <span className="material-symbols-rounded">{ICON[entry.kind]}</span>
                : <span className="app-toast-bang">!</span>}
            </span>
            <span className="app-toast-text">{entry.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// `toast(message)` is the tick; `toast(message, { kind: 'delete' })` a
// removal; `toast(message, { kind: 'error' })` something that went wrong.
export function useToast() {
  const toast = useContext(ToastContext);
  return toast;
}

// For what has just failed: `const fail = useErrorToast(); fail(message)`.
// It takes what a page used to put in its error strip, so an empty message
// (the old "clear the strip") is simply nothing to say.
export function useErrorToast() {
  const toast = useContext(ToastContext);
  const fail = useCallback((message) => {
    if (message) toast(message, { kind: 'error' });
  }, [toast]);
  return fail;
}
