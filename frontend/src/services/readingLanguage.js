// Choosing the app's language also chooses the main Qur'an translation.
//
// English, Tamil and Urdu each have an edition that goes with them (the
// server keeps the list, api/services/languageEditions.js). The translation
// is the reader's setting, saved in their account, so it is asked of the
// server; the app language itself is kept on the device and takes effect on
// a reload (i18n/index.js).
import { api } from './api';
import * as answers from './offline/answers';
import { setLanguage } from '../i18n';

const PENDING = 'hasanath-translation-language';
const PATIENCE_MS = 6000;

function within(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (err) => { clearTimeout(timer); reject(err); });
  });
}

// Ask the server to make the language's edition the main translation.
// `fresh` is the first-time setup: a reader who has never changed their
// editions is left with just that one. Returns whether it was saved; when it
// could not be (no connection), it is remembered and tried at the next start.
export async function matchTranslation(code, fresh = false) {
  try {
    await within(api.post('/quran/translation-language', { language: code, fresh }), PATIENCE_MS);
    try { localStorage.removeItem(PENDING); } catch { /* nothing to clear */ }
    // What this device kept of the reader and the settings now shows the old
    // translation; drop it so it is read afresh.
    await answers.forget(['/quran/surah/', '/quran/index', '/quran/favourites', '/settings', '/editions']);
    return true;
  } catch {
    try { localStorage.setItem(PENDING, JSON.stringify({ code, fresh })); } catch { /* no storage */ }
    return false;
  }
}

// Change the app's language. The translation is matched first, because the
// language change reloads the app.
export async function chooseLanguage(code, { fresh = false } = {}) {
  await matchTranslation(code, fresh);
  setLanguage(code);
}

// A language chosen without a connection: match its translation now.
export async function retryPendingTranslation() {
  let pending = null;
  try { pending = JSON.parse(localStorage.getItem(PENDING) || 'null'); } catch { pending = null; }
  if (!pending || !pending.code) return;
  await matchTranslation(pending.code, Boolean(pending.fresh));
}
