import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import * as answers from '../services/offline/answers';
import { t, locale, direction } from '../i18n';

// Says so when what is on the screen is not the server's answer but the one
// this device kept from last time (services/offline/answers.js), and when: a
// reader must be able to tell a saved screen from a live one. Once the server
// answers again it offers to refresh.
export default function OfflineNotice() {
  const { pathname } = useLocation();
  const [status, setStatus] = useState(answers.current());
  const [reachable, setReachable] = useState(false);

  useEffect(() => answers.subscribe(setStatus), []);

  // A new screen starts clean: only what it shows itself counts.
  useEffect(() => {
    answers.pageChanged();
    setReachable(false);
  }, [pathname]);

  // The phone saying it has a network again is reason enough to offer a
  // refresh, before any request has happened to succeed.
  useEffect(() => {
    const up = () => setReachable(true);
    const down = () => setReachable(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  if (!status.copy) return null;

  if (status.back || reachable) {
    return (
      <div className="offline-notice offline-notice-back" role="status">
        <span className="material-symbols-rounded" aria-hidden="true">check_circle</span>
        <span className="offline-notice-text">{t('The connection is back.')}</span>
        <button type="button" className="offline-notice-action" onClick={() => window.location.reload()}>
          {t('Refresh')}
        </button>
      </div>
    );
  }

  const kept = new Date(status.at);
  const sameDay = kept.toDateString() === new Date().toDateString();
  // In a right-to-left sentence "9:00 AM" would be split and reordered around
  // the words beside it; isolating it keeps the time reading as one piece.
  const whole = (text) => (direction() === 'rtl' ? `\u2068${text}\u2069` : text);
  const time = whole(kept.toLocaleTimeString(locale([]), { hour: 'numeric', minute: '2-digit' }));
  const date = whole(kept.toLocaleDateString(locale([]), { day: 'numeric', month: 'short' }));

  return (
    <div className="offline-notice" role="status">
      <span className="material-symbols-rounded" aria-hidden="true">history</span>
      <span className="offline-notice-text">
        {sameDay
          ? t('No connection. Showing what this device saved today at {time}.', { time })
          : t('No connection. Showing what this device saved on {date} at {time}.', { date, time })}
      </span>
    </div>
  );
}
