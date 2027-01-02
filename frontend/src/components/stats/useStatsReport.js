import { useCallback, useEffect, useRef, useState } from 'react';
import { stats as api } from '../../services/api';
import { useSession } from '../../hooks/useSession.jsx';
import { useErrorToast } from '../ToastProvider';
import { localDateKey } from '../../utils/date';
import { t } from '../../i18n';

// One module's report, or all three when `only` is empty (the Stats list).
//
// `view` is what the page is showing: a range, a month, a year. Changing it
// asks again, and what is on screen stays there until the answer arrives, so
// turning a month over does not blank the page. An answer that arrives after
// a newer question was asked is dropped.
//
// A report that never arrived is said in the page (`error`). One that fails
// after the page is up is a popup: the report on screen stays as it was.
export function useStatsReport(only, view) {
  const { isLoggedIn } = useSession();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fail = useErrorToast();
  const turn = useRef(0);
  const shown = useRef(false);
  const key = JSON.stringify(view || {});

  // isLoggedIn is not known until the shell's boot call resolves, and until
  // then it is not known who answers: the server, for an account in a
  // browser, or this device, for a guest and for the app (services/device).
  useEffect(() => {
    if (isLoggedIn === null) return undefined;
    turn.current += 1;
    const mine = turn.current;
    setBusy(true);
    api.get({
      ...JSON.parse(key),
      only: only || undefined,
      // The day where the reader is standing. The server runs in UTC; using
      // its date made a log written after local midnight look empty.
      today: localDateKey(),
    }).then((payload) => {
      if (turn.current !== mine) return;
      shown.current = true;
      setData(payload);
      setError('');
    }).catch(() => {
      if (turn.current !== mine) return;
      const message = t('Could not build the stats report.');
      if (shown.current) fail(message);
      else setError(message);
    }).finally(() => {
      if (turn.current === mine) setBusy(false);
    });
    return undefined;
  }, [isLoggedIn, only, key, fail]);

  return { ready: isLoggedIn !== null, data, error, busy };
}

// What a page is asking for, and the way to change it. Every change counts as
// a new question, even one that asks for the same thing again: after a month
// that could not be fetched, the page still shows the old one, and pressing
// the arrow again has to try again rather than do nothing.
export function useAsked(initial) {
  const [asked, setAsked] = useState({ ...initial, turn: 0 });
  const ask = useCallback((change) => {
    setAsked((current) => ({ ...current, ...change, turn: current.turn + 1 }));
  }, []);
  return [asked, ask];
}
