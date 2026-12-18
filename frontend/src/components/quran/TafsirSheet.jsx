import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { chooseTafsir, chosenTafsir, editions, explain, knownEdition, labelOf, sortEditions, storedEditions } from '../../services/tafsir';
import { t, dirIcon } from '../../i18n';

// The explanation of one ayah, in a sheet that rises from the bottom of the
// screen over the reader.
//
// The edition can be changed right here (and the choice is kept), and the
// arrows step to the ayah before or after without closing, so a passage can be
// read through. When an ayah is explained together with earlier ones, the
// sheet says which ayah the explanation is filed under.

const LANG_CODE = { arabic: 'ar', urdu: 'ur', tamil: 'ta', english: 'en', persian: 'fa', pashto: 'ps', kurdish: 'ku', uighur: 'ug' };

export default function TafsirSheet({ surahNo, surahName, ayahNo, totalAyah, onMove, onClose }) {
  const [slug, setSlug] = useState(chosenTafsir);
  const [list, setList] = useState([]);
  const [state, setState] = useState({ loading: true, text: '', fromAyah: ayahNo, failed: false });
  const [attempt, setAttempt] = useState(0);
  // Choosing an edition happens inside the sheet: the explanation gives way
  // to the list of editions, grouped by language, until one is picked.
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  // Editions kept on this phone (Settings > Downloads).
  const [stored, setStored] = useState([]);
  const body = useRef(null);
  const closeButton = useRef(null);

  useEffect(() => {
    editions().then((all) => setList(sortEditions(all))).catch(() => {});
    storedEditions().then(setStored).catch(() => {});
  }, []);

  // A fresh list each time it opens: from the top, with no search left over.
  useEffect(() => {
    if (!picking) return;
    setQuery('');
    if (body.current) body.current.scrollTop = 0;
  }, [picking]);

  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, loading: true, failed: false }));
    explain(surahNo, ayahNo, slug)
      .then((answer) => {
        if (cancelled) return;
        setState({ loading: false, text: answer.text, fromAyah: answer.fromAyah, failed: false });
        if (body.current) body.current.scrollTop = 0;
      })
      .catch(() => { if (!cancelled) setState({ loading: false, text: '', fromAyah: ayahNo, failed: true }); });
    return () => { cancelled = true; };
  }, [surahNo, ayahNo, slug, attempt]);

  // Escape closes; the page under the sheet does not scroll with it.
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (closeButton.current) closeButton.current.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const edition = knownEdition(slug);
  // The search matches the name, the author or the language, ignoring case
  // and accents ("tafsir" finds "Tafsîr").
  const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = plain(query).split(/\s+/).filter(Boolean);
  const matches = (e) => {
    const hay = plain(`${e.name} ${e.author} ${e.language}`);
    return words.every((w) => hay.includes(w));
  };
  const groups = [];
  for (const e of (list.length ? list : [edition].filter(Boolean)).filter(matches)) {
    const last = groups[groups.length - 1];
    if (last && last.language === e.language) last.items.push(e);
    else groups.push({ language: e.language, items: [e] });
  }
  const pick = (value) => {
    setPicking(false);
    if (value !== slug) { setSlug(value); chooseTafsir(value); }
  };
  const lang = LANG_CODE[edition && edition.language] || undefined;
  const sourceHost = (() => {
    try { return edition && edition.source ? new URL(edition.source).host : ''; } catch { return ''; }
  })();

  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="bottom-sheet tafsir-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            <span className="sheet-kicker">{t('Tafsir')}</span>
            <h2 className="sheet-title" id="sheet-title">{surahName} {surahNo}:{ayahNo}</h2>
          </div>
          <button ref={closeButton} type="button" className="sheet-close" aria-label={t('Close tafsir')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>

        {/* The edition, as a quiet chip like the reader's other choices. */}
        <button
          type="button"
          className={`tafsir-edition${picking ? ' is-open' : ''}`}
          aria-expanded={picking}
          aria-label={t('Tafsir edition')}
          onClick={() => setPicking((open) => !open)}
        >
          <span className="tafsir-edition-name">{labelOf(edition)}</span>
          <span className="material-symbols-rounded" aria-hidden="true">expand_more</span>
        </button>

        {picking && (
          <label className="tafsir-search">
            <span className="material-symbols-rounded" aria-hidden="true">search</span>
            <input
              type="search"
              value={query}
              onChange={(event) => { setQuery(event.target.value); if (body.current) body.current.scrollTop = 0; }}
              placeholder={t('Search by name, scholar or language')}
              aria-label={t('Search tafsir')}
              enterKeyHint="search"
            />
          </label>
        )}

        <div className={`tafsir-body${picking ? ' is-picking' : ''}`} ref={body} aria-live="polite" aria-busy={!picking && state.loading}>
          {picking && !groups.length ? (
            <p className="tafsir-picker-none">
              <span className="material-symbols-rounded" aria-hidden="true">search_off</span>
              {t('No tafsir matches “{q}”.', { q: query.trim() })}
            </p>
          ) : picking ? (
            <div className="tafsir-picker" role="listbox" aria-label={t('Tafsir edition')}>
              {groups.map((group) => (
                <div className="tafsir-picker-group" key={group.language}>
                  <p className="tafsir-picker-language">{group.language || t('Other')}</p>
                  {group.items.map((e) => (
                    <button
                      key={e.slug}
                      type="button"
                      role="option"
                      aria-selected={e.slug === slug}
                      className={`tafsir-picker-option${e.slug === slug ? ' is-selected' : ''}`}
                      onClick={() => pick(e.slug)}
                    >
                      <span className="tafsir-picker-text">
                        <strong>{e.name}</strong>
                        {e.author && <small>{e.author}</small>}
                      </span>
                      {stored.includes(e.slug) && (
                        <span className="tafsir-picker-saved">{t('Downloaded')}</span>
                      )}
                      {e.slug === slug && <span className="material-symbols-rounded" aria-hidden="true">check</span>}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ) : state.loading ? (
            <div className="tafsir-loading"><span className="audio-spinner" aria-hidden="true" />{t('Loading the tafsir…')}</div>
          ) : state.failed ? (
            <div className="tafsir-empty">
              <p>{t('The tafsir could not be loaded. Check the connection, or download this tafsir in Settings > Downloads to read it offline.')}</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setAttempt((n) => n + 1)}>{t('Try again')}</button>
            </div>
          ) : !state.text ? (
            <p className="tafsir-empty">{t('This tafsir has no explanation for this ayah.')}</p>
          ) : (
            <>
              {state.fromAyah !== ayahNo && (
                <p className="tafsir-together">
                  <span className="material-symbols-rounded" aria-hidden="true">info</span>
                  {t('Explained together with ayah {n}.', { n: state.fromAyah })}
                </p>
              )}
              <p className="tafsir-text" dir="auto" lang={lang}>{state.text}</p>
            </>
          )}
        </div>

        <div className="tafsir-foot">
          <button type="button" className="tafsir-step" disabled={ayahNo <= 1} onClick={() => onMove(ayahNo - 1)}
                  aria-label={t('Tafsir of ayah {n}', { n: ayahNo - 1 })}>
            <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
            {ayahNo > 1 ? `${surahNo}:${ayahNo - 1}` : ''}
          </button>
          <p className="tafsir-source">
            {edition && edition.author ? `${edition.author}` : ''}
            {sourceHost ? ` · ${sourceHost}` : ''}
            {' · '}
            {/* Either way it leads to the tafsir in Settings > Downloads. */}
            {stored.includes(slug) ? (
              <Link className="tafsir-saved" to="/settings/downloads#tafsir" onClick={onClose}>
                <span className="material-symbols-rounded" aria-hidden="true">check_circle</span>
                {t('Downloaded')}
              </Link>
            ) : (
              <Link to="/settings/downloads#tafsir" onClick={onClose}>{t('Read offline')}</Link>
            )}
          </p>
          <button type="button" className="tafsir-step is-next" disabled={ayahNo >= totalAyah} onClick={() => onMove(ayahNo + 1)}
                  aria-label={t('Tafsir of ayah {n}', { n: ayahNo + 1 })}>
            {ayahNo < totalAyah ? `${surahNo}:${ayahNo + 1}` : ''}
            <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
