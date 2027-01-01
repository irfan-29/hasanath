import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { displayAuthor } from '../services/offline/downloads';
import { LANGUAGE_PREVIEW, RTL_LANGUAGES } from '../services/editionLanguages';
import { dirIcon, t } from '../i18n';

// Every translation of the Qur'an the app can show, in a sheet from the
// bottom of the screen: first the languages, then one language's
// translations, each with its first ayah as a sample. Several can be chosen,
// so the sheet stays open until it is closed. The look is the app's list
// sheet (PickerSheet, the tafsir list).
//
//   groups     { language: [{ name, author, direction }] } as /api/editions
//              gives them; null while loading, false when it could not load
//   chosen     the reader's translations, as "id:language:author"
//   samples    { editionId: its first ayah }
//   onToggle(value)        add or remove one
//   onNeedSamples(ids)     these are about to be shown

const idOf = (value) => String(value || '').split(':')[0];

// Forgiving about case, accents and punctuation. Vowel signs are kept, or a
// word in Tamil or Hindi would fall apart into its consonants.
const fold = (text) => String(text || '')
  .toLowerCase()
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
  .trim();

// A short search must start a word ("tam" is Tamil, not every name with those
// letters in it); a longer one may sit inside a run-together name ("hameed"
// in "Abdulhameed").
function matches(query, text) {
  const compact = query.replace(/\s+/g, '');
  const hay = fold(text);
  if (!compact || !hay) return false;
  if (hay.split(' ').some((word) => word.startsWith(compact))) return true;
  return compact.length >= 4 && hay.replace(/\s+/g, '').includes(compact);
}

// A language's translations in its own script first, then the ones written
// in Latin letters (the API marks those -la, and -lad with accents).
const scriptRank = (name) => (/-lad$/.test(name) ? 2 : /-la$/.test(name) ? 1 : 0);
function inOrder(rows) {
  return [...rows].sort((a, b) => scriptRank(a.name) - scriptRank(b.name)
    || String(a.author).localeCompare(String(b.author)));
}

const MOST_RESULTS = 60;

