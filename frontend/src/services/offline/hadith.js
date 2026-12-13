// Hadith on the phone: splitting a downloaded book into sections, and reading
// it back in the same shapes the server answers with.
//
// The splitting mirrors api/utils/hadithStore.js (editionSections,
// sectionIdFor, zipSection) so a downloaded collection reads exactly like the
// online one. If that file changes how sections are built, change this too.

import * as db from './db';
import { t } from '../../i18n';

const LANGUAGE_INFO = {
  eng: { label: t('English'), dir: 'ltr' },
  urd: { label: 'اردو', dir: 'rtl' },
  tam: { label: 'தமிழ்', dir: 'ltr' },
};

function editionSections(edition) {
  const details = (edition && edition.metadata && edition.metadata.section_details) || {};
  const titles = (edition && edition.metadata && edition.metadata.sections) || {};
  return Object.keys(details)
    .filter((id) => id !== '0')
    .map((id) => ({
      id,
      title: String(titles[id] || '').trim() || t('Section {id}', { id }),
      first: details[id].hadithnumber_first,
      last: details[id].hadithnumber_last,
    }))
    .filter((s) => s.last >= s.first);
}

function sectionFinder(sections) {
  return (number) => {
    const s = sections.find((x) => number >= x.first && number <= x.last);
    return s ? s.id : null;
  };
}

function zip(translated, arabic) {
  const arabicByNumber = new Map((arabic || []).map((h) => [String(h.hadithnumber), h.text]));
  return (translated || []).map((h) => ({
    number: h.hadithnumber,
    arabic: arabicByNumber.get(String(h.hadithnumber)) || '',
    text: h.text || '',
    grades: h.grades || [],
    reference: h.reference || null,
  }));
}

// `fetched` holds the downloaded editions by language code ('ara', 'eng', ...).
export function splitHadithEdition(fetched, langs) {
  const primary = fetched.eng || fetched[langs.find((l) => fetched[l])];
  const sections = editionSections(primary);
  const sectionOf = sectionFinder(sections);

  const group = (edition) => {
    const out = {};
    for (const h of (edition && edition.hadiths) || []) {
      const sid = sectionOf(h.hadithnumber);
      if (sid !== null) (out[sid] = out[sid] || []).push(h);
    }
    return out;
  };

  const arabic = group(fetched.ara);
  const result = {};
  const languages = [];
  for (const lang of langs) {
    if (!fetched[lang]) continue;
    languages.push({ code: lang, ...LANGUAGE_INFO[lang] });
    const translated = group(fetched[lang]);
    result[lang] = {};
    for (const s of sections) {
      const merged = zip(translated[s.id], arabic[s.id]);
      if (merged.length) result[lang][s.id] = merged;
    }
  }
  return {
    manifest: { sections, languages, total: ((primary && primary.hadiths) || []).length },
    sections: result,
  };
}

// For a collection rebuilt from the server's own pages, which arrive already
// paired with their Arabic.
export function mergeSections(collectionId, collected) {
  const entries = [];
  for (const [lang, bySection] of Object.entries(collected)) {
    for (const [sectionId, hadiths] of Object.entries(bySection)) {
      if (hadiths.length) entries.push([`${collectionId}:${lang}:${sectionId}`, hadiths]);
    }
  }
  return entries;
}

// ---- Reading ------------------------------------------------------------------

export async function localCollection(id) {
  const meta = await db.get('hadithMeta', id);
  if (!meta) return null;
  return {
    id: meta.id,
    name: meta.name,
    translator: meta.translator,
    sections: meta.sections || [],
    languages: meta.languages || [],
    total: meta.total || 0,
    offline: true,
  };
}

// Whether a language of this collection is on the phone.
export async function hasLanguage(id, lang) {
  const meta = await db.get('hadithMeta', id);
  return Boolean(meta && (meta.languages || []).some((l) => l.code === lang));
}

export async function localSection(id, sectionId, { page = 1, per = 25, lang = 'eng' } = {}, favoriteFont = 'QPC-Hafs') {
  const meta = await db.get('hadithMeta', id);
  if (!meta) return null;
  const section = (meta.sections || []).find((s) => String(s.id) === String(sectionId));
  if (!section) return null;
  const available = (meta.languages || []).map((l) => l.code);
  const code = available.includes(lang) ? lang : (available.includes('eng') ? 'eng' : available[0]);
  const hadiths = (await db.get('hadithSections', `${id}:${code}:${section.id}`)) || [];
  const pages = Math.max(1, Math.ceil(hadiths.length / per));
  const safePage = Math.min(Math.max(1, page), pages);
  return {
    collection: id,
    name: meta.name,
    language: { code, ...(LANGUAGE_INFO[code] || { label: code, dir: 'ltr' }) },
    section: { id: section.id, title: section.title },
    page: safePage,
    pages,
    per,
    total: hadiths.length,
    hadiths: hadiths.slice((safePage - 1) * per, safePage * per),
    favoriteFont,
    offline: true,
  };
}

export async function localFind(id, number, per = 25) {
  const meta = await db.get('hadithMeta', id);
  if (!meta) return null;
  const wanted = String(number).trim();
  if (!wanted) return null;
  const sections = meta.sections || [];
  const numeric = Number(wanted);
  const candidate = Number.isFinite(numeric) ? sections.find((s) => numeric >= s.first && numeric <= s.last) : null;
  const order = candidate ? [candidate, ...sections.filter((s) => s !== candidate)] : sections;
  const lang = (meta.languages || []).some((l) => l.code === 'eng') ? 'eng' : (meta.languages[0] || {}).code;
  for (const s of order) {
    const hadiths = (await db.get('hadithSections', `${id}:${lang}:${s.id}`)) || [];
    const index = hadiths.findIndex((h) => String(h.number) === wanted);
    if (index >= 0) {
      return { sectionId: s.id, sectionTitle: s.title, page: Math.floor(index / per) + 1, number: hadiths[index].number };
    }
  }
  return null;
}
