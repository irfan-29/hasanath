import { Link } from 'react-router-dom';
import { t, tx } from '../../i18n';

// This list intentionally uses the same ayah typography and bookmark treatment
// as the reader. It used to have its own smaller Arabic face, outlined heart
// and separately styled translation box, which made the two screens feel
// unrelated. The entries are plain ayah blocks too - no card around them - so
// the translations get the reader's full measure instead of a box inside a box.
export default function FavouritesTab({ entries, isLoggedIn, onToggle, favoriteFont = 'QPC-Hafs' }) {
  if (!isLoggedIn) {
    return (
      <div className="quran-tab-panel" data-tab-panel="favourites">
        <div className="gate-notice">
          <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
          <div className="gate-body">
            <h2 className="gate-title">{t('Sign in to save ayahs')}</h2>
            <p className="gate-text">
              {tx('Bookmarks are tied to your account, so they follow you across devices. {link} or {link2} to start saving.', {
  link: <a href="/login">{t('Sign in')}</a>,
  link2: <a href="/register">{t('create an account')}</a>,
})}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="quran-tab-panel" data-tab-panel="favourites">
      <div className="card-header bookmarks-head">
        <h3>{t('Bookmarked Ayahs')}</h3>
        <span className="badge badge-primary">{entries.length}</span>
      </div>

      {entries.length === 0 ? (
        <p className="post-empty">{t('No bookmarks yet. Tap the bookmark beside any ayah while reading.')}</p>
      ) : (
        entries.map((entry) => (
          <article className="ayah-block favourite-card" key={`${entry.surahNo}:${entry.ayahNo}`}>
            <header className="favourite-head">
              <div className="favourite-heading">
                <Link className="favourite-ref" to={`/surah/${entry.surahNo}?ayah=${entry.ayahNo}`}>
                  {entry.surahName}
                  {entry.surahNameArabic && (
                    <>
                      {' · '}
                      <span
                        className="favourite-ref-arabic"
                        dir="rtl"
                        lang="ar"
                        style={{ fontFamily: `'${favoriteFont}', serif` }}
                      >
                        {entry.surahNameArabic}
                      </span>
                    </>
                  )}
                </Link>
                <span className="favourite-num">{tx('Ayah {ayahNo}', {
  ayahNo: entry.ayahNo,
})}</span>
              </div>
              <div className="ayah-actions">
                {/* Same "open" affordance as the Ayah of the Day card: the
                    bookmark list is for browsing, so opening the verse is an
                    explicit action rather than the whole row being a link. */}
                <Link
                  className="fav-btn"
                  to={`/surah/${entry.surahNo}?ayah=${entry.ayahNo}`}
                  title={t('Open ayah in the reader')}
                  aria-label={t('Open {surahName} ayah {ayahNo} in the reader', { surahName: entry.surahName, ayahNo: entry.ayahNo })}
                >
                  <span className="material-symbols-rounded">open_in_new</span>
                </Link>
                {/* Same .fav-btn/is-active treatment as the reader, so the
                    bookmark is the same size and fills instead of staying
                    outlined. */}
                <button
                  type="button"
                  className="fav-btn bookmark-btn is-active"
                  onClick={() => onToggle(entry.surahNo, entry.ayahNo)}
                  title={t('Remove bookmark')}
                  aria-label={t('Remove {surahName} ayah {ayahNo} from bookmarks', { surahName: entry.surahName, ayahNo: entry.ayahNo })}
                >
                  <span className="material-symbols-rounded">bookmark</span>
                </button>
              </div>
            </header>

            {entry.unavailable ? (
              <p className="favourite-missing">{t('This ayah could not be loaded just now.')}</p>
            ) : (
              <>
                <p className="ayah-arabic-text" dir="rtl" lang="ar" style={{ fontFamily: `'${favoriteFont}', serif` }}>
                  {entry.arabicText}
                </p>
                {entry.translationText && (
                  <div className="ayah-translation">
                    <p className="ayah-translation-label">{entry.translationLabel || t('Translation')}</p>
                    <p className="ayah-translation-text">{entry.translationText}</p>
                  </div>
                )}
              </>
            )}
          </article>
        ))
      )}
    </div>
  );
}