export default function TranslationSheet({ groups, chosen, samples, onToggle, onNeedSamples, onClose }) {
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const closeButton = useRef(null);
  const list = useRef(null);
  const chosenIds = useMemo(() => new Set((chosen || []).map(idOf)), [chosen]);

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

  // The languages: the ones the reader already reads in first, then by name.
  const languages = useMemo(() => {
    if (!groups) return [];
    return Object.keys(groups)
      .map((name) => ({
        name,
        own: LANGUAGE_PREVIEW[name] && LANGUAGE_PREVIEW[name] !== name ? LANGUAGE_PREVIEW[name] : '',
        count: (groups[name] || []).filter((row) => chosenIds.has(row.name)).length,
      }))
      .sort((a, b) => (b.count > 0) - (a.count > 0) || a.name.localeCompare(b.name));
    // The order is settled when the sheet opens; it must not jump as
    // translations are chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);
  const counts = useMemo(() => {
    const map = {};
    if (groups) {
      for (const name of Object.keys(groups)) {
        map[name] = (groups[name] || []).filter((row) => chosenIds.has(row.name)).length;
      }
    }
    return map;
  }, [groups, chosenIds]);

  const q = fold(query);
  const shownLanguages = useMemo(() => (
    q ? languages.filter((entry) => matches(q, entry.name) || matches(q, entry.own)) : languages
  ), [languages, q]);
  // A search for a translator's name: their translations, whatever the language.
  const shownAuthors = useMemo(() => {
    if (!q || !groups) return [];
    const named = new Set(shownLanguages.map((entry) => entry.name));
    const found = [];
    for (const name of Object.keys(groups).sort()) {
      if (named.has(name)) continue;
      for (const row of inOrder(groups[name] || [])) {
        if (matches(q, row.author)) found.push({ ...row, language: name });
        if (found.length >= MOST_RESULTS) return found;
      }
    }
    return found;
  }, [groups, q, shownLanguages]);

  const rows = useMemo(() => (
    language && groups ? inOrder(groups[language] || []).map((row) => ({ ...row, language })) : []
  ), [groups, language]);

  // Samples for what is on show: one language's translations, or the ones a
  // search found.
  const showing = language ? rows : shownAuthors;
  const needed = showing.map((row) => row.name).filter((name) => !(name in samples)).join(',');
  useEffect(() => {
    if (needed) onNeedSamples(needed.split(','));
  }, [needed, onNeedSamples]);

  const toTop = () => { if (list.current) list.current.scrollTop = 0; };
  const open = (name) => { setLanguage(name); setQuery(''); toTop(); };
  const back = () => { setLanguage(''); toTop(); };

  const editionRow = (row, withLanguage) => {
    const on = chosenIds.has(row.name);
    const sample = samples[row.name] || '';
    return (
      <button
        key={row.name}
        type="button"
        role="option"
        aria-selected={on}
        className={`sheet-option${on ? ' is-selected' : ''}`}
        onClick={() => onToggle(`${row.name}:${row.language}:${row.author}`)}
      >
        <span className="sheet-option-text">
          <strong>{displayAuthor(row.author)}</strong>
          {withLanguage && <small>{row.language}</small>}
          {sample && <small className="translation-sample" dir={row.direction === 'rtl' ? 'rtl' : 'ltr'}>{sample}</small>}
        </span>
        <span className="material-symbols-rounded" aria-hidden="true">{on ? 'check_circle' : 'radio_button_unchecked'}</span>
      </button>
    );
  };

  const own = language && LANGUAGE_PREVIEW[language] && LANGUAGE_PREVIEW[language] !== language ? LANGUAGE_PREVIEW[language] : '';

  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="bottom-sheet picker-sheet translation-sheet" role="dialog" aria-modal="true" aria-labelledby="translation-sheet-title">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          {language && (
            <button type="button" className="sheet-close sheet-back" aria-label={t('Back')} onClick={back}>
              <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_back')}</span>
            </button>
          )}
          <div className="sheet-heading">
            <h2 className="sheet-title" id="translation-sheet-title">
              {language || t('Translation Editions')}
              {own && <span className="translation-own" dir={RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr'}>{own}</span>}
            </h2>
          </div>
          <button ref={closeButton} type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>

        {!language && (
          <label className="tafsir-search">
            <span className="material-symbols-rounded" aria-hidden="true">search</span>
            <input
              type="search"
              value={query}
              onChange={(event) => { setQuery(event.target.value); toTop(); }}
              placeholder={t('Search language or author...')}
              aria-label={t('Search language or author...')}
              enterKeyHint="search"
            />
          </label>
        )}

        <div className="sheet-list" ref={list} role="listbox" aria-multiselectable="true" aria-labelledby="translation-sheet-title">
          {groups === null && <p className="tafsir-picker-none">{t('Loading all languages…')}</p>}
          {groups === false && <p className="tafsir-picker-none">{t('Could not load editions.')}</p>}
          {groups && !language && q && shownLanguages.length === 0 && shownAuthors.length === 0 && (
            <p className="tafsir-picker-none">
              <span className="material-symbols-rounded" aria-hidden="true">search_off</span>
              {t('No editions match that search.')}
            </p>
          )}

          {!language && shownLanguages.length > 0 && (
            <div className="sheet-list-group">
              {shownLanguages.map((entry) => (
                <button key={entry.name} type="button" className="sheet-option translation-language" onClick={() => open(entry.name)}>
                  <span className="sheet-option-text">
                    <strong>{entry.name}</strong>
                  </span>
                  {entry.own && (
                    <span className="translation-own" dir={RTL_LANGUAGES.has(entry.name) ? 'rtl' : 'ltr'}>{entry.own}</span>
                  )}
                  {counts[entry.name] > 0 && (
                    <span className="material-symbols-rounded translation-has" aria-hidden="true">check_circle</span>
                  )}
                  <span className="material-symbols-rounded translation-go" aria-hidden="true">{dirIcon('chevron_right')}</span>
                </button>
              ))}
            </div>
          )}
          {!language && shownAuthors.length > 0 && (
            <div className="sheet-list-group">
              {shownAuthors.map((row) => editionRow(row, true))}
            </div>
          )}
          {language && rows.length > 0 && (
            <div className="sheet-list-group">
              {rows.map((row) => editionRow(row, false))}
            </div>
          )}
        </div>

        <div className="translation-sheet-foot">
          <button type="button" className="btn btn-primary" onClick={onClose}>{t('Done')}</button>
        </div>
      </div>
    </>,
    document.body,
  );
}
