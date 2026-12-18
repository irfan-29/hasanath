import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import FormSelect from '../FormSelect';
import { chooseTafsir, chosenTafsir, editions, explain, knownEdition, labelOf, sortEditions } from '../../services/tafsir';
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
  const body = useRef(null);
  const closeButton = useRef(null);

  useEffect(() => {
    editions().then((all) => setList(sortEditions(all))).catch(() => {});
  }, []);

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
  const options = (list.length ? list : [edition].filter(Boolean)).map((e) => ({ value: e.slug, label: labelOf(e) }));
  const lang = LANG_CODE[edition && edition.language] || undefined;
  const sourceHost = (() => {
    try { return edition && edition.source ? new URL(edition.source).host : ''; } catch { return ''; }
  })();

  return createPortal(
    <>
      <div className="tafsir-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="tafsir-sheet" role="dialog" aria-modal="true" aria-labelledby="tafsir-title">
        <div className="tafsir-grip" aria-hidden="true" />
        <div className="tafsir-head">
          <div className="tafsir-heading">
            <span className="tafsir-kicker">{t('Tafsir')}</span>
            <h2 className="tafsir-title" id="tafsir-title">{surahName} {surahNo}:{ayahNo}</h2>
          </div>
          <button ref={closeButton} type="button" className="tafsir-close" aria-label={t('Close tafsir')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>

        <FormSelect
          compact
          className="tafsir-edition"
          ariaLabel={t('Tafsir edition')}
          value={slug}
          options={options}
          onChange={(value) => { setSlug(value); chooseTafsir(value); }}
        />

        <div className="tafsir-body" ref={body} aria-live="polite" aria-busy={state.loading}>
          {state.loading ? (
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
            <Link to="/settings/downloads" onClick={onClose}>{t('Read offline')}</Link>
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
