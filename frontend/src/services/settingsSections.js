// The Settings categories, shared so the page and the mobile chrome cannot
// drift apart. `id` is the last part of the URL (/settings/appearance), `icon`
// is a Material Symbols name, and `hint` is the one-line description shown in
// the settings list.
export const SETTINGS_SECTIONS = [
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'light_mode',
    hint: 'Theme, accent colour, text size and fonts.',
  },
  {
    id: 'preferences',
    label: 'Preferences',
    icon: 'settings',
    hint: 'Home page, location, prayer calculation and dates.',
  },
  {
    id: 'salah',
    label: 'Salah',
    icon: 'checklist_rtl',
    hint: 'The prayers you track and the values you log.',
  },
  {
    id: 'quran',
    label: 'Quran',
    icon: 'menu_book',
    hint: 'Quran font, reciter and translations.',
  },
  {
    id: 'downloads',
    label: 'Downloads',
    icon: 'download',
    hint: 'Keep the Qur’an, hadith and recitations on this phone for offline use.',
  },
  {
    // Android app only: the page leaves it out anywhere else (see
    // SettingsPage), because a browser has no storage of its own to offer.
    id: 'storage',
    label: 'Storage and sync',
    icon: 'lock',
    hint: 'Keep your Salah log, challenges and charity on this phone.',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: 'notifications',
    hint: 'Phone notifications and Telegram reminders.',
  },
];
