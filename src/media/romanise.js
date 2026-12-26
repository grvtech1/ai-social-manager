// Devanagari → Hinglish (Latin script), offline: speech engines write Hindi words in Devanagari, his scripts and
// captions are Hinglish in Latin script. Common words are spelled the way Indian creators write them ("hai",
// "mein", "kya", "hoon"); other words go letter by letter with Hindi schwa deletion ("naam", "samajhna",
// "zaroorat"). Latin tokens (English words, names, numbers) pass through unchanged.
import { loanWord } from './loan-words.js';

const WORDS = Object.freeze({
  'है': 'hai', 'हैं': 'hain', 'में': 'mein', 'मैं': 'main', 'यह': 'ye', 'ये': 'ye', 'वह': 'woh', 'वो': 'woh', 'नहीं': 'nahi',
  'क्या': 'kya', 'हूँ': 'hoon', 'हूं': 'hoon', 'हो': 'ho', 'को': 'ko', 'का': 'ka', 'की': 'ki', 'के': 'ke', 'से': 'se',
  'पर': 'par', 'और': 'aur', 'भी': 'bhi', 'तो': 'to', 'ही': 'hi', 'कि': 'ki', 'बहुत': 'bahut', 'एक': 'ek', 'अपना': 'apna',
  'अपने': 'apne', 'अपनी': 'apni', 'आप': 'aap', 'आपका': 'aapka', 'आपको': 'aapko', 'तुम': 'tum', 'हम': 'hum', 'मुझे': 'mujhe',
  'तुम्हें': 'tumhe', 'उसमें': 'usmein', 'इसमें': 'ismein', 'इसका': 'iska', 'उसका': 'uska', 'इसे': 'ise', 'उसे': 'use',
  'जैसे': 'jaise', 'बस': 'bas', 'अब': 'ab', 'कौन': 'kaun', 'बार': 'baar', 'हर': 'har', 'वहाँ': 'wahan', 'वहां': 'wahan',
  'यहाँ': 'yahan', 'यहां': 'yahan', 'कैसे': 'kaise', 'क्यों': 'kyun', 'कब': 'kab', 'कहाँ': 'kahan', 'कहां': 'kahan',
  'पहले': 'pehle', 'बाद': 'baad', 'सब': 'sab', 'कुछ': 'kuch', 'ज़्यादा': 'zyada', 'ज्यादा': 'zyada', 'कम': 'kam',
  'अच्छा': 'achha', 'अच्छे': 'achhe', 'अच्छी': 'achhi', 'ठीक': 'theek', 'लेकिन': 'lekin', 'क्योंकि': 'kyunki',
  'मतलब': 'matlab', 'सिर्फ': 'sirf', 'सिर्फ़': 'sirf', 'ख़त्म': 'khatam', 'खत्म': 'khatam', 'देते': 'dete', 'देता': 'deta',
  'करके': 'karke', 'करने': 'karne', 'करना': 'karna', 'करो': 'karo', 'कर': 'kar', 'करता': 'karta', 'करते': 'karte',
  'वाला': 'wala', 'वाली': 'wali', 'वाले': 'wale', 'जाता': 'jaata', 'जाती': 'jaati', 'जाते': 'jaate', 'जानती': 'jaanti',
  'जानता': 'jaanta', 'मिलता': 'milta', 'मिलती': 'milti', 'मिलेगा': 'milega', 'आएगा': 'aayega', 'आयेगा': 'aayega',
  'काम': 'kaam', 'नाम': 'naam', 'छोटे': 'chhote', 'छोटा': 'chhota', 'बड़ा': 'bada', 'बड़े': 'bade', 'दो': 'do',
  'सकते': 'sakte', 'सकता': 'sakta', 'सकती': 'sakti', 'रहा': 'raha', 'रही': 'rahi', 'रहे': 'rahe', 'था': 'tha', 'थी': 'thi',
  'थे': 'the', 'गया': 'gaya', 'गई': 'gayi', 'चाहिए': 'chahiye', 'साथ': 'saath', 'लिए': 'liye', 'लिये': 'liye',
  'दोस्तों': 'doston', 'आज': 'aaj', 'अगर': 'agar', 'तब': 'tab', 'फिर': 'phir', 'हाँ': 'haan', 'हां': 'haan', 'यानी': 'yaani',
  'दिखाऊंगा': 'dikhaunga', 'दिखाऊँगा': 'dikhaunga', 'बताऊंगा': 'bataunga', 'बताऊँगा': 'bataunga', 'लिखो': 'likho',
  'लिखोगे': 'likhoge', 'लिख': 'likh', 'बताओ': 'batao', 'बताइए': 'bataiye', 'खोलो': 'kholo', 'झंझट': 'jhanjhat',
  'देखो': 'dekho', 'सुनो': 'suno', 'समझो': 'samjho', 'चलो': 'chalo', 'आओ': 'aao', 'जाओ': 'jao', 'दिखाओ': 'dikhao',
});
const CONSONANTS = Object.freeze({
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th',
  'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh',
  'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y',
});
const SIGNS = Object.freeze({ 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' });
const VOWELS = Object.freeze({ 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o' });
const NUKTA = '़';
const VIRAMA = '्';
const NASAL = new Set(['ं', 'ँ']);
const DEVANAGARI = /[ऀ-ॿ]/;

/** One Devanagari word, letter by letter, with Hindi schwa deletion. */
function letters(word) {
  const units = [];
  const chars = [...word.normalize('NFC')];
  for (let i = 0; i < chars.length; i += 1) {
    let ch = chars[i];
    if (chars[i + 1] === NUKTA) {
      ch = `${ch}${NUKTA}`.normalize('NFC');
      i += 1;
    }
    if (CONSONANTS[ch] !== undefined) units.push({ c: CONSONANTS[ch], v: null, n: false });
    else if (SIGNS[ch] !== undefined && units.length) units[units.length - 1] = { ...units[units.length - 1], v: SIGNS[ch] };
    else if (ch === VIRAMA && units.length) units[units.length - 1] = { ...units[units.length - 1], v: '' };
    else if (NASAL.has(ch) && units.length) units[units.length - 1] = { ...units[units.length - 1], n: true };
    else if (VOWELS[ch] !== undefined) units.push({ v: VOWELS[ch], n: false });
  }
  // The inherent "a" is dropped at the end of a word, and before a consonant that carries its own vowel sign
  // when a vowel comes before it (V C[a] C V: "samajhna"); "zaroorat" keeps it (the last letter's own "a" goes).
  const spoken = units.map((u, i) => {
    if (u.c === undefined || u.v !== null) return u;
    if (i === units.length - 1) return units.length > 1 ? { ...u, v: '' } : u;
    const prev = units[i - 1];
    const next = units[i + 1];
    const prevHasVowel = prev && (prev.c === undefined || prev.v !== '');
    const nextHasOwnVowel = next && next.c !== undefined && next.v !== null && next.v !== '';
    return prevHasVowel && nextHasOwnVowel ? { ...u, v: '' } : u;
  });
  // Hinglish shortens a long vowel before another vowel ("bataao" → "batao", "dikhaaoonga" → "dikhaunga").
  return spoken.map((u) => `${u.c ?? ''}${u.v === null ? 'a' : u.v}${u.n ? 'n' : ''}`).join('')
    .replace(/aa(?=[aeiou])/g, 'a').replace(/([aeiou])oo/g, '$1u')
    .replace(/aa$/, 'a').replace(/ee$/, 'i').replace(/aai$/, 'ai');
}

/** True when one of the lists spells this Devanagari word: nothing else may then change it. */
export const listedWord = (word) => Boolean(loanWord(word)) || Object.hasOwn(WORDS, word.normalize('NFC'));

/** A spoken word (may carry punctuation) → Hinglish in Latin script; Latin words come back unchanged. */
export function romaniseToken(token) {
  const t = String(token ?? '');
  if (!DEVANAGARI.test(t)) return t;
  // The outer groups exclude the joiners (U+200C/U+200D) too: when both sides could take them, a long run of joiners
  // backtracked for seconds (security review, 18 Oct). A word that does not match goes letter by letter below.
  const m = t.match(/^([^\u0900-\u097F\u200C\u200D]*)([\u0900-\u097F\u200C\u200D]+)([^\u0900-\u097F\u200C\u200D]*)$/);
  if (!m) return [...t].map((c) => (DEVANAGARI.test(c) ? letters(c) : c)).join('');
  const [, pre, word, post] = m;
  return `${pre}${loanWord(word) ?? WORDS[word.normalize('NFC')] ?? letters(word)}${post}`;
}

export const romaniseText = (text) => String(text ?? '').split(/(\s+)/).map((t) => (/\s/.test(t) ? t : romaniseToken(t))).join('');
export const hasDevanagariText = (text) => DEVANAGARI.test(String(text ?? ''));
