import { useEffect, useMemo, useState } from 'react';
import { quran } from '../services/api';
import { useAudio } from '../components/AudioProvider';
import { useFavourites } from '../hooks/useFavourites';
import Loader from '../components/Loader';
import ReadTab from '../components/quran/ReadTab';
import AudioTab from '../components/quran/AudioTab';
import FavouritesTab from '../components/quran/FavouritesTab';
import { t } from '../i18n';
import { useRememberedTab } from '../hooks/useRememberedTab';

const TABS = [
  { id: 'audio', label: t('Audio'), icon: 'headphones' },
  { id: 'read', label: t('Read'), icon: 'menu_book' },
  { id: 'favourites', label: t('Bookmarks'), icon: 'bookmark' },
];

export default function QuranPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // The tab last used is where the page opens; a #hash in the link wins.
  const [tab, setTab] = useRememberedTab(
    'quran',
    TABS.map((x) => x.id),
    'read',
    (window.location.hash || '').replace('#', ''),
  );
  const { favourites, toggleFavourite, isFavourite, reload } = useFavourites();
  const audio = useAudio();

  useEffect(() => {
    let cancelled = false;
    quran.index()
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
      })
      .catch((err) => { if (!cancelled) setError(err.message || t('Could not load the Quran index.')); });
    return () => { cancelled = true; };
  }, []);

  const counts = useMemo(() => ({ favourites: favourites.length }), [favourites]);

  if (error) {
    return (
      <>
        <div className="page-header"><h1>{t('Quran')}</h1></div>
        <div className="container1"><p className="post-empty">{error}</p></div>
      </>
    );
  }

  if (!data) {
    return <Loader variant="page" label={t('Loading Quran')} />;
  }

  async function handlePlaySurah(surahNo) {
    try {
      // No reciter argument: the server answers with the saved preference, so
      // a voice chosen from the player's own picker applies to every surah
      // started from here too.
      const track = await quran.audio(surahNo);
      audio.play({
        url: track.url,
        surahNo: track.surahNo,
        surahName: track.surahName,
        reciterName: track.reciter,
        // Carried so the player's skip buttons keep the same reciter instead of
        // falling back to the server's saved preference.
        reciterId: track.reciterId,
        startAt: 0,
      });
    } catch (err) {
      // The audio list says so in a popup (components/quran/AudioTab.jsx).
      // This used to be swallowed here: the tap did nothing at all.
      throw err;
    }
  }

  return (
    <>
      <div className="page-header">
        <h1>{t('Quran')}</h1>
        <p>{t('Read, listen, and reflect on the Holy Quran')}</p>
      </div>

      <div className="quran-tabs" role="tablist" aria-label={t('Quran sections')}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`quran-tab${tab === t.id ? ' is-active' : ''}`}
            onClick={() => {
              setTab(t.id);
              // replaceState rather than assigning location.hash, which would
              // make the browser try to scroll to a matching id.
              window.history.replaceState(null, '', `#${t.id}`);
            }}
          >
            <span className="material-symbols-rounded">{t.icon}</span>
            {t.label}
            {t.id === 'favourites' && counts.favourites > 0 && (
              <span className="quran-tab-count">{counts.favourites}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'read' && (
        <ReadTab
          surahs={data.surahs}
          ayahOfTheDay={data.ayahOfTheDay}
          lastReadHistory={data.lastReadHistory}
          favoriteFont={data.favoriteFont}
          isLoggedIn={data.isLoggedIn}
        />
      )}

      {tab === 'audio' && (
        <AudioTab
          surahs={data.surahs}
          onPlaySurah={handlePlaySurah}
        />
      )}

      {tab === 'favourites' && (
        <FavouritesTab
          entries={favourites}
          isLoggedIn={data.isLoggedIn}
          onToggle={toggleFavourite}
          onReload={reload}
          favoriteFont={data.favoriteFont}
        />
      )}
    </>
  );
}