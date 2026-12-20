import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../services/api';
import { matchTranslation } from '../services/readingLanguage';
import { inAndroidApp } from '../services/offline/auto';
import LocationPicker from './LocationPicker';
import LogoMark from './LogoMark';
import { LANGUAGES, chosenLanguage, setLanguage, dirIcon, t } from '../i18n';

// The first time an account opens the app: its language, its name, where it
// prays, and then a short look at what is here and where to change things.
//
// Most readers never open Settings, so they never learn that the app has a
// translation in their language, prayer times for their town or a tour of
// anything. This asks the three things the app cannot guess and then says, in
// six cards, what there is.
//
// The language comes first, on the very first page, because everything after
// it should be in a language the reader can read. Each language is listed in
// its own words; tapping one switches the app there and then (which reloads
// it), and the welcome comes back on the same page in that language.
//
// Shown once per account (the server keeps `welcomedAt`), whichever device it
// is on. A guest trying the app in a browser gets it once on that device too,
// without the name (there is no account to name) and with one more card
// saying that signing in keeps their progress. If that guest later signs up
// on the same device, their language and place come with them, so the
// account's welcome only asks for the name. "Skip" ends it for good; the tour
// alone can be seen again from Settings. The step reached is kept on the
// device so a reload carries on from it.

const KEPT = 'hasanath-welcome';
const GUEST_DONE = 'hasanath-guest-welcomed';
const STEPS = ['language', 'name', 'place', 'tour'];
const GUEST_STEPS = ['language', 'place', 'tour'];

// Whether this device's guest has been through the welcome.
export function guestWelcomed() {
  try { return Boolean(localStorage.getItem(GUEST_DONE)); } catch { return true; }
}

function stepsFor(guest) {
  if (guest) return GUEST_STEPS;
  return guestWelcomed() ? ['name'] : STEPS;
}

function keptStep(accountId, steps) {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) || 'null');
    return kept && kept.id === accountId && steps.includes(kept.step) ? kept.step : null;
  } catch {
    return null;
  }
}

function keepStep(accountId, step) {
  try {
    if (step) localStorage.setItem(KEPT, JSON.stringify({ id: accountId, step }));
    else localStorage.removeItem(KEPT);
  } catch { /* no storage: the welcome simply starts again after a reload */ }
}

// What the app has, said once. Each card names where the thing is.
function tourCards(guest) {
  const cards = [
    {
      icon: 'auto_stories',
      title: t('Read and listen to the Qur’an'),
      text: t('Read with a translation in your language, listen to a reciter you like, and mark your favourite ayahs. Continue Reading takes you back to where you stopped.'),
    },
    {
      icon: 'checklist_rtl',
      title: t('Keep track of your Salah'),
      text: t('Mark your five daily prayers on the Salah tab. The clock at the top shows today’s prayer times and the compass shows the Qibla.'),
    },
    {
      icon: 'emoji_events',
      title: t('Build good habits'),
      text: t('Set daily challenges and keep your streak, on your own or with friends. Charity keeps count of what you give, with a Zakat calculator, and Stats shows how you are doing.'),
    },
    {
      icon: 'library_books',
      title: t('More to read and remember'),
      text: t('Hadith collections, a dhikr counter, duas, masjids near you and the Islamic calendar are under More.'),
    },
    {
      icon: 'download',
      title: t('Use it without internet'),
      text: inAndroidApp()
        ? t('Your Salah log, challenges and charity are saved on this phone, so they work without internet. To read and listen offline too, get translations and recitations in Settings > Downloads.')
        : t('To read and listen without internet, get translations and recitations in Settings > Downloads.'),
    },
    {
      icon: 'settings',
      title: t('Make it yours'),
      text: t('Tap your picture at the top, then Settings, to change the language, the look, your Qur’an translations, how prayer times are worked out, and your reminders. You can see this tour again there.'),
    },
  ];
  if (guest) {
    cards.push({
      icon: 'account_circle',
      title: t('Sign in to keep your progress'),
      text: t('You are trying Hasanath as a guest. Sign in or create an account to keep your Salah log, challenges, bookmarks and settings, and to have them on every device. What you set up now comes with you.'),
    });
  }
  return cards;
}

