import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { setPageTitle } from '../hooks/usePageMeta';
import { quran } from '../services/api';
import { count, juzOf, segments } from '../services/quranDivisions';
import Loader from '../components/Loader';
import { useSwipe } from '../hooks/useSwipe';
import { t, tx, dirIcon } from '../i18n';

// The Qur'an one mushaf page at a time: Arabic only, the ayahs of a page of
// the 604-page Madinah mushaf running on as one text, as they do in print.
//
// The page holds exactly the ayahs the printed page holds (see
// services/quranDivisions.js); where each line breaks depends on the screen
// and the chosen size, not on the print. Each ayah ends in its number, and
// that number opens the ayah in the surah reader, where its translation,
// sharing and bookmarking live.
//
// Turning pages does not move "last read" (that is the surah reader's); the
// page reader keeps its own place on this device.

const PAGES = count('page');
export const LAST_PAGE_KEY = 'hasanath-quran-page';

// Every surah but Al-Faatiha (whose first ayah it is) and At-Tawba opens with it.
const BISMILLAH = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const arabicNumber = (n) => String(n).replace(/\d/g, (d) => ARABIC_DIGITS[d]);

export function lastPage() {
  try {
    const n = Number(window.localStorage.getItem(LAST_PAGE_KEY));
    return Number.isInteger(n) && n >= 1 && n <= PAGES ? n : 0;
  } catch {
    return 0;
  }
}

function rememberPage(n) {
  try {
    window.localStorage.setItem(LAST_PAGE_KEY, String(n));
  } catch {
    // Private mode: the page still reads, it is only not resumed.
  }
}

