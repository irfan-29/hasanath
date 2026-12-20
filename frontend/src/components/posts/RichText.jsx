import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { quran } from '../../services/api';
import { t } from '../../i18n';

// A post's or a comment's words, with what in them can be followed: friends
// tagged with @username open their profile, and web links open. Only the
// names the server tagged are links (it tags friends only), so "@someone"
// written about a stranger stays plain text.

const PIECES = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"»”])|(@[a-z0-9._]{3,30})/gi;

export function RichText({ text, mentionNames = [], className = 'post-content', as: Tag = 'p' }) {
  const tagged = new Set((mentionNames || []).map((name) => String(name).toLowerCase()));
  const parts = [];
  let last = 0;
  const value = String(text || '');
  if (!value.trim()) return null;
  for (const match of value.matchAll(PIECES)) {
    const [whole, url, mention] = match;
    const at = match.index;
    if (mention) {
      const before = at > 0 ? value[at - 1] : '';
      const name = mention.slice(1).toLowerCase().replace(/\.+$/, '');
      if (/[A-Za-z0-9._@]/.test(before) || !tagged.has(name)) continue;
      parts.push(value.slice(last, at));
      parts.push(<Link key={at} className="post-mention" to={`/u/${name}`}>@{name}</Link>);
      last = at + 1 + name.length;
      continue;
    }
    parts.push(value.slice(last, at));
    parts.push(
      <a key={at} className="post-link" href={url} target="_blank" rel="noopener noreferrer nofollow">
        {url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48)}{url.length > 60 ? '…' : ''}
      </a>,
    );
    last = at + whole.length;
  }
  parts.push(value.slice(last));
  return <Tag className={className} dir="auto">{parts}</Tag>;
}

// The first link to an ayah in the text (a Hasanath reader link, from this
// site or hasanath.app): /surah/94/6, or /surah/94?ayah=6.
export function ayahLinkIn(text) {
  const match = String(text || '').match(/https?:\/\/(?:www\.)?(?:hasanath\.app|[a-z0-9.-]*hasanath[a-z0-9.-]*|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)\/surah\/(\d{1,3})(?:\/(\d{1,3})|\?(?:[^\s#]*&)?ayah=(\d{1,3}))/i);
  if (!match) return null;
  const surahNo = Number(match[1]);
  const ayahNo = Number(match[2] || match[3]);
  if (!(surahNo >= 1 && surahNo <= 114 && ayahNo >= 1)) return null;
  return { surahNo, ayahNo };
}

// The words without the ayah link, when its card is shown: the card opens
// the reader already, so the bare address would only repeat it.
export function withoutAyahLink(text) {
  return String(text || '')
    .split(/(\s+)/)
    .filter((token) => !/hasanath[^\s]*\/surah\/\d|^\S*:\/\/[^\s]*\/surah\/\d/i.test(token))
    .join('')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

const AYAH_CACHE = new Map();

// The ayah a post links to, as a small card: its Arabic and the reader's own
// primary translation, opening the reader there.
export function AyahPreview({ surahNo, ayahNo }) {
  const key = `${surahNo}:${ayahNo}`;
  const [ayah, setAyah] = useState(() => AYAH_CACHE.get(key) || null);
  useEffect(() => {
    if (AYAH_CACHE.has(key)) { setAyah(AYAH_CACHE.get(key)); return undefined; }
    let alive = true;
    quran.ayah(surahNo, ayahNo)
      .then((data) => { AYAH_CACHE.set(key, data); if (alive) setAyah(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, [key, surahNo, ayahNo]);
  if (!ayah) return null;
  return (
    <Link className="post-ayah-card" to={`/surah/${surahNo}/${ayahNo}`}>
      <span className="post-ayah-kicker">{ayah.surahName} {surahNo}:{ayahNo}</span>
      <span className="post-ayah-arabic" dir="rtl" lang="ar"
            style={ayah.favoriteFont ? { fontFamily: `'${ayah.favoriteFont}', serif` } : undefined}>{ayah.arabicText}</span>
      {ayah.translationText && <span className="post-ayah-translation" dir="auto">{ayah.translationText}</span>}
      <span className="post-ayah-open">
        {t('Open in the Quran')}
        <span className="material-symbols-rounded" aria-hidden="true">chevron_right</span>
      </span>
    </Link>
  );
}
