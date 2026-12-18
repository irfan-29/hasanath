import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';

// Choosing one of a list, in a sheet from the bottom of the screen: the
// choices in one soft panel with thin lines between them, the chosen one
// tinted with a tick, optional headings that stay at the top while their
// choices scroll under them, and a search when the list is long. The same
// look as the tafsir edition list.
//
//   options   [{ value, label, short?, detail?, group? }]; `group` starts a
//             heading; `short` replaces the label in the row (the heading
//             already says the language)
//   renderOption(option, selected)  optional, for richer rows (a font sample)
//   note      shown while there are no options yet (loading, or an error)

const SEARCH_FROM = 9;

const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export default function PickerSheet({ title, kicker, options, value, onPick, onClose, renderOption, note }) {
  const [query, setQuery] = useState('');
  const closeButton = useRef(null);
  const list = useRef(null);
  const searchable = options.length >= SEARCH_FROM;

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (closeButton.current) closeButton.current.focus({ preventScroll: true });
    // The current choice in view, a little below the top.
    const box = list.current;
    const chosen = box && box.querySelector('.sheet-option.is-selected');
    if (chosen) {
      const below = chosen.getBoundingClientRect().top - box.getBoundingClientRect().top;
      box.scrollTop = Math.max(0, box.scrollTop + below - 72);
    }
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const words = plain(query).split(/\s+/).filter(Boolean);
  const shown = options.filter((option) => {
    if (!words.length) return true;
    const hay = plain(`${option.label} ${option.short || ''} ${option.detail || ''} ${option.group || ''}`);
    return words.every((w) => hay.includes(w));
  });
  const groups = [];
  for (const option of shown) {
    const last = groups[groups.length - 1];
    if (last && last.name === (option.group || '')) last.items.push(option);
    else groups.push({ name: option.group || '', items: [option] });
  }

  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="bottom-sheet picker-sheet" role="dialog" aria-modal="true" aria-labelledby="picker-title">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            {kicker && <span className="sheet-kicker">{kicker}</span>}
            <h2 className="sheet-title" id="picker-title">{title}</h2>
          </div>
          <button ref={closeButton} type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>

        {searchable && (
          <label className="tafsir-search">
            <span className="material-symbols-rounded" aria-hidden="true">search</span>
            <input
              type="search"
              value={query}
              onChange={(event) => { setQuery(event.target.value); if (list.current) list.current.scrollTop = 0; }}
              placeholder={t('Search')}
              aria-label={t('Search')}
              enterKeyHint="search"
            />
          </label>
        )}

        <div className="sheet-list" ref={list} role="listbox" aria-labelledby="picker-title">
          {groups.length === 0 && words.length === 0 && note && (
            <p className="tafsir-picker-none">{note}</p>
          )}
          {groups.length === 0 && words.length > 0 && (
            <p className="tafsir-picker-none">
              <span className="material-symbols-rounded" aria-hidden="true">search_off</span>
              {t('Nothing matches “{q}”.', { q: query.trim() })}
            </p>
          )}
          {groups.map((group) => (
            <div className="sheet-list-group" key={group.name || '-'}>
              {group.name && <p className="sheet-list-heading">{group.name}</p>}
              {group.items.map((option) => {
                const selected = String(option.value) === String(value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`sheet-option${selected ? ' is-selected' : ''}`}
                    onClick={() => { onPick(option.value); onClose(); }}
                  >
                    {renderOption ? renderOption(option, selected) : (
                      <span className="sheet-option-text">
                        <strong>{option.short || option.label}</strong>
                        {option.detail && <small>{option.detail}</small>}
                      </span>
                    )}
                    {selected && <span className="material-symbols-rounded" aria-hidden="true">check</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </>,
    document.body,
  );
}
