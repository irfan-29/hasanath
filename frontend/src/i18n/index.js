// The app's languages.
//
// English is written in the code, where it has always been. A screen wraps
// each piece of text in t():
//
//   t('Keep my data on this phone')
//   t('Synced {time}.', { time })
//   tn(count, '{n} day', '{n} days')
//   tx('Read the {link} first.', { link: <a href="/privacy">privacy policy</a> })
//
// For any other language, public/i18n/<code>.js maps that same English text to
// its translation. Text with no translation yet is shown in English, so a new
// string can never leave a blank on the screen, and a word the reader typed
// themselves (a custom salah, a charity's name) passes through untouched.
//
// The chosen language is kept on the device. index.html reads it before the
// app starts and loads the language file first, so t() already has its answer
// by the time any screen - or any list of labels at the top of a file - asks.
// Changing the language reloads the app for the same reason.
//
// `npm run i18n` (scripts/check-i18n.js) lists text that is not translated yet
// and translations whose English is no longer used.

import { Fragment, createElement } from 'react';

export const LANGUAGE_STORAGE_KEY = 'hasanath-lang';

// `name` is the language in its own words, which is how a reader finds theirs.
// `dir` is the direction the language is written in; Urdu runs right to left,
// and the whole layout follows it (see "Right to left" in styles.css).
export const LANGUAGES = [
  { code: 'en', name: 'English', english: 'English', locale: 'en-IN', dir: 'ltr' },
  { code: 'ta', name: 'தமிழ்', english: 'Tamil', locale: 'ta-IN', dir: 'ltr' },
  // 'ur' rather than 'ur-IN': the same month and day names, with the digits
  // the rest of the app uses (ur-IN would write ۱۲۳).
  { code: 'ur', name: 'اردو', english: 'Urdu', locale: 'ur', dir: 'rtl' },
];

const loaded = typeof window !== 'undefined' && window.HASANATH_I18N
  && typeof window.HASANATH_I18N === 'object' ? window.HASANATH_I18N : null;
const strings = loaded && loaded.strings && typeof loaded.strings === 'object' ? loaded.strings : null;
const current = strings && LANGUAGES.some((entry) => entry.code === loaded.lang) ? loaded.lang : 'en';

export function language() {
  return current;
}

export function direction() {
  return (LANGUAGES.find((entry) => entry.code === current) || LANGUAGES[0]).dir;
}

// The page is marked with the language that actually loaded, not the one that
// was asked for: if the Urdu file could not be fetched the app is in English,
// and an English app laid out right to left would be unreadable.
if (typeof document !== 'undefined') {
  document.documentElement.setAttribute('lang', current);
  if (direction() === 'rtl') document.documentElement.setAttribute('dir', 'rtl');
  else document.documentElement.removeAttribute('dir');
}

// For dates: Intl knows Tamil month and day names. In English each caller
// keeps the form it has always used ('en-GB' puts the day first, 'en-US' the
// month), so it says which.
export function locale(english = 'en-IN') {
  if (current === 'en') return english;
  return (LANGUAGES.find((entry) => entry.code === current) || LANGUAGES[0]).locale;
}

// A day the server has already written out in English ("Sunday, December 13,
// 2026"), in the reader's language. `key` is the same day as YYYY-MM-DD.
export function dayLabel(key, english) {
  // Nothing to show yet (the day has not loaded) stays nothing in every language.
  if (!english) return '';
  if (current === 'en' || !/^\d{4}-\d{2}-\d{2}$/.test(String(key || ''))) return english;
  const [y, m, d] = String(key).split('-').map(Number);
  try {
    return new Date(y, m - 1, d, 12).toLocaleDateString(locale(), {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
  } catch (err) {
    return english;
  }
}

// The language the reader chose, which is `language()` unless its file could
// not be loaded (offline, before it was ever fetched).
export function chosenLanguage() {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return LANGUAGES.some((entry) => entry.code === stored) ? stored : 'en';
  } catch (err) {
    return 'en';
  }
}

export function setLanguage(code) {
  if (!LANGUAGES.some((entry) => entry.code === code)) return;
  try {
    if (code === 'en') localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    else localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
  } catch (err) { /* private mode: the choice lasts until the reload below */ }
  // The Android app words its own notifications; tell it, if it listens.
  try {
    const native = window.HasanathAndroid;
    if (native && typeof native.setLanguage === 'function') native.setLanguage(code);
  } catch (err) { /* not in the app */ }
  window.location.reload();
}

function fill(text, values) {
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key) => (
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole
  ));
}

function lookup(text) {
  if (!strings || typeof text !== 'string') return text;
  const found = strings[text];
  return typeof found === 'string' && found ? found : text;
}

// Translate one piece of text. `values` fills its {placeholders}.
export function t(text, values) {
  return fill(lookup(text), values);
}

// Translate text that depends on a count. {n} is the count.
export function tn(count, one, many, values) {
  const text = Number(count) === 1 ? one : many;
  return fill(lookup(text), { n: count, ...(values || {}) });
}

// Translate text that has elements inside it (a link, a bold word). The
// sentence is translated whole, so the translator can put the element where
// their language wants it.
export function tx(text, parts) {
  const translated = lookup(text);
  const out = [];
  let last = 0;
  translated.replace(/\{(\w+)\}/g, (whole, key, at) => {
    if (at > last) out.push(translated.slice(last, at));
    out.push(parts && Object.prototype.hasOwnProperty.call(parts, key) ? parts[key] : whole);
    last = at + whole.length;
    return whole;
  });
  if (last < translated.length) out.push(translated.slice(last));
  return createElement(Fragment, null, ...out.map((part, index) => (
    typeof part === 'string' ? part : createElement(Fragment, { key: index }, part)
  )));
}

// The name of an arrow or chevron icon, pointing the way the language reads:
// "back" points right in a right-to-left language, and "next" points left.
// Only for icons that mean a direction of travel; a play button or a chart
// line keeps its shape.
const OPPOSITE = {
  arrow_back: 'arrow_forward',
  arrow_forward: 'arrow_back',
  chevron_left: 'chevron_right',
  chevron_right: 'chevron_left',
};
export function dirIcon(name) {
  return direction() === 'rtl' && OPPOSITE[name] ? OPPOSITE[name] : name;
}

// tx() for text that depends on a count. {n} is the count, unless a part named
// `n` is given (a count drawn in bold, say).
export function txn(count, one, many, parts) {
  return tx(Number(count) === 1 ? one : many, { n: count, ...(parts || {}) });
}

// Marks text for the checker without translating it here: for a label that is
// stored in a list and translated where it is shown, or text that arrives from
// the server and is passed to t() as a variable.
export function mark(text) {
  return text;
}
