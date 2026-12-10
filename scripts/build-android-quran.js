// Builds the copy of the Qur'an that ships inside the Android app
// (assets/quran/), so the reader works the first time the app is opened, with
// no download and no connection.
//
//   node scripts/build-android-quran.js
//
// Two files are written, in the same shape the app's offline store keeps:
//
//   assets/quran/quran.json                 the surah list and the Arabic text
//   assets/quran/eng-abdullahyusufal.json   the default translation
//
// Sources (the same publishers the app downloads from):
//   Arabic and names   github.com/The-Quran-Project/Quran-API   (MIT)
//   Translation        github.com/fawazahmed0/quran-api
//
// Rerun it only if the default translation changes or a source is corrected;
// the output is committed, so building the app needs no network.
const fs = require('fs');
const path = require('path');

const QURAN_RAW = 'https://raw.githubusercontent.com/The-Quran-Project/Quran-API/main/public/Data';
const EDITIONS_RAW = 'https://raw.githubusercontent.com/fawazahmed0/quran-api/1/editions';
const DEFAULT_EDITION = 'eng-abdullahyusufal:English:Abdullah Yusuf Ali';
const OUT = path.join(__dirname, '..', 'assets', 'quran');

// Where each reciter's recording of a surah lives (the publisher's own list).
const RECITERS = {
  1: ['Mishary Rashid Al Afasy', 'https://server8.mp3quran.net/afs/'],
  2: ['Abu Bakr Al Shatri', 'https://server11.mp3quran.net/shatri/'],
  3: ['Nasser Al Qatami', 'https://server6.mp3quran.net/qtm/'],
  4: ['Yasser Al Dosari', 'https://server11.mp3quran.net/yasser/'],
  5: ['Hani Ar Rifai', 'https://server8.mp3quran.net/hani/'],
};

// A local folder can stand in for the network: QURAN_SRC=/path/to/Data
async function load(name, url) {
  const local = process.env.QURAN_SRC && path.join(process.env.QURAN_SRC, name);
  if (local && fs.existsSync(local)) return JSON.parse(fs.readFileSync(local, 'utf8'));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

const stripTags = (text) => String(text || '').replace(/<[^>]*>/g, '');

(async () => {
  const names = await load('surahData.json', `${QURAN_RAW}/surahData.json`);
  const arabic = await load('quran_ar.json', `${QURAN_RAW}/quran_ar.json`);
  if (names.length !== 114 || arabic.length !== 114) throw new Error('expected 114 surahs');

  const index = [];
  const surahs = [];
  names.forEach((info, i) => {
    const no = i + 1;
    const verses = arabic[i].map((pair) => stripTags(pair[0]).trim());
    const audio = {};
    for (const [id, [reciter, base]] of Object.entries(RECITERS)) {
      audio[id] = { reciter, url: `${base}${String(no).padStart(3, '0')}.mp3` };
    }
    index.push({
      surahName: info.surahName,
      surahNameArabic: info.surahNameAr,
      surahNameArabicLong: info.surahNameArLong,
      surahNameTranslation: info.surahNameMeaning,
      revelationPlace: info.revelationPlace,
      totalAyah: verses.length,
    });
    surahs.push({
      surahNo: no,
      surahName: info.surahName,
      surahNameArabic: String(info.surahNameAr || '').trim(),
      surahNameTranslation: String(info.surahNameMeaning || '').trim(),
      revelationPlace: info.revelationPlace,
      totalAyah: verses.length,
      arabic: verses,
      audio,
    });
  });
  const total = surahs.reduce((n, s) => n + s.totalAyah, 0);
  if (total !== 6236) throw new Error(`expected 6236 ayahs, got ${total}`);

  const [id, language, author] = DEFAULT_EDITION.split(':');
  const edition = await load(`${id}.min.json`, `${EDITIONS_RAW}/${id}.min.json`);
  const verses = Array.from({ length: 114 }, () => []);
  for (const row of edition.quran) verses[row.chapter - 1][row.verse - 1] = String(row.text || '').trim();
  verses.forEach((list, i) => {
    if (list.length !== surahs[i].totalAyah) throw new Error(`translation: surah ${i + 1} has ${list.length} ayahs`);
  });

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'quran.json'), JSON.stringify({ index, surahs }));
  fs.writeFileSync(
    path.join(OUT, `${id}.json`),
    JSON.stringify({ id, value: DEFAULT_EDITION, label: `${language} - ${author}`, verses }),
  );
  console.log(`assets/quran: 114 surahs, ${total} ayahs, translation ${id}`);
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
