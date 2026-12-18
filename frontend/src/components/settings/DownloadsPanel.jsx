import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { hadiths as hadithApi } from '../../services/api';
import {
  QURAN_JOB, downloadQuranText, removeQuranText, quranTextStatus,
  translationJob, downloadTranslation, removeTranslation, storedTranslationIds, parseEditionValue,
  hadithJob, downloadHadith, removeHadith, storedHadith,
  storedAudio, removeAudio,
  tafsirJob, downloadTafsir, removeTafsir, storedTafsir,
} from '../../services/offline/downloads';
import { chosenTafsir, knownEdition, labelOf, editions as tafsirEditions } from '../../services/tafsir';
import { usage } from '../../services/offline/db';
import { useDownloads, useStoredVersion, percentOf } from '../../hooks/useDownloads';
import { useConfirm } from '../ConfirmProvider';
import { scrollToTarget } from '../../utils/scrollToTarget';
import { t, tx } from '../../i18n';

// Settings > Downloads: what is kept on this phone for reading and listening
// without a connection. Everything here is the reader's choice except the
// duas, which are small and kept automatically.

// The six large books and the three forties. Sizes are what the download
// weighs, not what it takes on the phone.
const LARGE_BOOKS = new Set(['bukhari', 'muslim', 'abudawud', 'tirmidhi', 'nasai', 'ibnmajah', 'malik']);
const HADITH_LANG_KEY = 'salah-hadith-lang';

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return t('{max} KB', { max: Math.max(1, Math.round(bytes / 1024)) });
  return t('{value} MB', { value: (bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0) });
}

function Progress({ job }) {
  const pct = percentOf(job);
  return (
    <span className="offline-progress">
      <span className="download-bar" aria-hidden="true">
        <i style={{ width: pct === null ? '30%' : `${pct}%` }} className={pct === null ? 'is-unknown' : undefined} />
      </span>
      <span className="offline-progress-text">{pct === null ? t('Starting…') : `${pct}%`}</span>
    </span>
  );
}

// One row: a name, a line about it, and Download / progress / Remove.
function Row({ title, detail, job, stored, onDownload, onRemove, removeLabel = 'Remove' }) {
  const running = job && job.status === 'running';
  return (
    <div className="offline-row">
      <div className="offline-row-text">
        <strong>{title}</strong>
        <span>{job && job.status === 'error' ? job.error : detail}</span>
      </div>
      <div className="offline-row-action">
        {running ? (
          <Progress job={job} />
        ) : stored ? (
          <>
            <span className="offline-saved">
              <span className="material-symbols-rounded" aria-hidden="true">check_circle</span>
              {t('Offline')}
            </span>
            {onRemove && (
              <button type="button" className="offline-btn is-quiet" onClick={onRemove} aria-label={`${removeLabel}: ${title}`}>
                <span className="material-symbols-rounded" aria-hidden="true">delete</span>
              </button>
            )}
          </>
        ) : (
          <button type="button" className="offline-btn" onClick={onDownload}>
            <span className="material-symbols-rounded" aria-hidden="true">download</span>
            {t('Download')}
          </button>
        )}
      </div>
    </div>
  );
}