export default function Welcome({ session, tourOnly = false, onDone }) {
  const guest = !session.isLoggedIn;
  const accountId = guest ? 'guest' : session.id || '';
  const [steps] = useState(() => stepsFor(guest));
  const [step, setStep] = useState(() => (tourOnly ? 'tour' : keptStep(accountId, steps) || steps[0]));
  const [card, setCard] = useState(0);
  const [name, setName] = useState(session.displayName || '');
  const code = chosenLanguage();
  // The language being switched to, until the reload.
  const [switching, setSwitching] = useState('');
  const [place, setPlace] = useState({ loading: true, label: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cards = useMemo(() => tourCards(guest), [guest]);

  // The place already saved, if any: an account that set one before the
  // welcome existed should see it, not an empty box.
  useEffect(() => {
    if (step !== 'place') return undefined;
    let cancelled = false;
    api.get('/salah-timings')
      .then((data) => { if (!cancelled) setPlace({ loading: false, label: data && !data.needsLocation ? data.location || '' : '' }); })
      .catch(() => { if (!cancelled) setPlace({ loading: false, label: '' }); });
    return () => { cancelled = true; };
  }, [step]);

  // The step after this one, or the end.
  function after(current) {
    const next = steps[steps.indexOf(current) + 1];
    if (next) go(next); else finish();
  }

  function go(next) {
    setError('');
    setStep(next);
    if (!tourOnly) keepStep(accountId, next);
  }

  // Over, finished or skipped. The server is told so it is not offered again;
  // if it cannot be reached the welcome still closes, and is offered once more
  // at the next start rather than holding the reader here.
  async function finish() {
    setBusy(true);
    keepStep(accountId, null);
    if (!tourOnly && guest) {
      try { localStorage.setItem(GUEST_DONE, String(Date.now())); } catch { /* shown again next time */ }
    } else if (!tourOnly) {
      try { await api.post('/account/welcomed'); } catch { /* offered again next time */ }
    }
    setBusy(false);
    onDone();
  }

  async function saveName() {
    const wanted = name.trim();
    if (!wanted || wanted === (session.displayName || '')) { after('name'); return; }
    setBusy(true);
    try {
      await api.post('/account/display-name', { name: wanted });
      after('name');
    } catch (err) {
      setError(err instanceof ApiError && err.body && err.body.error === 'invalid-name'
        ? t('That name cannot be used. Try another.')
        : t('Could not save your name. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  }

  // A tap on a language switches to it at once: its Qur'an translation is
  // matched (first-time setup: a reader who has never chosen translations
  // gets just that one), then the app reloads in it, back on this page.
  async function switchTo(next) {
    if (next === code || switching) return;
    setSwitching(next);
    await matchTranslation(next, true);
    keepStep(accountId, 'language');
    setLanguage(next);
  }

  // The language on screen is the one wanted: make sure its translation is
  // the reader's, and go on.
  async function keepLanguage() {
    setBusy(true);
    await matchTranslation(code, true);
    setBusy(false);
    after('language');
  }

  async function savePlace(picked) {
    setError('');
    try {
      // Label, coordinates and zone travel together: times are worked out
      // from the coordinates.
      await api.post('/settings', {
        location: picked.label,
        locationLat: picked.latitude,
        locationLng: picked.longitude,
        locationTimezone: picked.timezone,
      });
      setPlace({ loading: false, label: picked.label });
    } catch {
      setError(t('Could not save that change.'));
    }
  }

  const at = tourOnly ? 0 : steps.indexOf(step);
  const forward = dirIcon('arrow_forward');

  return (
    <div className="welcome-overlay" role="dialog" aria-modal="true" aria-label={t('Welcome to Hasanath')}>
      <div className="welcome-card">
        <div className="welcome-top">
          {!tourOnly && steps.length > 1 && (
            <div className="welcome-dots" aria-hidden="true">
              {steps.map((id, index) => (
                <span key={id} className={`welcome-dot${index <= at ? ' is-done' : ''}`}></span>
              ))}
            </div>
          )}
          <button type="button" className="welcome-skip" disabled={busy} onClick={finish}>
            {tourOnly ? t('Close') : t('Skip')}
          </button>
        </div>

        {step === 'language' && (
          <>
            <div className="welcome-mark"><LogoMark size={44} /></div>
            <h2 className="welcome-title">{t('Assalamu Alaikum')}</h2>
            <p className="welcome-text">{t('Welcome to Hasanath. Choose your language to begin.')}</p>
            {/* In all three, whatever the app is showing now, so a reader who
                cannot read this page still knows what the list is. */}
            <div className="welcome-caption" aria-hidden="true">Language · மொழி · زبان</div>
            <div className="welcome-choices" role="radiogroup" aria-label={t('App language')}>
              {LANGUAGES.map((entry) => {
                const on = (switching || code) === entry.code;
                return (
                  <button
                    key={entry.code}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`welcome-choice${on ? ' is-chosen' : ''}`}
                    disabled={busy || Boolean(switching)}
                    onClick={() => switchTo(entry.code)}
                  >
                    <span className="welcome-choice-label">
                      <span className="welcome-choice-name" lang={entry.code}>{entry.name}</span>
                      {entry.name !== entry.english && <span className="welcome-choice-note">{entry.english}</span>}
                    </span>
                    <span className="material-symbols-rounded welcome-choice-check" aria-hidden="true">
                      {on ? 'check_circle' : 'radio_button_unchecked'}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="welcome-note">
              {t('The app and your Qur’an translation will be in this language. You can change both later in Settings.')}
            </p>
            <div className="welcome-actions">
              <button type="button" className="btn btn-primary" disabled={busy || Boolean(switching)} onClick={keepLanguage}>
                {t('Continue')}
                <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
              </button>
            </div>
          </>
        )}

        {step === 'name' && (
          <form onSubmit={(e) => { e.preventDefault(); saveName(); }}>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">account_circle</span></div>
            <h2 className="welcome-title">{t('What should we call you?')}</h2>
            <p className="welcome-text">{t('This is the name the app greets you with and your friends see.')}</p>
            <input
              className="form-control welcome-input"
              type="text"
              name="name"
              value={name}
              maxLength={60}
              autoComplete="name"
              placeholder={t('Your name')}
              aria-label={t('Your name')}
              autoFocus
              onChange={(e) => { setName(e.target.value); setError(''); }}
            />
            {error && <p className="welcome-error" role="alert">{error}</p>}
            <div className="welcome-actions">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? t('Saving…') : t('Continue')}
                <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
              </button>
            </div>
          </form>
        )}

        {step === 'place' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">location_on</span></div>
            <h2 className="welcome-title">{t('Where do you pray?')}</h2>
            <p className="welcome-text">
              {t('Prayer times and reminders are worked out for your town. Search for it, or use your location.')}
            </p>
            <LocationPicker
              className="welcome-place"
              value={place.label}
              disabled={place.loading}
              onSelect={savePlace}
            />
            {error && <p className="welcome-error" role="alert">{error}</p>}
            <div className="welcome-actions">
              <button type="button" className="btn btn-primary" onClick={() => after('place')}>
                {place.label ? t('Continue') : t('Not now')}
                <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
              </button>
            </div>
          </>
        )}

        {step === 'tour' && (
          <>
            <div className="welcome-icon"><span className="material-symbols-rounded" aria-hidden="true">{cards[card].icon}</span></div>
            <h2 className="welcome-title">{cards[card].title}</h2>
            <p className="welcome-text">{cards[card].text}</p>
            <div className="welcome-pages" aria-hidden="true">
              {cards.map((entry, index) => (
                <span key={entry.icon} className={`welcome-page${index === card ? ' is-on' : ''}`}></span>
              ))}
            </div>
            <div className="welcome-actions welcome-actions-pair">
              <button type="button" className="btn btn-outline" disabled={card === 0 || busy}
                      onClick={() => setCard((n) => Math.max(0, n - 1))}>
                {t('Back')}
              </button>
              {card < cards.length - 1 ? (
                <button type="button" className="btn btn-primary" onClick={() => setCard((n) => n + 1)}>
                  {t('Next')}
                  <span className="material-symbols-rounded" aria-hidden="true">{forward}</span>
                </button>
              ) : (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={finish}>
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  {t('Start')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
