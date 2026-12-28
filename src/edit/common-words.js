// Is this a common word of Hinglish speech or English, however it is spelled? The sound rules that finish heard words
// (heard-finish.js) never touch one, and a word that is in no list is one to check (heard-check.js). The words are in
// config/common-words.json; the forms of the verbs and of the English words are made here. Pure.
import LISTS from '../../config/common-words.json' with { type: 'json' };

const words = (text) => text.split(' ');
const AFTER_CONSONANT = words('na ne ni ta te ti o e ein i a ke kar iye iyega unga ungi enge engi ega egi oge ogi wa wata wate wana wane wao ata ate ati ana ane aya aye ayi ao'); // hinglish-ok: endings of verbs
const AFTER_VOWEL = words('na ne ni ta te ti o e ye ya yi i ein yein ke kar unga ungi enge yenge engi ega yega egi yegi oge ogi iye iyega wa wana'); // hinglish-ok: endings of verbs

/** The letters of a word, small. */
export const bare = (text) => String(text).toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{M}\p{N}]/gu, '');

/** One form for the ways one Hinglish word is spelled: "zyaada" and "jyada", "wahan" and "waha", "karein" and "kare". */
export const folded = (word) => {
  const w = word.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/w/g, 'v').replace(/z/g, 'j').replace(/ph/g, 'f').replace(/([a-z])\1+/g, '$1').replace(/([aeiou])y(?=[aeiou])/g, '$1');
  return w.length > 3 ? w.replace(/(?<=[aeiou])n$/, '') : w;
};

export const verbForms = (stem) => [stem, ...(/[aeiou]$/.test(stem) ? AFTER_VOWEL : AFTER_CONSONANT).map((end) => stem + end)];
const HINGLISH_WORDS = [...LISTS.hinglish.flatMap(words), ...words(LISTS.stems).flatMap(verbForms)];
const HINGLISH = new Set(HINGLISH_WORDS.map(folded));
const ENGLISH_WORDS = LISTS.english.flatMap(words).map(bare);
const ENGLISH = new Set(ENGLISH_WORDS);

const ENDINGS = [[/ies$/, 'y'], [/ied$/, 'y'], [/iest$/, 'y'], [/ier$/, 'y'], [/ily$/, 'y'], [/(?:es|ed|er|est|ing|en|or)$/, ''], [/(?:es|ed|er|est|ing|or|ion|able)$/, 'e'], [/(?:s|ly|d|ness|ment|ful|less)$/, ''], [/([a-z])\1(?:ed|ing|er|est)$/, '$1']];
export const isEnglish = (w) => ENGLISH.has(w) || (w.length > 3 && ENDINGS.some(([end, to]) => end.test(w) && ENGLISH.has(w.replace(end, to))));

/** Whether a word (any punctuation on it) is in the lists, in any usual spelling. */
const known = (w) => isEnglish(w) || HINGLISH.has(folded(w));
export const isCommon = (text) => known(bare(text)) || (/\w-\w/.test(text) && String(text).split('-').map(bare).filter(Boolean).every(known));

/** Every common word as it is usually spelled, for finding the one that a wrong word sounds like. */
export const COMMON_WORDS = Object.freeze([...new Set([...HINGLISH_WORDS, ...ENGLISH_WORDS])]);
/** The ones written down as they are, without the forms made from a verb. */
export const EVERYDAY = new Set([...LISTS.hinglish.flatMap(words), ...ENGLISH_WORDS]);
/** Well-known places with long names: safe to know by their sound. */
export const PLACES = Object.freeze(words(LISTS.places).map((p) => p.replaceAll('_', ' ')));
export const sameSpelling = (a, b) => folded(bare(a)) === folded(bare(b));
