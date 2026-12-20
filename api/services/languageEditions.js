// The Qur'an translation that goes with each app language.
//
// When a reader chooses the app's language, the main translation in the
// reader follows it: English, Tamil or Urdu. These are the editions offered
// for that, as the "id:language:author" values the settings store (the ids
// and names are the ones in the editions list the reader's settings use,
// fawazahmed0/quran-api).
//
// One edition per language is a choice, not a ruling: every other edition
// stays available in Settings > Quran.

const EDITIONS = {
    en: "eng-abdullahyusufal:English:Abdullah Yusuf Ali",
    ta: "tam-abdulhameedbaqa:Tamil:Abdulhameed Baqavi",
    ur: "urd-fatehmuhammadja:Urdu:Fateh Muhammad Jalandhry"
};

// What a new reader starts with (services/userData.js defaults): English as
// the primary translation, with Tamil beside it.
const DEFAULT_EDITIONS = [EDITIONS.en, EDITIONS.ta];

const idOf = (value) => String(value || "").split(":")[0];

function editionFor(language) {
    return Object.prototype.hasOwnProperty.call(EDITIONS, language) ? EDITIONS[language] : null;
}

// The reader's editions after choosing `language`.
//
//   current   the editions they have now, in order
//   fresh     true when this is the first-time setup: a reader who has never
//             chosen editions themselves (the list is still the defaults, or
//             just the edition of a language they tried a moment ago) ends up
//             with their language's edition only, or, for English, with the
//             defaults (English and Tamil)
//
// Otherwise nothing is taken away: the language's edition is added if it is
// not there, and becomes the primary one.
function chosen({ current, language, fresh = false, defaultEdition = EDITIONS.en }) {
    const edition = editionFor(language);
    if (!edition) return null;
    const list = (Array.isArray(current) ? current : []).filter(Boolean);
    const given = [defaultEdition, ...Object.values(EDITIONS)].map(idOf);
    const untouched = list.length <= DEFAULT_EDITIONS.length && list.every((value) => given.includes(idOf(value)));

    if (fresh && untouched) {
        if (language === "en") return { favoriteEdition: [...DEFAULT_EDITIONS], primaryTranslation: edition };
        return { favoriteEdition: [edition], primaryTranslation: edition };
    }
    const have = list.find((value) => idOf(value) === idOf(edition));
    return {
        favoriteEdition: have ? list : [...list, edition],
        primaryTranslation: have || edition
    };
}

module.exports = { EDITIONS, DEFAULT_EDITIONS, editionFor, chosen };
