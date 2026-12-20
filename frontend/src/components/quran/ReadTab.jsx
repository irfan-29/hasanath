import { useCallback, useEffect, useMemo, useState } from 'react';
import { searchable, searchList } from '../../services/searchText';
import { Link } from 'react-router-dom';
import { challenges, quran } from '../../services/api';
import { useToast } from '../ToastProvider';
import FormSelect from '../FormSelect';
import ShareSheet, { ayahShareProps } from '../ShareSheet';
import { localDateKey } from '../../utils/date';
import { t, dirIcon, tx } from '../../i18n';
import BrowseList, { BROWSE_TITLE, BROWSE_COUNT } from './BrowseList';

// The list at the foot of the page can be the Qur'an by surah (the default)
// or by page, juz, hizb or ruku. The choice is remembered on this device, so
// someone who reads by page comes back to the pages.
const BROWSE_KEY = 'hasanath-quran-browse';
const BROWSE_KINDS = [
  { id: 'surah', label: () => t('Surah') },
  { id: 'page', label: () => t('Page') },
  { id: 'juz', label: () => t('Juz') },
  { id: 'hizb', label: () => t('Hizb') },
  { id: 'ruku', label: () => t('Ruku') },
];

function storedBrowse() {
  try {
    const value = window.localStorage.getItem(BROWSE_KEY);
    return BROWSE_KINDS.some((kind) => kind.id === value) ? value : 'surah';
  } catch {
    return 'surah';
  }
}

// A reading challenge's window uses the same presets as the Challenges page,
// plus the open-ended option the server already supports.
const PERIOD_OPTIONS = [
  { value: '10', label: t('10 days') },
  { value: '30', label: t('30 days') },
  { value: '90', label: t('90 days') },
  { value: 'none', label: t('No end date') },
];

// The exact verse a reading challenge should reopen at. `lastAyah` is the most
// recent "surah:ayah" the server counted today; without it the reader's own
// last-read position is the best guess.
// Shortcuts under Continue Reading. Ayatul Kursi opens at its verse, in the
// reader's own view (one ayah or the list, whichever they used last).
const QUICK_LINKS = [
  { label: t('Al-Kahf'), to: '/surah/18' },
  { label: t('Al-Mulk'), to: '/surah/67' },
  { label: t('Ayatul Kursi'), to: '/surah/2?ayah=255' },
  { label: t('Ya-Sin'), to: '/surah/36' },
  { label: t('Ar-Rahman'), to: '/surah/55' },
];

function readingLink(challenge, lastRead) {
  const [surahNo, ayahNo] = String(challenge.lastAyah || '').split(':').map(Number);
  if (Number.isInteger(surahNo) && surahNo >= 1 && Number.isInteger(ayahNo) && ayahNo >= 1) {
    return `/surah/${surahNo}?ayah=${ayahNo}&view=single`;
  }
  if (lastRead) return `/surah/${lastRead.surahNo}?ayah=${lastRead.ayahNo}&view=single`;
  return '/surah/1?view=single';
}

