import { t } from '../i18n';

// The tracker stores "Zuhur", "Asar" and "Magrib"; the app says Dhuhr, Asr and
// Maghrib, the way the prayer times do. The stored names never change, so the
// history and the counts are unaffected: only the word shown is.
export const PRAYER_LABELS = {
  Fajr: 'Fajr',
  Zuhur: 'Dhuhr',
  Asar: 'Asr',
  Magrib: 'Maghrib',
  Isha: 'Isha',
};

// The name to show for a prayer. With a day (YYYY-MM-DD), Friday's midday
// prayer is Jumu'ah. t() knows the five prayers; a salah the reader named
// themselves comes back as they wrote it.
export function prayerLabel(prayer, dateKey) {
  if (prayer === 'Zuhur' && dateKey) {
    const [y, m, d] = String(dateKey).split('-').map(Number);
    if (new Date(y, m - 1, d).getDay() === 5) return t('Jummah');
  }
  return t(PRAYER_LABELS[prayer] || prayer);
}