export default function DownloadsPanel({ editions = [] }) {
  const ask = useConfirm();
  const jobs = useDownloads();
  const version = useStoredVersion();
  const jobFor = (id) => jobs.find((j) => j.id === id) || null;

  const [quranStored, setQuranStored] = useState(false);
  const [translationIds, setTranslationIds] = useState([]);
  const [hadithStored, setHadithStored] = useState({});
  const [collections, setCollections] = useState([]);
  const [audio, setAudio] = useState([]);
  const [used, setUsed] = useState(null);
  const [tafsirStored, setTafsirStored] = useState([]);
  // The catalogue gives stored editions their names; the built-in few are
  // named even before it loads.
  const [, setCatalogue] = useState(null);
  useEffect(() => { tafsirEditions().then(setCatalogue).catch(() => {}); }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [q, t, h, a, u, tf] = await Promise.all([quranTextStatus(), storedTranslationIds(), storedHadith(), storedAudio(), usage(), storedTafsir()]);
      if (cancelled) return;
      setTafsirStored(tf);
      setQuranStored(q.downloaded);
      setTranslationIds(t);
      setHadithStored(h);
      setAudio(a);
      setUsed(u);
      setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [version]);

  // Arriving from the tafsir sheet (#tafsir): bring that group to the top
  // once the lists have loaded and the page has its height.
  const { hash } = useLocation();
  const [loaded, setLoaded] = useState(false);
  const jumped = useRef(false);
  useEffect(() => {
    if (!loaded || jumped.current || hash !== '#tafsir') return;
    jumped.current = true;
    const el = document.getElementById('tafsir');
    if (el) scrollToTarget(el);
  }, [loaded, hash]);

  useEffect(() => {
    hadithApi.collections()
      .then((data) => setCollections(data.collections || []))
      .catch(() => setCollections([]));
  }, []);

  const hadithLanguage = (() => {
    try {
      const code = localStorage.getItem(HADITH_LANG_KEY);
      return code === 'urd' || code === 'tam' ? code : null;
    } catch {
      return null;
    }
  })();

  async function confirmRemove(what, action) {
    const ok = await ask({
      title: t('Remove {what}?', { what }),
      message: t('It will no longer open without a connection. You can download it again at any time.'),
      confirmLabel: t('Remove'),
      danger: true,
    });
    if (ok) await action();
  }

  return (
    <>
      <div className="form-section-title">{t('Downloads')}</div>
      <p className="form-section-hint">
        {t('Keep the Qur’an, hadith and recitations on this phone, so they open instantly and work with no internet. Your salah log, challenges and posts still need a connection.')}
        {used ? ` ${t('Using about {bytes} on this phone.', { bytes: formatBytes(used) })}` : ''}
      </p>

      <div className="offline-group">
        <div className="offline-group-title">{t('Qur’an')}</div>
        <Row
          title={t('Arabic text')}
          detail={t('All 114 surahs. About 5 MB to download.')}
          job={jobFor(QURAN_JOB)}
          stored={quranStored}
          onDownload={() => downloadQuranText()}
          onRemove={() => confirmRemove('the Qur’an text', removeQuranText)}
        />
        {editions.length === 0 && (
          <p className="offline-note">{t('Add translations above, and each one downloads as soon as you add it.')}</p>
        )}
        {editions.map((value) => {
          const edition = parseEditionValue(value);
          return (
            <Row
              key={value}
              title={edition.author || edition.id}
              detail={t('{language} translation. Downloads when you add it.', { language: edition.language })}
              job={jobFor(translationJob(edition.id))}
              stored={translationIds.includes(edition.id)}
              onDownload={() => downloadTranslation(value)}
              onRemove={() => confirmRemove(`the ${edition.author || edition.id} translation`, () => removeTranslation(value))}
            />
          );
        })}
        {!quranStored && translationIds.length > 0 && (
          <p className="offline-note">{t('Download the Arabic text too, so whole surahs open offline.')}</p>
        )}
      </div>

      <div className="offline-group" id="tafsir">
        <div className="offline-group-title">{t('Tafsir')}</div>
        {/* The tafsir chosen in Settings > Qur'an first, then any other kept
            on this phone. */}
        {[chosenTafsir(), ...tafsirStored.filter((slug) => slug !== chosenTafsir())].map((slug) => {
          const edition = knownEdition(slug);
          if (!edition) return null;
          const big = /ibn-?k|kaseer|kathir|maarif|bayan|qurtubi|tabari|razi/i.test(slug);
          return (
            <Row
              key={slug}
              title={labelOf(edition)}
              detail={slug === chosenTafsir()
                ? `${t('Your chosen tafsir.')} ${big ? t('Large, use Wi-Fi.') : t('A few MB.')}`
                : t('Kept on this phone.')}
              job={jobFor(tafsirJob(slug))}
              stored={tafsirStored.includes(slug)}
              onDownload={() => downloadTafsir(slug)}
              onRemove={() => confirmRemove(edition.name, () => removeTafsir(slug))}
            />
          );
        })}
      </div>

      <div className="offline-group">
        <div className="offline-group-title">{t('Hadith')}</div>
        {collections.length === 0 && <p className="offline-note">{t('The collections appear here when you are online.')}</p>}
        {collections.map((c) => {
          const stored = hadithStored[c.id];
          const langs = hadithLanguage && (c.languages || []).some((l) => l.code === hadithLanguage) ? [hadithLanguage] : [];
          const detail = stored
            ? t('Arabic and {join}{text}', { join: (stored.languages || []).map((l) => l.label).join(', '), text: stored.bytes ? ` · ${formatBytes(stored.bytes)}` : '' })
            : `${langs.length
              ? (langs[0] === 'urd' ? t('Arabic and English and Urdu') : t('Arabic and English and Tamil'))
              : t('Arabic and English')} · ${LARGE_BOOKS.has(c.id) ? t('large, use Wi-Fi') : t('small')}`;
          return (
            <Row
              key={c.id}
              title={c.name}
              detail={detail}
              job={jobFor(hadithJob(c.id))}
              stored={Boolean(stored)}
              onDownload={() => downloadHadith(c, langs)}
              onRemove={() => confirmRemove(c.name, () => removeHadith(c.id))}
            />
          );
        })}
      </div>

      <div className="offline-group">
        <div className="offline-group-title">{t('Recitations')}</div>
        {audio.length === 0 ? (
          <p className="offline-note">
            {t('On the Qur’an page’s Audio tab, tap the download button beside a surah to keep its recitation.')}
          </p>
        ) : audio.map((a) => (
          <Row
            key={a.key}
            title={`${a.surahNo}. ${a.surahName}`}
            detail={`${a.reciter}${a.bytes ? ` · ${formatBytes(a.bytes)}` : ''}`}
            stored
            onRemove={() => confirmRemove(`this recitation of ${a.surahName}`, () => removeAudio(a.reciterId, a.surahNo))}
          />
        ))}
      </div>

      <div className="offline-group">
        <div className="offline-group-title">{t('Duas')}</div>
        <Row title={t('Duas and dhikr')} detail={t('Kept on this phone automatically after your first visit.')} stored />
      </div>
    </>
  );
}
