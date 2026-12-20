import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../hooks/useSession';
import { drawShareImage, canvasToBlob } from '../services/ayahImage';
import { canShareImages, shareImage, shareText } from '../services/share';
import { t } from '../i18n';

// Sharing one thing (an ayah, a hadith, a dua) as a picture or as text, with
// exactly the parts the reader picks: the Arabic and any of `parts` (its
// translations, transliteration, source...). Its link always goes with it:
// beside a picture as the message (the caption in WhatsApp), or at the end of
// the text. The last choices for each kind are remembered (`choiceKey`).
//
//   title     the sheet's title and the share's subject
//   heading   the small line over the picture's card
//   arabic    { text, font, end } or null; `end` follows the text (an ayah's ﴿n﴾)
//   parts     [{ id, label, text }]; a part with no label shows only its text
//   defaults  { arabic, parts: [ids] } for the first share of this kind
//   link, linkNote, fileName

function storedChoice(key) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || 'null');
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function remember(key, choice) {
  try { window.localStorage.setItem(key, JSON.stringify(choice)); } catch { /* not remembered */ }
}

export default function ShareSheet({
  title, heading, arabic, parts, defaults = {}, link, linkNote, fileName, choiceKey, onClose, onDone,
  // An ayah can also be posted in Hasanath: the Posts form opens with its
  // link, which shows there as the ayah's card.
  postText = '',
}) {
  const navigate = useNavigate();
  const { isLoggedIn } = useSession();
  const available = parts.filter((part) => part.text);
  const hasArabic = Boolean(arabic && arabic.text);
  const imagesWork = canShareImages();

  const [choice, setChoice] = useState(() => {
    const kept = storedChoice(choiceKey) || {};
    const known = new Set(available.map((part) => part.id));
    // (Ayah shares before this kept their translations as `editions`.)
    const keptList = kept.parts || kept.editions;
    const keptParts = Array.isArray(keptList) ? keptList.filter((id) => known.has(id)) : null;
    const firstParts = (defaults.parts || []).filter((id) => known.has(id));
    const wantsArabic = kept.arabic !== undefined ? kept.arabic !== false : defaults.arabic !== false;
    return {
      format: kept.format === 'text' || !imagesWork ? 'text' : 'image',
      arabic: wantsArabic,
      parts: keptParts && (keptParts.length || (wantsArabic && hasArabic))
        ? keptParts
        : firstParts.length ? firstParts : available.slice(0, 1).map((part) => part.id),
    };
  });
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef(null);
  const closeButton = useRef(null);

  const useArabic = hasArabic && choice.arabic;
  const chosen = available.filter((part) => choice.parts.includes(part.id));
  const nothing = !useArabic && chosen.length === 0;

  const text = [
    title,
    useArabic ? arabic.text : '',
    // A blank line between a translation's name and its text, so a long
    // message reads in clear blocks (WhatsApp shows it as sent).
    ...chosen.map((part) => (part.label ? `${part.label}\n\n${part.text}` : part.text)),
    link,
  ].filter(Boolean).join('\n\n');

  const update = (next) => {
    setChoice((current) => {
      const merged = { ...current, ...next };
      remember(choiceKey, merged);
      return merged;
    });
  };
  const togglePart = (id) => update({
    parts: choice.parts.includes(id) ? choice.parts.filter((x) => x !== id) : [...choice.parts, id],
  });

  // The picture, redrawn whenever what goes into it changes.
  useEffect(() => {
    if (choice.format !== 'image' || nothing) { setPreview(''); return undefined; }
    let cancelled = false;
    drawShareImage({
      heading,
      arabic: useArabic ? arabic.text : '',
      arabicFont: arabic && arabic.font,
      arabicEnd: (arabic && arabic.end) || '',
      parts: chosen.map((part) => ({ label: part.label, text: part.text })),
    }).then((canvas) => {
      if (cancelled) return;
      canvasRef.current = canvas;
      setPreview(canvas.toDataURL('image/png'));
    }).catch(() => { if (!cancelled) setPreview(''); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice.format, useArabic, choice.parts.join('|'), heading, link]);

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
          fileName,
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
            {hasArabic && (
              <button
                type="button"
                aria-pressed={choice.arabic}
                className={`share-part${choice.arabic ? ' is-on' : ''}`}
                onClick={() => update({ arabic: !choice.arabic })}
              >
                <span className="material-symbols-rounded" aria-hidden="true">{choice.arabic ? 'check' : 'add'}</span>
                {t('Arabic')}
              </button>
            )}
            {available.map((part) => {
              const on = choice.parts.includes(part.id);
              return (
                <button
                  key={part.id}
                  type="button"
                  aria-pressed={on}
                  className={`share-part${on ? ' is-on' : ''}`}
                  onClick={() => togglePart(part.id)}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">{on ? 'check' : 'add'}</span>
                  {part.chip || part.label}
                </button>
              );
            })}
          </div>

          <div className="share-preview">
            {nothing ? (
              <p className="share-note">{t('Choose at least one part to share.')}</p>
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
            {linkNote}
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
        {postText && isLoggedIn && (
          <button type="button" className="btn btn-outline share-post" onClick={() => {
            onClose();
            navigate(`/posts?compose=${encodeURIComponent(postText)}`);
          }}>
            <span className="material-symbols-rounded" aria-hidden="true">edit_note</span>
            {t('Post in Hasanath')}
          </button>
        )}
      </div>
    </>,
    document.body,
  );
}

// The props for sharing ayah `ayahNo` of a loaded surah (`data` as the surah
// page has it), with every translation the reader shows.
export function ayahShareProps(data, ayahNo, { kicker } = {}) {
  const index = ayahNo - 1;
  const reference = `${data.surahName} ${data.surahNo}:${ayahNo}`;
  const primary = (data.translations || []).find((e) => e.id === data.primaryTranslationId);
  return {
    title: kicker ? `${kicker} · ${reference}` : reference,
    heading: kicker ? `${kicker} · ${data.surahName} · ${data.surahNo}:${ayahNo}` : `${data.surahName} · ${data.surahNo}:${ayahNo}`,
    arabic: {
      text: (data.arabic || [])[index] || '',
      font: data.favoriteFont,
      end: ` ﴿${String(ayahNo).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d])}﴾`,
    },
    parts: (data.translations || []).map((e) => ({ id: e.id, label: e.label, text: (e.texts || [])[index] || '' })),
    defaults: { arabic: true, parts: primary ? [primary.id] : [] },
    // The short form (App.jsx AyahLink): opens that ayah on its own.
    link: `${window.location.origin}/surah/${data.surahNo}/${ayahNo}`,
    linkNote: t('The link to this ayah is always included.'),
    fileName: `hasanath-${data.surahNo}-${ayahNo}.png`,
    choiceKey: 'hasanath-share-ayah',
    postText: `${window.location.origin}/surah/${data.surahNo}/${ayahNo}`,
  };
}