// Class names mirror views/quran-read.ejs exactly.
export default function ReadTab({ surahs, ayahOfTheDay, lastReadHistory, favoriteFont, isLoggedIn }) {
  const [term, setTerm] = useState('');
  const [browse, setBrowse] = useState(storedBrowse);
  const changeBrowse = (kind) => {
    setBrowse(kind);
    setTerm('');
    try { window.localStorage.setItem(BROWSE_KEY, kind); } catch { /* not remembered, still shown */ }
  };
  // The refreshed ayah is local state on purpose: it is not saved anywhere, so
  // leaving the Quran page and coming back shows the stored daily ayah again.
  const [randomAyah, setRandomAyah] = useState(null);
  const [randomLoading, setRandomLoading] = useState(false);
  const toast = useToast();

  // Daily ayah challenges. They live on the same personal-challenge document
  // as every other habit, so this is a plain read of /api/challenges; the
  // Challenges tab lists the very same rows.
  const [challengeList, setChallengeList] = useState([]);
  const [challengeLoading, setChallengeLoading] = useState(true);
  const [challengeError, setChallengeError] = useState('');
  const [target, setTarget] = useState('5');
  const [period, setPeriod] = useState('30');
  const [creatingChallenge, setCreatingChallenge] = useState(false);
  // The set-up form is folded away until the reader asks for it.
  const [challengeOpen, setChallengeOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    challenges.list()
      .then((payload) => { if (!cancelled) setChallengeList(payload.challenges || []); })
      .catch(() => { if (!cancelled) setChallengeError(t('Could not load your reading challenge.')); })
      .finally(() => { if (!cancelled) setChallengeLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // Each surah is searched by its number, its name, its Arabic name and its
  // English meaning; "fatiha", "yasin", "the cow" and "18" all find theirs.
  const surahIndex = useMemo(
    () => surahs.map((s, i) => searchable(
      `${i + 1} ${s.surahName} ${s.surahNameArabic || ''} ${s.surahNameTranslation || ''}`,
    )),
    [surahs],
  );
  const filtered = useMemo(() => {
    const q = term.trim();
    if (!q) return surahs;
    // A number goes straight to that surah (and the ones starting with it).
    if (/^\d+$/.test(q)) return surahs.filter((s, i) => String(i + 1).startsWith(q));
    return searchList(surahs, surahIndex, q, { loose: true });
  }, [surahs, surahIndex, term]);

  const shown = randomAyah || ayahOfTheDay;
  const isRandom = Boolean(randomAyah);

  // The most recent verse still in the history, for a reading challenge whose
  // own lastAyah is missing. Rows opened only in the list view carry no verse.
  const lastRead = useMemo(() => {
    const entry = (lastReadHistory || []).find((row) => row.ayahNo);
    return entry ? { surahNo: entry.surahNo, ayahNo: entry.ayahNo } : null;
  }, [lastReadHistory]);

  const activeReading = useMemo(
    () => challengeList.filter(
      (challenge) => challenge.kind === 'quran' && (challenge.status || 'active') === 'active'
    ),
    [challengeList]
  );

  async function loadRandomAyah() {
    if (randomLoading) return;
    setRandomLoading(true);
    try {
      const next = await quran.randomAyah();
      setRandomAyah(next);
    } catch (err) {
      toast(t('Could not load another ayah'), { kind: 'error' });
    } finally {
      setRandomLoading(false);
    }
  }

  // Starts the daily reading challenge from the Qur'an page. The Challenges
  // tab is the full editor; this is the one-tap entry point the reader asked
  // for while they are already reading.
  async function startReadingChallenge() {
    const dailyTarget = Number(target);
    if (!Number.isInteger(dailyTarget) || dailyTarget < 1 || dailyTarget > 50) {
      setChallengeError(t('Choose between 1 and 50 ayahs a day.'));
      return;
    }
    setCreatingChallenge(true);
    setChallengeError('');
    try {
      await challenges.create({
        name: 'Daily Qur’an reading',
        kind: 'quran',
        dailyTarget,
        startDate: localDateKey(),
        period,
      });
      // Re-read instead of trusting the create response: the list carries the
      // presented fields (status, todayAyahs) the progress card needs.
      const payload = await challenges.list();
      setChallengeList(payload.challenges || []);
      toast(t('Daily ayah challenge started'));
    } catch (err) {
      setChallengeError(t('Could not start that challenge.'));
    } finally {
      setCreatingChallenge(false);
    }
  }

  // Sharing opens a sheet (components/ShareSheet.jsx): a picture or text with
  // the Arabic and the translation shown, as the reader picks. The daily one
  // names itself "Ayah of the Day" so the recipient knows why it arrived.
  // The card shows the primary translation only (room), but a share offers
  // every translation the reader has, with the same choice as sharing from
  // the surah page: the surah is read for it (from the phone when
  // downloaded). Until it arrives, or if it cannot, the card's own text is
  // offered.
  const [sharing, setSharing] = useState(false);
  const [shareSurah, setShareSurah] = useState(null);
  const closeShare = useCallback(() => setSharing(false), []);
  const shareDone = useCallback((status) => {
    if (status === 'saved') toast(t('Picture saved. The link is copied to paste with it.'));
    else if (status === 'copied') toast(isRandom ? t('Ayah copied') : t('Ayah of the Day copied'));
    else if (status === 'failed') toast(t('Could not share this ayah'), { kind: 'error' });
  }, [isRandom, toast]);

  async function shareAyah() {
    if (!shown || sharing) return;
    const no = Number(shown.surahNo);
    if (shareSurah && Number(shareSurah.surahNo) === no) { setSharing(true); return; }
    setSharing('loading');
    let data = null;
    try { data = await quran.surah(no, { visit: false }); } catch { data = null; }
    if (data && Array.isArray(data.arabic) && data.arabic[Number(shown.ayahNo) - 1]) setShareSurah(data);
    setSharing(true);
  }

  function shownShareProps() {
    const kicker = isRandom ? t('Random Ayah') : t('Ayah of the Day');
    if (shareSurah && Number(shareSurah.surahNo) === Number(shown.surahNo)
        && (shareSurah.translations || []).length) {
      return ayahShareProps(shareSurah, Number(shown.ayahNo), { kicker });
    }
    const reference = `${shown.surahName} ${shown.surahNo}:${shown.ayahNo}`;
    return {
      title: `${kicker} · ${reference}`,
      heading: `${kicker} · ${shown.surahName} · ${shown.surahNo}:${shown.ayahNo}`,
      arabic: {
        text: shown.arabicText || '',
        font: favoriteFont,
        end: ` ﴿${String(shown.ayahNo).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d])}﴾`,
      },
      parts: [{ id: 'translation', label: shown.translationLabel || '', chip: t('Translation'), text: shown.translationText || '' }],
      defaults: { arabic: true, parts: ['translation'] },
      link: `${window.location.origin}/surah/${shown.surahNo}/${shown.ayahNo}`,
      linkNote: t('The link to this ayah is always included.'),
      fileName: `hasanath-${shown.surahNo}-${shown.ayahNo}.png`,
      choiceKey: 'hasanath-share-daily',
    };
  }

  return (
    <div className="quran-tab-panel" data-tab-panel="read">
      {shown && (
        <div className="container1 is-flat">
          {/* One card: the label and the three actions on its first row,
              then the meaning, centred, and the reference under it. A large
              quotation mark sits faintly in the far bottom corner, behind the
              words. */}
          <div className="daily-ayah">
            <div className="daily-ayah-top">
              <span className="daily-ayah-label">{isRandom ? t('Random Ayah') : t('Ayah of the Day')}</span>
              <div className="featured-ayah-actions daily-ayah-actions">
              {/* Back to the daily ayah, first in the icon row so it lines up
                  with the other controls instead of pushing the label aside. */}
              {isRandom && (
                <button
                  type="button"
                  className="fav-btn featured-back"
                  onClick={() => setRandomAyah(null)}
                  title={t('Back to Ayah of the Day')}
                  aria-label={t('Back to Ayah of the Day')}
                >
                  <span className="material-symbols-rounded">{dirIcon('arrow_back')}</span>
                </button>
              )}
              <button
                type="button"
                className="fav-btn"
                onClick={shareAyah}
                aria-busy={sharing === 'loading'}
                title={t('Share this ayah')}
                aria-label={t('Share this ayah')}
              >
                <span className="material-symbols-rounded">share</span>
              </button>
              <Link
                className="fav-btn"
                to={`/surah/${shown.surahNo}?ayah=${shown.ayahNo}`}
                title={t('Open in the reader')}
                aria-label={t('Open {surahName} ayah {ayahNo} in the reader', { surahName: shown.surahName, ayahNo: shown.ayahNo })}
              >
                <span className="material-symbols-rounded">open_in_new</span>
              </Link>
              <button
                type="button"
                className="fav-btn"
                onClick={loadRandomAyah}
                disabled={randomLoading}
                title={t('Show a random ayah')}
                aria-label={t('Show a random ayah')}
              >
                <span className={`material-symbols-rounded${randomLoading ? ' is-spinning' : ''}`}>refresh</span>
              </button>
              </div>
            </div>
            <span className="daily-ayah-mark" aria-hidden="true">&ldquo;</span>
            {/* The meaning only, in the reader's own translation; the Arabic
                is one tap away in the reader. With no translation to show,
                the Arabic is shown instead. `dir="auto"` lets an Urdu
                translation read right to left whatever the app language.
                It carries the surah page's own translation class, so the
                face, size and weight are the reader's, not a copy of them. */}
            {shown.translationText ? (
              <p className="ayah-translation-text daily-ayah-text" dir="auto">{shown.translationText}</p>
            ) : (
              <p className="daily-ayah-text daily-ayah-arabic" dir="rtl" lang="ar" style={{ fontFamily: `'${favoriteFont}', serif` }}>
                {shown.arabicText}
              </p>
            )}
            <p className="daily-ayah-cite">{shown.surahName} {shown.surahNo}:{shown.ayahNo}</p>
          </div>
        </div>
      )}

      {/* Every surah in the five-entry history keeps the compact pill strip.
          A surah with a saved verse shows it and reopens that ayah; a surah
          only opened in the list view shows just its name. */}
      {lastReadHistory && lastReadHistory.length > 0 && (
        <div className="container1 is-flat">
          <div className="card-header"><h3>{t('Continue Reading')}</h3></div>
          <div className="scrollable-container">
            {lastReadHistory.map((entry) => {
              const name = surahs[entry.surahNo - 1]?.surahName || t('Surah {surahNo}', { surahNo: entry.surahNo });
              // At the ayah, in the view the reader last used.
              const to = entry.ayahNo
                ? `/surah/${entry.surahNo}?ayah=${entry.ayahNo}`
                : `/surah/${entry.surahNo}`;
              return (
                <Link
                  key={entry.surahNo}
                  to={to}
                  className="surah-pill"
                  aria-label={t('Continue {name} at ayah {ayahNo}', { name, ayahNo: entry.ayahNo })}
                >
                  {name} {entry.surahNo}:{entry.ayahNo}
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* The passages people come back to most, one tap away. */}
      <div className="container1 is-flat">
        <div className="card-header"><h3>{t('Quick links')}</h3></div>
        <div className="scrollable-container">
          {QUICK_LINKS.map((link) => (
            <Link key={link.label} to={link.to} className="surah-pill">
              {link.label}
            </Link>
          ))}
        </div>
      </div>

      {/* The daily ayah challenge lives here because this is where reading
          starts. It is a normal personal challenge underneath, so the
          Challenges tab lists it, counts the streak and lets it be edited or
          deleted like any other. */}
      <div className="container1 is-flat quran-challenge-card">
        <div className="card-header">
          <h3>{t('Daily Ayah challenge')}</h3>
          {activeReading.length > 0 ? (
            <span className="badge badge-primary">
              {tx('{count} active', {
                count: activeReading.length,
              })}
            </span>
          ) : (
            /* With no challenge running, the form stays folded away behind
               this button so the surah list is not pushed down the page. */
            <button
              type="button"
              className="btn btn-outline btn-sm quran-challenge-toggle"
              aria-expanded={challengeOpen}
              aria-controls="ayah-challenge-setup"
              onClick={() => setChallengeOpen((open) => !open)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">
                {challengeOpen ? 'expand_less' : 'add'}
              </span>
              {challengeOpen ? t('Close') : t('Set challenge')}
            </button>
          )}
        </div>

        {activeReading.map((challenge) => {
          const dailyTarget = Number(challenge.dailyTarget) || 1;
          const count = Number(challenge.todayAyahs) || 0;
          const percent = Math.min(100, Math.round((count / dailyTarget) * 100));
          return (
            <div
              className={`quran-challenge-item${challenge.targetReached ? ' is-done' : ''}`}
              key={challenge._id}
            >
              <div className="quran-challenge-item-head">
                <strong>{challenge.challenge}</strong>
                <span className="quran-challenge-count">
                  {tx('{count} / {dailyTarget} today', {
                    count: count,
                    dailyTarget: dailyTarget,
                  })}
                </span>
              </div>
              <div
                className="quran-challenge-bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={dailyTarget}
                aria-valuenow={count}
                aria-label={t('{challenge}: {count} of {dailyTarget} ayahs today', { challenge: challenge.challenge, count, dailyTarget })}
              >
                <span style={{ width: `${percent}%` }} />
              </div>
              <div className="quran-challenge-item-foot">
                <span className="quran-challenge-streak">
                  <span className="material-symbols-rounded" aria-hidden="true">local_fire_department</span>
                  {tx('{currentStreak} day streak', {
                    currentStreak: challenge.currentStreak || 0,
                  })}
                </span>
                <Link className="btn btn-primary btn-sm" to={readingLink(challenge, lastRead)}>
                  <span className="material-symbols-rounded" aria-hidden="true">menu_book</span>
                  {challenge.targetReached ? t('Read more') : t('Continue reading')}
                </Link>
              </div>
            </div>
          );
        })}

        {activeReading.length === 0 && challengeOpen && (
          <div id="ayah-challenge-setup">{
          !isLoggedIn ? (
            <p className="quran-challenge-gate">
              <span className="material-symbols-rounded" aria-hidden="true">lock</span>
              <span>
                {tx('{link} to start a daily ayah challenge and keep your streak.', {
                  link: <Link to="/login">{t('Sign in')}</Link>,
                })}
              </span>
            </p>
          ) : challengeLoading ? (
            <p className="quran-challenge-hint">{t('Checking your challenges…')}</p>
          ) : (
            <div className="quran-challenge-form">
              <div className="salah-form-grid">
                <div className="form-floating">
                  <input
                    id="ayah-challenge-target"
                    className="form-control form-control-sm"
                    type="number"
                    min="1"
                    max="50"
                    placeholder="5"
                    value={target}
                    onChange={(e) => { setTarget(e.target.value); setChallengeError(''); }}
                  />
                  <label htmlFor="ayah-challenge-target">{t('Ayahs per day')}</label>
                </div>
                <FormSelect
                  id="ayah-challenge-period"
                  label={t('Challenge period')}
                  value={period}
                  options={PERIOD_OPTIONS}
                  onChange={setPeriod}
                />
              </div>
              <div className="quran-challenge-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={creatingChallenge}
                  onClick={startReadingChallenge}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">add</span>
                  {creatingChallenge ? t('Starting…') : t('Start challenge')}
                </button>
                <Link to="/challenges" className="btn btn-outline btn-sm">
                  <span className="material-symbols-rounded" aria-hidden="true">emoji_events</span>
                  {t('All challenges')}
                </Link>
              </div>
            </div>
          )
          }</div>
        )}

        {challengeError && (
          <p className="challenge-form-error" role="alert">{challengeError}</p>
        )}
      </div>

      <div className="container1 is-flat">
        <div className="browse-tabs" role="tablist" aria-label={t('Browse the Qur’an by')}>
          {BROWSE_KINDS.map((kind) => (
            <button
              key={kind.id}
              type="button"
              role="tab"
              aria-selected={browse === kind.id}
              className={`browse-tab${browse === kind.id ? ' is-active' : ''}`}
              onClick={() => changeBrowse(kind.id)}
            >
              {kind.label()}
            </button>
          ))}
        </div>
        <div className="card-header">
          <h3>{browse === 'surah' ? t('All Surahs') : BROWSE_TITLE[browse]()}</h3>
          <span className="badge badge-primary">{browse === 'surah' ? t('114 Surahs') : BROWSE_COUNT[browse]()}</span>
        </div>
        {/* The search belongs to the list it filters, so it sits under the
            heading instead of in a card of its own with a second title. */}
        <div className="surah-search-wrapper">
          <input
            type="text"
            className="surah-search-input"
            placeholder={t('Search by number or name')}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            aria-label={browse === 'surah' ? t('Search surahs by number or name') : t('Search by number or surah name')}
          />
        </div>
        {browse !== 'surah' && <BrowseList kind={browse} surahs={surahs} term={term} />}
        {browse === 'surah' && <div className="surah-grid">
          {filtered.map((surah, i) => {
            const no = surahs.indexOf(surah) + 1;
            return (
              <Link key={no} to={`/surah/${no}`} className="surah-card surah-card--row">
                <span className="surah-card-number">{no}</span>
                {/* One compact row per surah: the name over a single line of
                    details, with the Arabic name where the arrow used to
                    waste the right-hand side. The whole row is the link. */}
                <div className="surah-card-content">
                  <p className="surah-name">{surah.surahName}</p>
                  <p className="surah-meta">
                    {tx('{surahNameTranslation} · {revelationPlace} · {totalAyah} Ayahs', {
                      surahNameTranslation: surah.surahNameTranslation,
                      revelationPlace: surah.revelationPlace,
                      totalAyah: surah.totalAyah,
                    })}
                  </p>
                </div>
                {/* The Arabic name wears the reader's chosen Qur'an face,
                    the same one the ayahs use, instead of the UI font. */}
                <span
                  className="surah-arabic"
                  dir="rtl"
                  lang="ar"
                  style={{ fontFamily: `'${favoriteFont}', serif` }}
                >
                  {surah.surahNameArabic}
                </span>
              </Link>
            );
          })}
        </div>}
        {browse === 'surah' && filtered.length === 0 && <p className="post-empty">{tx('No surah matches “{term}”.', {
  term: term,
})}</p>}
      </div>
      {sharing === true && shown && <ShareSheet {...shownShareProps()} onClose={closeShare} onDone={shareDone} />}
    </div>
  );
}