export default function QuranPageReader() {
  const { pageNo } = useParams();
  const navigate = useNavigate();
  const page = Number(pageNo);
  const exists = Number.isInteger(page) && page >= 1 && page <= PAGES;

  // { page, parts: [{ surahNo, surahName, surahNameArabic, from, startsSurah, ayahs }] }
  const [shown, setShown] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [font, setFont] = useState('QPC-Hafs');
  const [jump, setJump] = useState(exists ? page : 1);
  // Which way the last turn went, so the new page slides in from that side.
  const [turn, setTurn] = useState('');
  const turnTo = (n) => {
    if (n < 1 || n > PAGES || n === page) return;
    setTurn(n > page ? 'next' : 'previous');
    navigate(`/quran/page/${n}`);
  };
  // Swipe to the right for the next page, as in a printed mushaf.
  const swipeArea = useRef(null);
  useSwipe(swipeArea, { onNext: () => turnTo(page + 1), onPrevious: () => turnTo(page - 1), enabled: exists });

  useEffect(() => {
    quran.font().then(setFont).catch(() => {});
  }, []);

  useEffect(() => {
    if (!exists) return undefined;
    let cancelled = false;
    setFailed(false);
    setJump(page);
    setPageTitle(t('Qur’an page {n}', { n: page }));

    const runs = segments('page', page);
    Promise.all(runs.map((run) => quran.arabic(run.surahNo)))
      .then((surahs) => {
        if (cancelled) return;
        const parts = runs.map((run, i) => ({
          surahNo: run.surahNo,
          surahName: surahs[i].surahName,
          surahNameArabic: surahs[i].surahNameArabic,
          from: run.from,
          startsSurah: run.startsSurah,
          ayahs: (surahs[i].arabic || []).slice(run.from - 1, run.to),
        }));
        // A page with an ayah missing is not that page: say so, do not show less.
        if (parts.some((part, i) => part.ayahs.length !== runs[i].to - runs[i].from + 1)) throw new Error('incomplete');
        setShown({ page, parts });
        rememberPage(page);
        window.scrollTo(0, 0);
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [page, exists, attempt]);

  const back = (
    <Link to="/quran" className="reader-back">
      <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
      {t('Quran')}
    </Link>
  );

  if (!exists) {
    return (
      <>
        {back}
        <div className="container1"><p className="post-empty">{t('The Qur’an has pages 1 to 604.')}</p></div>
      </>
    );
  }

  if (failed) {
    return (
      <>
        {back}
        <div className="container1 mushaf-failed">
          <p className="post-empty">{t('This page could not be loaded. To read pages without a connection, download the Arabic Qur’an in Settings > Downloads.')}</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setAttempt((n) => n + 1)}>{t('Try again')}</button>
        </div>
      </>
    );
  }

  // While the next page loads the old one stays in view, so the screen does
  // not flash empty at every turn.
  if (!shown) return <Loader variant="page" label={t('Loading page {n}', { n: page })} />;

  const first = shown.parts[0];
  const names = shown.parts.map((part) => part.surahName).join(' · ');
  const juz = juzOf(first.surahNo, first.from);
  const go = (n) => turnTo(n);

  return (
    <>
      {back}

      <header className="page-header reader-header surah-reader-header">
        <div className="surah-header-top">
          <div className="surah-header-title">
            <p className="surah-page-kicker">{t('Page {n} of 604', { n: shown.page })}</p>
            <h1>{names}</h1>
          </div>
          <p className="mushaf-juz">{t('Juz {n}', { n: juz })}</p>
        </div>
      </header>

      <div className="ayah-jump">
        <div className="ayah-jump-head">
          <label htmlFor="pageRange" className="ayah-jump-label">
            {tx('Go to page{part}', { part: <span className="ayah-jump-value">{jump}</span> })}
          </label>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => go(jump)}>
            <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
            {t('Go')}
          </button>
        </div>
        <input
          type="range" id="pageRange" className="form-range"
          min="1" max={PAGES} value={jump}
          onChange={(e) => setJump(Number(e.target.value))}
        />
      </div>

      <div ref={swipeArea} className="mushaf-swipe">
      <article key={shown.page} className={`mushaf-page${turn ? ` is-${turn}` : ''}`} aria-label={t('Page {n} of 604', { n: shown.page })}>
        {shown.parts.map((part) => (
          <section key={part.surahNo} className="mushaf-part">
            {part.startsSurah && (
              <div className="mushaf-surah">
                <p className="mushaf-surah-name" dir="rtl" lang="ar" style={{ fontFamily: `'${font}', serif` }}>
                  {part.surahNameArabic}
                </p>
                <p className="mushaf-surah-latin">{part.surahNo}. {part.surahName}</p>
              </div>
            )}
            {part.startsSurah && part.surahNo !== 1 && part.surahNo !== 9 && (
              <p className="mushaf-bismillah" dir="rtl" lang="ar" style={{ fontFamily: `'${font}', serif` }}>{BISMILLAH}</p>
            )}
            <p className="mushaf-text" dir="rtl" lang="ar" style={{ fontFamily: `'${font}', serif` }}>
              {part.ayahs.map((text, i) => {
                const ayahNo = part.from + i;
                return (
                  <span key={ayahNo}>
                    {text}{' '}
                    <Link
                      className="mushaf-mark"
                      to={`/surah/${part.surahNo}?ayah=${ayahNo}`}
                      aria-label={t('Open {surahName} {surahNo}:{ayahNo}', { surahName: part.surahName, surahNo: part.surahNo, ayahNo })}
                    >
                      {arabicNumber(ayahNo)}
                    </Link>{' '}
                  </span>
                );
              })}
            </p>
          </section>
        ))}
        <p className="mushaf-foot">
          {t('Page {n}', { n: shown.page })} · {t('Juz {n}', { n: juz })} · {names}
        </p>
      </article>

      {/* In the mushaf's own direction: the earlier page on the right, the
          next on the left, whatever the app's language. */}
      <nav className="surah-pager is-quran" aria-label={t('Page navigation')}>
        {shown.page > 1 ? (
          <Link className="surah-pager-link" to={`/quran/page/${shown.page - 1}`} onClick={() => setTurn('previous')}>
            <span className="surah-pager-direction">
              <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
              <span className="surah-pager-label">{t('Previous page')}</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-title">{t('Page {n}', { n: shown.page - 1 })}</span>
            </strong>
          </Link>
        ) : (
          <span className="surah-pager-link is-disabled" aria-disabled="true">
            <span className="surah-pager-direction">
              <span className="material-symbols-rounded" aria-hidden="true">arrow_forward</span>
              <span className="surah-pager-label">{t('Previous page')}</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-title">{t('Start of the Qur’an')}</span>
            </strong>
          </span>
        )}

        {shown.page < PAGES ? (
          <Link className="surah-pager-link is-next" to={`/quran/page/${shown.page + 1}`} onClick={() => setTurn('next')}>
            <span className="surah-pager-direction">
              <span className="surah-pager-label">{t('Next page')}</span>
              <span className="material-symbols-rounded" aria-hidden="true">arrow_back</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-title">{t('Page {n}', { n: shown.page + 1 })}</span>
            </strong>
          </Link>
        ) : (
          <span className="surah-pager-link is-next is-disabled" aria-disabled="true">
            <span className="surah-pager-direction">
              <span className="surah-pager-label">{t('Next page')}</span>
              <span className="material-symbols-rounded" aria-hidden="true">arrow_back</span>
            </span>
            <strong className="surah-pager-name">
              <span className="surah-pager-title">{t('End of the Qur’an')}</span>
            </strong>
          </span>
        )}
      </nav>
      </div>
    </>
  );
}
