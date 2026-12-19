import { t } from '../i18n';

// The modules the phone footer can hold, in the app's own order. The reader
// can reorder them (Settings > Preferences > Footer): the first four sit in
// the footer, the third as the big centre button, and the rest open from More.
// Timings is not here because it wears the clock icon in the top bar.
export const FOOTER_MODULES = [
  { id: 'challenges', to: '/challenges', path: '/challenges', icon: 'emoji_events', label: () => t('Challenges') },
  { id: 'salah', to: '/salah', path: '/salah', icon: 'checklist_rtl', label: () => t('Salah') },
  { id: 'quran', to: '/quran', path: '/quran', icon: 'auto_stories', label: () => t('Quran') },
  { id: 'posts', to: '/posts', path: '/posts', icon: 'favorite', label: () => t('Posts') },
  { id: 'hadith', to: '/hadith', path: '/hadith', icon: 'library_books', label: () => t('Hadith') },
  { id: 'dhikr', to: '/dhikr', path: '/dhikr', icon: 'menu_book', label: () => t('Dhikr & Dua') },
  { id: 'masjids', to: '/masjids', path: '/masjids', icon: 'mosque', label: () => t('Masjids') },
  // In the footer a slot is too narrow for the full name; the More sheet and
  // the list in Settings keep it.
  { id: 'calendar', to: '/calendar', path: '/calendar', icon: 'calendar_month', label: () => t('Islamic Calendar'), short: () => t('Calendar') },
  { id: 'charity', to: '/charity', path: '/charity', icon: 'volunteer_activism', label: () => t('Charity') },
  { id: 'stats', to: '/stats', path: '/stats', icon: 'bar_chart', label: () => t('Stats') },
];

export const FOOTER_SLOTS = 4;

// Every module once, in the saved order; modules the saved order does not
// mention (added to the app later) follow in the app's own order.
export function orderedModules(order) {
  const byId = new Map(FOOTER_MODULES.map((m) => [m.id, m]));
  const seen = new Set();
  const list = [];
  for (const id of Array.isArray(order) ? order : []) {
    if (byId.has(id) && !seen.has(id)) { seen.add(id); list.push(byId.get(id)); }
  }
  for (const m of FOOTER_MODULES) if (!seen.has(m.id)) list.push(m);
  return list;
}

export function isDefaultOrder(order) {
  return orderedModules(order).every((m, i) => m.id === FOOTER_MODULES[i].id);
}
