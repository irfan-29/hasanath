import { useEffect, useMemo, useState } from 'react';
import { searchable, searchList } from '../../services/searchText';
import { quran } from '../../services/api';
import { prefs } from '../../services/offline/quran';
import { audioJob, downloadAudio, removeAudio, storedAudio } from '../../services/offline/downloads';
import { useDownloads, useStoredVersion, percentOf } from '../../hooks/useDownloads';
import { useConfirm } from '../ConfirmProvider';
import { t, tx } from '../../i18n';

// Class names mirror views/quran-audio.ejs.
//
// The reciter is no longer chosen here: the player's own reciter button is the
// one place to change voice, and it applies to every surah started from this
// list because the server answers with the saved preference.
export default function AudioTab({ surahs, onPlaySurah }) {
  const [term, setTerm] = useState('');
  const [loading, setLoading] = useState(null);
  const [status, setStatus] = useState('');

  // "Make available offline": each surah's recitation, in the reader's chosen
  // voice, can be kept on the phone and then plays with no connection.
  const ask = useConfirm();
  const jobs = useDownloads();
  const version = useStoredVersion();
  const [saved, setSaved] = useState(() => new Map());
  const [reciterId, setReciterId] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([storedAudio(), prefs()]).then(([list, p]) => {
      if (cancelled) return;
      setSaved(new Map(list.map((a) => [`${a.reciterId}:${a.surahNo}`, a])));
      setReciterId(String(p.reciterId || ''));
    });
    return () => { cancelled = true; };
  }, [version]);

  async function toggleOffline(no, name) {
    setStatus('');
    const voice = reciterId || '1';
    const key = `${voice}:${no}`;
    if (saved.has(key)) {
      const ok = await ask({
        title: t('Remove {name} from this phone?', { name }),
        message: t('The recitation will need a connection again. You can download it again at any time.'),
        confirmLabel: t('Remove'),
        danger: true,
      });
      if (ok) await removeAudio(voice, no);
      return;
    }
    try {
      // The server says where the reader's chosen voice for this surah lives;
      // the recording itself downloads straight from there.
      const track = await quran.audio(no, reciterId || undefined);
      if (track.offline) return;
      await downloadAudio({ url: track.url, surahNo: no, surahName: track.surahName || name, reciter: track.reciter, reciterId: String(track.reciterId || voice) });
    } catch {
      setStatus(t('Connect to the internet to download this recitation.'));
    }
  }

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

  async function play(no) {
    setLoading(no);
    setStatus('');
    try {
      await onPlaySurah(no);
    } catch (err) {
      setStatus(t('Could not load that audio. Please try again.'));
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="quran-tab-panel" data-tab-panel="audio">
      <div className="container1 is-flat">
        <div className="card-header">
          <h3>{t('Play')}</h3>
          <span className="badge badge-primary">{t('114 Surahs')}</span>
        </div>
        <div className="surah-search-wrapper">
          <input
            type="text"
            className="surah-search-input"
            placeholder={t('Search surah to play')}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </div>
        <div className="surah-list">
          {filtered.map((surah) => {
            const no = surahs.indexOf(surah) + 1;
            const voice = reciterId || '1';
            const job = jobs.find((j) => j.id === audioJob(voice, no));
            const downloading = job && job.status === 'running';
            const isSaved = saved.has(`${voice}:${no}`);
            const pct = downloading ? percentOf(job) : null;
            return (
              <div key={no} className="audio-surah-row">
                <button
                  type="button"
                  className="surah-option audio-surah-option"
                  disabled={loading === no}
                  onClick={() => play(no)}
                >
                  <span>{no}. {surah.surahName}</span>
                  <span className="material-symbols-rounded audio-option-icon">
                    {loading === no ? 'hourglass_top' : 'play_circle'}
                  </span>
                </button>
                <button
                  type="button"
                  className={`audio-offline-btn${isSaved ? ' is-saved' : ''}${downloading ? ' is-downloading' : ''}`}
                  onClick={() => toggleOffline(no, surah.surahName)}
                  disabled={downloading}
                  aria-label={isSaved ? t('{surahName} is available offline. Remove it', { surahName: surah.surahName }) : t('Make {surahName} available offline', { surahName: surah.surahName })}
                  title={isSaved ? t('Available offline') : t('Make available offline')}
                >
                  {downloading ? (
                    <span className="audio-offline-pct">{pct === null ? '…' : `${pct}%`}</span>
                  ) : (
                    <span className="material-symbols-rounded" aria-hidden="true">{isSaved ? 'check_circle' : 'download'}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        {filtered.length === 0 && <p className="post-empty">{tx('No surah matches “{term}”.', {
  term: term,
})}</p>}
        {status && <p className="tg-hint">{status}</p>}
      </div>
    </div>
  );
}
