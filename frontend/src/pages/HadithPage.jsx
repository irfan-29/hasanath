import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { hadiths } from '../services/api';
import { useHadithBookmarks } from '../hooks/useHadithBookmarks';
import Loader from '../components/Loader';
import { t, dirIcon, tx } from '../i18n';
import { useRememberedTab } from '../hooks/useRememberedTab';

// The Hadith module's front door: a Collections tab with every book on one
// grid, plus a Bookmarks tab listing what was saved while reading. Class names
// reuse the Quran module's tabs and the surah grid so the screens never drift
// apart visually.
const TABS = [
  { id: 'collections', label: t('Collections'), icon: 'library_books' },
  { id: 'bookmarks', label: t('Bookmarks'), icon: 'bookmark' },
];

export default function HadithPage() {
  // Opens on the tab last used.
  const [tab, setTab] = useRememberedTab('hadith', TABS.map((x) => x.id), 'collections');
  const [collections, setCollections] = useState(null);
  const [error, setError] = useState('');
  const { bookmarks, favoriteFont, signedOut, toggleBookmark } = useHadithBookmarks();

  useEffect(() => {
    let cancelled = false;
    hadiths.collections()
      .then((data) => { if (!cancelled) setCollections(data.collections || []); })
      .catch((err) => { if (!cancelled) setError(err.message || t('Could not load the collections.')); });
    return () => { cancelled = true; };
  }, []);

  if (error) return <><div className="page-header"><h1>{t('Hadith')}</h1></div><div className="container1"><p className="post-empty">{error}</p></div></>;
  if (!collections) return <Loader variant="page" label={t('Loading collections')} />;

  return (
    <>
      <div className="page-header">
        <h1>{t('Hadith')}</h1>
        <p>{t('The sayings of the Prophet Muhammad ﷺ from the major collections')}</p>
      </div>

      <div className="quran-tabs" role="tablist" aria-label={t('Hadith sections')}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`quran-tab${tab === t.id ? ' is-active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            <span className="material-symbols-rounded">{t.icon}</span>
            {t.label}
            {t.id === 'bookmarks' && bookmarks.length > 0 && (
              <span className="quran-tab-count">{bookmarks.length}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'collections' && (
        <div className="container1 is-flat">
          <div className="card-header">
            <h3>{t('Collections')}</h3>
            <span className="badge badge-primary">{tx('{count} Books', {
  count: collections.length,
})}</span>
          </div>
          <div className="surah-grid hadith-collections">
            {collections.map((c, i) => (
              <Link key={c.id} to={`/hadith/${c.id}`} className="surah-card">
                <span className="surah-card-number">{i + 1}</span>
                <div className="surah-card-content">
                  <p className="surah-name">{c.name}</p>
                  <p className="surah-translation">{c.translator}</p>
                  <p className="surah-meta">{c.languages.map((l) => l.label).join(' · ')}</p>
                </div>
                <span className="material-symbols-rounded surah-card-arrow">{dirIcon('chevron_right')}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {tab === 'bookmarks' && (
        <>
          {signedOut ? (
            <div className="gate-notice">
              <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
              <div className="gate-body">
                <h2 className="gate-title">{t('Sign in to save hadiths')}</h2>
                <p className="gate-text">
                  {tx('Bookmarks are tied to your account, so they follow you across devices. {link} or {link2} to start saving.', {
  link: <a href="/login">{t('Sign in')}</a>,
  link2: <a href="/register">{t('create an account')}</a>,
})}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="card-header bookmarks-head">
                <h3>{t('Bookmarked Hadiths')}</h3>
                <span className="badge badge-primary">{bookmarks.length}</span>
              </div>

              {bookmarks.length === 0 ? (
                <p className="post-empty">{t('No bookmarks yet. Tap the bookmark beside any hadith while reading.')}</p>
              ) : (
                bookmarks.map((entry) => (
                  <article className="ayah-block favourite-card" key={`${entry.collection}:${entry.number}`}>
                    <header className="favourite-head">
                      <div className="favourite-heading">
                        <Link
                          className="favourite-ref"
                          to={`/hadith/${entry.collection}${entry.sectionId ? `?section=${entry.sectionId}` : ''}`}
                        >
                          {entry.collectionName}
                          {entry.sectionTitle ? ` · ${entry.sectionTitle}` : ''}
                        </Link>
                        <span className="favourite-num">{tx('Hadith № {number}', {
  number: entry.number,
})}</span>
                      </div>
                      <div className="ayah-actions">
                        {/* ?no= is the collection reader's existing deep link:
                            it resolves the hadith's section and page and
                            highlights the block. */}
                        <Link
                          className="fav-btn"
                          to={`/hadith/${entry.collection}?no=${entry.number}`}
                          title={t('Open hadith in the reader')}
                          aria-label={t('Open hadith {number} of {collectionName} in the reader', { number: entry.number, collectionName: entry.collectionName })}
                        >
                          <span className="material-symbols-rounded">open_in_new</span>
                        </Link>
                        {/* Same .fav-btn/is-active treatment as the reader, so
                            the bookmark is the same size and fills when active. */}
                        <button
                          type="button"
                          className="fav-btn bookmark-btn is-active"
                          onClick={() => toggleBookmark(entry.collection, entry.number)}
                          title={t('Remove bookmark')}
                          aria-label={t('Remove hadith {number} of {collectionName} from bookmarks', { number: entry.number, collectionName: entry.collectionName })}
                        >
                          <span className="material-symbols-rounded">bookmark</span>
                        </button>
                      </div>
                    </header>

                    {entry.arabic && (
                      <p className="ayah-arabic-text hadith-arabic-text" dir="rtl" lang="ar"
                         style={favoriteFont ? { fontFamily: `'${favoriteFont}', serif` } : undefined}>
                        {entry.arabic}
                      </p>
                    )}
                    {entry.text && (
                      <div className="ayah-translation">
                        <p className="ayah-translation-text">{entry.text}</p>
                      </div>
                    )}
                  </article>
                ))
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
