import { t } from '../i18n';

// The three reports under Stats, shared so the pages and the chrome cannot
// drift apart. `id` is the last part of the address (/stats/salah) and the
// name the report is asked for by; `title` is what the page is called, in the
// top bar on a phone and in the browser's tab; `hint` is the line under the
// name in the list.
export const STATS_MODULES = [
  {
    id: 'salah',
    label: t('Salah'),
    title: t('Salah stats'),
    icon: 'checklist_rtl',
    hint: t('Your streak, the month and the year, each prayer, and tips.'),
  },
  {
    id: 'challenges',
    label: t('Challenges'),
    title: t('Challenge stats'),
    icon: 'emoji_events',
    hint: t('Streaks and check-ins for every challenge.'),
  },
  {
    id: 'charity',
    label: t('Charity'),
    title: t('Charity stats'),
    icon: 'volunteer_activism',
    hint: t('What you gave, month by month and goal by goal.'),
  },
];

export const statsModule = (id) => STATS_MODULES.find((entry) => entry.id === id) || null;

// The report an address is about: /stats/salah is the Salah one. Null for the
// list itself and for every other page.
export function statsModuleAt(pathname) {
  const parts = String(pathname || '').split('/');
  return parts[1] === 'stats' ? statsModule(parts[2]) : null;
}
