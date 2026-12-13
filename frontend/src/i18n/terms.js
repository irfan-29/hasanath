// Words that reach the screen as data rather than as text written in a screen
// file: the prayer names and salah values the server stores and sends. A
// screen shows them with t(name), which the checker cannot see into, so they
// are listed here for it (scripts/check-i18n.js reads mark('...')).
//
// Anything the reader named themselves (a custom salah, a custom value) is
// not here and is shown exactly as they wrote it.
import { mark } from './index';

export const TERMS = [
  // The five prayers, as stored and as shown.
  mark('Fajr'), mark('Zuhur'), mark('Dhuhr'), mark('Asar'), mark('Asr'),
  mark('Magrib'), mark('Maghrib'), mark('Isha'), mark('Jummah'),
  // The standard salah values.
  mark('In Jamath'), mark('On Time'), mark('Late'), mark('Not Prayed'), mark('Others'),
];
