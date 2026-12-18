import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { drawAyahImage, canvasToBlob } from '../../services/ayahImage';
import { canShareImages, shareImage, shareText } from '../../services/share';
import { t } from '../../i18n';

// Sharing one ayah: as a picture or as text, with exactly the parts the reader
// picks (the Arabic, and any of their translations). The link to the ayah is
// always part of it. The last choices are remembered for next time.

const CHOICE_KEY = 'hasanath-share-ayah';

function storedChoice() {
  try {
    const value = JSON.parse(window.localStorage.getItem(CHOICE_KEY) || 'null');
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function remember(choice) {
  try { window.localStorage.setItem(CHOICE_KEY, JSON.stringify(choice)); } catch { /* not remembered */ }
}

export default function ShareSheet({ data, ayahNo, onClose, onDone }) {
  const index = ayahNo - 1;
  const editions = (data.translations || []).filter((edition) => edition.texts && edition.texts[index]);
  const imagesWork = canShareImages();

  // First time: a picture, with the Arabic and the primary translation.
  const [choice, setChoice] = useState(() => {
    const kept = storedChoice() || {};
    const known = new Set(editions.map((e) => e.id));
    const keptEditions = Array.isArray(kept.editions) ? kept.editions.filter((id) => known.has(id)) : null;
    const primary = editions.find((e) => e.id === data.primaryTranslationId) || editions[0];
    return {
      format: kept.format === 'text' || !imagesWork ? 'text' : 'image',
      arabic: kept.arabic !== false,
      editions: keptEditions && (keptEditions.length || kept.arabic !== false) ? keptEditions : primary ? [primary.id] : [],
    };
  });
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef(null);
  const closeButton = useRef(null);

  const link = `${window.location.origin}/surah/${data.surahNo}?ayah=${ayahNo}&view=single`;
  const title = `${data.surahName} ${data.surahNo}:${ayahNo}`;
  const chosenEditions = editions.filter((e) => choice.editions.includes(e.id));
  const nothing = !choice.arabic && chosenEditions.length === 0;

  const text = [
    title,
    choice.arabic ? data.arabic[index] : '',
    ...chosenEditions.map((e) => `${e.label}\n${e.texts[index]}`),
    link,
  ].filter(Boolean).join('\n\n');

  const update = (next) => {
    setChoice((current) => {
      const merged = { ...current, ...next };
      remember(merged);
      return merged;
    });
  };
  const toggleEdition = (id) => update({
    editions: choice.editions.includes(id) ? choice.editions.filter((x) => x !== id) : [...choice.editions, id],
  });

  // The picture, redrawn whenever what goes into it changes.
  useEffect(() => {
    if (choice.format !== 'image' || nothing) { setPreview(''); return undefined; }
    let cancelled = false;
    drawAyahImage({
      surahName: data.surahName,
      surahNo: data.surahNo,
      ayahNo,
      arabic: choice.arabic ? data.arabic[index] : '',
      arabicFont: data.favoriteFont,
      parts: chosenEditions.map((e) => ({ label: e.label, text: e.texts[index] })),
    }).then((canvas) => {
      if (cancelled) return;
      canvasRef.current = canvas;
      setPreview(canvas.toDataURL('image/png'));
    }).catch(() => { if (!cancelled) setPreview(''); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice.format, choice.arabic, choice.editions.join('|'), ayahNo, data.surahNo]);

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

  async function send() {
    if (nothing || busy) return;
    setBusy(true);
    try {
      let status;
      if (choice.format === 'image') {
        if (!canvasRef.current) return;
        const blob = await canvasToBlob(canvasRef.current);
        status = await shareImage({
          blob,
          fileName: `hasanath-${data.surahNo}-${ayahNo}.png`,
          title,
          // With a picture the words are in it; the message carries the link.
          text: `${title}\n${link}`,
        });
      } else {
        status = await shareText({ title, text });
      }
      if (status !== 'cancelled') {
        onDone(status);
        onClose();
      }
    } catch {
      onDone('failed');
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="bottom-sheet share-sheet" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            <span className="sheet-kicker">{t('Share')}</span>
            <h2 className="sheet-title" id="share-title">{title}</h2>
          </div>
          <button ref={closeButton} type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>

        <div className="share-body">
          <div className="share-format" role="radiogroup" aria-label={t('Share as')}>
            {[
              { id: 'image', icon: 'collections', label: t('Image') },
              { id: 'text', icon: 'format_quote', label: t('Text') },
            ].map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={choice.format === option.id}
                className={`share-format-option${choice.format === option.id ? ' is-active' : ''}`}
                disabled={option.id === 'image' && !imagesWork}
                onClick={() => update({ format: option.id })}
              >
                <span className="material-symbols-rounded" aria-hidden="true">{option.icon}</span>
                {option.label}
              </button>
            ))}
          </div>
          {!imagesWork && <p className="share-note">{t('Update the Hasanath app to share pictures.')}</p>}

          <p className="share-label">{t('Include')}</p>
          <div className="share-parts">
            <button
              type="button"
              aria-pressed={choice.arabic}
              className={`share-part${choice.arabic ? ' is-on' : ''}`}
              onClick={() => update({ arabic: !choice.arabic })}
            >
              <span className="material-symbols-rounded" aria-hidden="true">{choice.arabic ? 'check' : 'add'}</span>
              {t('Arabic')}
            </button>
            {editions.map((edition) => {
              const on = choice.editions.includes(edition.id);
              return (
                <button
                  key={edition.id}
                  type="button"
                  aria-pressed={on}
                  className={`share-part${on ? ' is-on' : ''}`}
                  onClick={() => toggleEdition(edition.id)}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">{on ? 'check' : 'add'}</span>
                  {edition.label}
                </button>
              );
            })}
          </div>

          <div className="share-preview">
            {nothing ? (
              <p className="share-note">{t('Choose at least one: the Arabic or a translation.')}</p>
            ) : choice.format === 'image' ? (
              preview
                ? <img src={preview} alt={t('Preview of the picture to share')} />
                : <div className="tafsir-loading"><span className="audio-spinner" aria-hidden="true" />{t('Drawing the picture…')}</div>
            ) : (
              <p className="share-text" dir="auto">{text}</p>
            )}
          </div>
          <p className="share-note">
            <span className="material-symbols-rounded" aria-hidden="true">link</span>
            {t('The link to this ayah is always included.')}
          </p>
        </div>

        <button
          type="button"
          className="btn btn-primary share-send"
          disabled={nothing || busy || (choice.format === 'image' && !preview)}
          onClick={send}
        >
          <span className="material-symbols-rounded" aria-hidden="true">share</span>
          {choice.format === 'image' ? t('Share picture') : t('Share text')}
        </button>
      </div>
    </>,
    document.body,
  );
}
