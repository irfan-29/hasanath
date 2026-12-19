import { t } from '../i18n';
// The Settings categories, shared so the page and the mobile chrome cannot
// drift apart. `id` is the last part of the URL (/settings/appearance), `icon`
// is a Material Symbols name, and `hint` is the one-line description shown in
// the settings list.
export const SETTINGS_SECTIONS = [
  {
    id: 'appearance',
    label: t('Appearance'),
    icon: 'light_mode',
    hint: t('Theme, accent colour, text size and fonts.'),
  },
  {
    // Named in every language on purpose: someone who cannot read the current
    // one has to be able to find this row.
    id: 'language',
    label: 'Language · மொழி · زبان',
    icon: 'chat_bubble',
    hint: t('Choose the language of the app.'),
  },
  {
    id: 'preferences',
    label: t('Preferences'),
    icon: 'settings',
    hint: t('Home page, location, prayer calculation and dates.'),
  },
  {
    id: 'footer',
    label: t('Footer'),
    icon: 'dashboard',
    hint: t('Which modules sit in the footer, and in what order.'),
  },
  {
    id: 'salah',
    label: t('Salah'),
    icon: 'checklist_rtl',
    hint: t('The prayers you track and the values you log.'),
  },
  {
    id: 'quran',
    label: t('Quran'),
    icon: 'menu_book',
    hint: t('Quran font, reciter and translations.'),
  },
  {
    id: 'downloads',
    label: t('Downloads'),
    icon: 'download',
    hint: t('Keep the Qur’an, hadith and recitations on this phone for offline use.'),
  },
  {
    // Android app only: the page leaves it out anywhere else (see
    // SettingsPage), because a browser has no storage of its own to offer.
    id: 'storage',
    label: t('Storage and sync'),
    icon: 'lock',
    hint: t('Keep your Salah log, challenges and charity on this phone.'),
  },
  {
    id: 'notifications',
    label: t('Notifications'),
    icon: 'notifications',
    hint: t('Phone notifications and Telegram reminders.'),
  },
];

// Whether Settings lists the Language row. It was false while Tamil and Urdu
// were being translated; the page itself always worked at /settings/language.
export const LANGUAGE_LISTED = true;
