import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { count, endOf, juzOf, startOf } from '../../services/quranDivisions';
import { searchable, searchScore } from '../../services/searchText';
import { lastPage } from '../../pages/QuranPageReader';
import { t, tx, dirIcon } from '../../i18n';

// The Qur'an home's list by page, juz, hizb or ruku (the surah list is
// ReadTab's own). A page opens in the page reader, Arabic only; the others
// open the surah reader at their first ayah.

const LABEL = {
  page: (n) => t('Page {n}', { n }),
  juz: (n) => t('Juz {n}', { n }),
  hizb: (n) => t('Hizb {n}', { n }),
  ruku: (n) => t('Ruku {n}', { n }),
};

export const BROWSE_TITLE = {
  page: () => t('Pages'),
  juz: () => t('Juz'),
  hizb: () => t('Hizb'),
  ruku: () => t('Ruku'),
};

export const BROWSE_COUNT = {
  page: () => t('604 Pages'),
  juz: () => t('30 Juz'),
  hizb: () => t('60 Hizb'),
  ruku: () => t('556 Ruku'),
};

// "Al-Baqara 2:6–16", or "Al-Faatiha 1:1 – Al-Baqara 2:141" across surahs.
function span(surahs, from, to) {
  const name = (surahNo) => (surahs[surahNo - 1] && surahs[surahNo - 1].surahName) || t('Surah {n}', { n: surahNo });
  const start = `${name(from.surahNo)} ${from.surahNo}:${from.ayahNo}`;
  if (from.surahNo === to.surahNo) return from.ayahNo === to.ayahNo ? start : `${start}–${to.ayahNo}`;
  return `${start} – ${name(to.surahNo)} ${to.surahNo}:${to.ayahNo}`;
}

export default function BrowseList({ kind, surahs, term }) {
  const rows = useMemo(() => {
    const out = [];
    for (let n = 1; n <= count(kind); n += 1) {
      const from = startOf(kind, n);
      const to = endOf(kind, n);
      const where = span(surahs, from, to);
      out.push({
        n,
        where,
        juz: juzOf(from.surahNo, from.ayahNo),
        to: kind === 'page' ? `/quran/page/${n}` : `/surah/${from.surahNo}?ayah=${from.ayahNo}`,
        entry: searchable(where),
      });
    }
    return out;
  }, [kind, surahs]);

  const shown = useMemo(() => {
    const q = term.trim();
    if (!q) return rows;
    // A number goes straight to that part (and the ones starting with it).
    if (/^\d+$/.test(q)) return rows.filter((row) => String(row.n).startsWith(q));
    // A surah's name, spelled as the surah search allows ("yasin", "bakara"):
    // every part that touches that surah, kept in the Qur'an's order.
    return rows.filter((row) => searchScore(row.entry, q, { loose: true }) > 0);
  }, [rows, term]);

  const resume = kind === 'page' ? lastPage() : 0;

  return (
    <>
      {resume > 0 && !term.trim() && (
        <Link to={`/quran/page/${resume}`} className="browse-resume">
          <span className="material-symbols-rounded" aria-hidden="true">menu_book</span>
          <span>{t('Continue from page {n}', { n: resume })}</span>
          <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
        </Link>
      )}
      <div className="surah-grid">
        {shown.map((row) => (
          <Link key={row.n} to={row.to} className="surah-card surah-card--row">
            <span className="surah-card-number">{row.n}</span>
            <div className="surah-card-content">
              <p className="surah-name">{LABEL[kind](row.n)}</p>
              <p className="surah-meta">
                {kind === 'juz' ? row.where : <>{row.where} · {t('Juz {n}', { n: row.juz })}</>}
              </p>
            </div>
          </Link>
        ))}
      </div>
      {shown.length === 0 && <p className="post-empty">{tx('Nothing matches “{term}”.', { term })}</p>}
    </>
  );
}
