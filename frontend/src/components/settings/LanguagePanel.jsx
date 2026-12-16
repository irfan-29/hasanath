import { useState } from 'react';
import { LANGUAGES, chosenLanguage, language, t } from '../../i18n';
import { chooseLanguage } from '../../services/readingLanguage';

// Settings > Language.
//
// Each language is listed in its own words, so a reader who cannot read the
// current one still finds theirs. Choosing one reloads the app: the language
// file is loaded before anything else starts (see i18n/index.js). It also
// makes that language's Qur'an translation the main one, keeping the reader's
// other translations (services/readingLanguage.js).
export default function LanguagePanel() {
  const chosen = chosenLanguage();
  // The language being switched to, while its translation is being matched.
  const [switching, setSwitching] = useState('');
  // The reader's choice could not be loaded (offline, and never fetched
  // before), so the app fell back to English for now.
  const pending = chosen !== language();

  return (
    <>
      <div className="form-section-title">{t('App language')}</div>

      <div className="tg-modules">
        {LANGUAGES.map((entry) => (
          <div className="tg-module" key={entry.code}>
            <label className="tg-row tg-row-module">
              <input type="radio" name="app-language" checked={(switching || chosen) === entry.code}
                     disabled={Boolean(switching)}
                     onChange={() => { setSwitching(entry.code); chooseLanguage(entry.code); }} />
              <span className="tg-check material-symbols-rounded" aria-hidden="true"></span>
              <span>
                <strong>{entry.name}{entry.name !== entry.english ? ` (${entry.english})` : ''}</strong>
              </span>
            </label>
          </div>
        ))}
      </div>

      {pending && (
        <div className="wa-status wa-status-bad">
          <span className="material-symbols-rounded">info</span>
          {t('This language could not be loaded. Connect to the internet and open the app again.')}
        </div>
      )}

      <p className="tg-sub storage-note">
        {t('This changes the app’s menus and messages, and makes the main Qur’an translation one in that language. Your other translations are kept, and you can change them in Settings > Quran.')}
      </p>
    </>
  );
}
