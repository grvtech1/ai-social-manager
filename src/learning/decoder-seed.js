// The decoder's starting table: how he says things (his own phrases in reviews 84–104 and their spelling
// variants), each to a tag of registry.js TAGS. Matched on normalised text (decode.js normalise: lower case,
// Devanagari in Latin letters, spelling variants folded to one form). Entries are tried in order, and the longer
// phrases come first so "tez awaaz" (loud) is never read as "tez" (fast). An entry with `unless` is cancelled when
// that also matches the same clause ("tez nahi tha": it was not fast); where "nahi" is the problem itself
// ("awaaz nahi aayi") it is part of the pattern.

/** Spelling variants → one form (whole words). */
export const VARIANTS = Object.freeze({
  nhi: 'nahi', nahin: 'nahi', nai: 'nahi', ni: 'nahi', nhin: 'nahi',
  thodi: 'thoda', thora: 'thoda', thori: 'thoda', thodaa: 'thoda',
  bhot: 'bahut', bohot: 'bahut', bahot: 'bahut', boht: 'bahut',
  kyu: 'kyun', kyon: 'kyun', kyo: 'kyun',
  aya: 'aaya', aayi: 'aaya', ayi: 'aaya', aye: 'aaya', aaye: 'aaya', aai: 'aaya', aayaa: 'aaya', aaee: 'aaya',
  awaz: 'awaaz', aawaz: 'awaaz', aawaaz: 'awaaz', aavaaz: 'awaaz', avaaz: 'awaaz', awaj: 'awaaz', aawaj: 'awaaz',
  gaayab: 'gayab', ghayab: 'gayab', gaayb: 'gayab', gayaab: 'gayab',
  dheemi: 'dheema', dhima: 'dheema', dhimi: 'dheema', dheeme: 'dheema', dhime: 'dheema', dheere: 'dheema', dhire: 'dheema', dheeree: 'dheema',
  tej: 'tez', teji: 'tez', tezi: 'tez',
  safaid: 'safed', safeed: 'safed', sufaid: 'safed',
  lakir: 'lakeer', lakiir: 'lakeer', lakeere: 'lakeer',
  pati: 'patti', pattee: 'patti',
  kinare: 'kinara', kinaare: 'kinara', kinaara: 'kinara',
  acha: 'achha', accha: 'achha', achchha: 'achha', achaa: 'achha', achhi: 'achha',
  shi: 'sahi', sahee: 'sahi',
  badiya: 'badhiya', badhia: 'badhiya', badhiyaa: 'badhiya', bdhiya: 'badhiya',
  jodo: 'jod', jode: 'jod', joda: 'jod', jodna: 'jod', jodd: 'jod',
  chhut: 'chhoot', chhuta: 'chhoot', chhoota: 'chhoot', chhute: 'chhoot', chhoote: 'chhoot',
  aankhen: 'aankh', ankh: 'aankh', aankho: 'aankh', ankhen: 'aankh',
  khaali: 'khali', khaalee: 'khali',
  kharaab: 'kharab', kharb: 'kharab',
  zyada: 'jyada', jada: 'jyada', zada: 'jyada', jyaada: 'jyada', zyaada: 'jyada',
  raftar: 'raftaar', speeed: 'speed',
  theek: 'thik', thick: 'thik', theekh: 'thik', tik: 'thik',
  dikhao: 'dikha', dikhaao: 'dikha', dikhana: 'dikha', dikhaya: 'dikha',
  hai: 'hai', he: 'hai', h: 'hai',
});

const NOT = '(?:nahi|na|not|no|mat)';

/**
 * [{ tag, pattern, unless? }]: pattern and unless are regular expressions on normalised text (word bounded).
 * Order matters: the first entries win their words (see decode.js).
 */
export const SEED = Object.freeze([
  // Sound first: "tez awaaz" is loud, "awaaz nahi aayi" is missing.
  { tag: 'audio_missing', pattern: /\b(?:awaaz|voice|sound|audio)\s+(?:hi\s+)?(?:nahi|missing|gayab|nahi\s+aaya|band)\b|\bno\s+(?:voice|sound|audio)\b|\bmute\b|\bsunai\s+nahi\s+(?:de|diya|aaya)\b/ },
  { tag: 'audio_loud', pattern: /\b(?:tez|jyada|bahut)\s+(?:loud|awaaz)\b|\btoo\s+loud\b|\bloud\s+(?:hai|tha|lag)\b|\bawaaz\s+(?:jyada|tez|bahut\s+tez)\b/ },
  { tag: 'audio_quiet', pattern: /\b(?:dheema|kam)\s+awaaz\b|\bawaaz\s+(?:kam|dheema)\b|\btoo\s+quiet\b|\bquiet\s+(?:hai|tha)\b/ },
  { tag: 'word_cut', pattern: /\b(?:word|shabd|lafz)\s+(?:kat|cut|clip)|\bkat\s+gaya\b|\badhoora\b|\bclipped\b|\bcut\s+off\b/ },
  // Speed: unsure wording asks; plain wording decides.
  { tag: 'pace_unsure', pattern: /\b(?:speed|pace|pacing|raftaar)\s+(?:thoda\s+)?(?:off|ajeeb|gadbad|weird|odd|sahi\s+nahi|thik\s+nahi)\b|\b(?:speed|pacing)\s+(?:feels|seems)\s+(?:slightly\s+)?off\b/ },
  { tag: 'pace_down', pattern: /\b(?:tez|fast|rush(?:ed|ing)?|jaldi|hurried|bhaag)\b|\b1\.1[0-9]x?\b/, unless: new RegExp(`\\b(?:tez|fast|rush(?:ed)?|jaldi)\\s+${NOT}\\b|\\b(?:not|nahi)\\s+(?:too\\s+)?(?:tez|fast|rush(?:ed)?)\\b`) },
  { tag: 'pace_up', pattern: /\b(?:dheema|slow|drag(?:ging)?|bore|boring|khinch)\b/, unless: new RegExp(`\\b(?:dheema|slow)\\s+${NOT}\\b|\\bnot\\s+(?:too\\s+)?slow\\b`) },
  // The story: something missing.
  { tag: 'story', pattern: /\b(?:gayab|missing|chhoot)\b|\b(?:part|segment|hissa|line|scene|form|kahani|story|case)\s+(?:\w+\s+)?(?:nahi\s+(?:aaya|hai|dikha)|missing|gayab)\b|\bnot\s+present\b|\bleft\s+out\b/, unless: new RegExp(`\\b(?:gayab|missing)\\s+${NOT}\\b|\\bnothing\\s+(?:is\\s+)?missing\\b`) },
  // The hook before length: "hook bahut lamba" is about the hook.
  { tag: 'hook_face', pattern: /\bhook\s+(?:pe|par|me|mein)\s+(?:chehra|face)\b|\bface\s+on\s+the\s+hook\b/ },
  { tag: 'hook_long', pattern: /\bhook\s+(?:bahut\s+)?(?:lamba|long|chhota\s+karo)\b/ },
  { tag: 'length', pattern: /\b(?:60|sixty)\s*(?:sec|second|minute)|\bbahut\s+lamba\b|\btoo\s+long\b|\bchhota\s+kar\s+diya\b|\bcut\s+short\b|\blimit\b/ },
  // Joins and cuts.
  { tag: 'cut_style', pattern: /\b(?:jod|transitions?|connections?|jhatka|jumps?|cuts?)\b/, unless: new RegExp(`\\b(?:jod|transitions?|cuts?)\\s+(?:thik|sahi|achha|badhiya)\\b(?!\\s+${NOT})`) },
  // Picture problems.
  { tag: 'blank_band', pattern: /\bsafed\s+patti\b|\bwhite\s+(?:band|space|area|strip)\b|\bkhali\s+(?:jagah|card|patti)\b|\bblank\s+(?:band|space|area)\b|\bhalf\s+empty\b/ },
  { tag: 'edge', pattern: /\bsafed\s+lakeer\b|\bwhite\s+(?:line|edge|outline)\b|\bkinara\b|\bhalo\b|\boutline\b/ },
  { tag: 'literal', pattern: /\bmetaphor\b|\bliteral\b|\bseedha\s+dikha\b|\bjo\s+bol\s+raha\s+(?:hun|hu|hoon)\s+(?:wahi|wo)\s+dikha\b/ },
  { tag: 'cover_eyes', pattern: /\baankh\s+band\b|\beyes?\s+(?:closed|band|half)\b|\bblink\b/ },
  { tag: 'look_polish', pattern: /\b(?:colou?r|polish|sharp(?:er)?|noise|grain|dull|blurr?y?|exposure|bright(?:ness)?)\b/ },
  { tag: 'background', pattern: /\b(?:background|bg|bookshelf|room|deewar|wall)\b/ },
  { tag: 'layout', pattern: /\b(?:upar|upper|neeche|niche|top|bottom)\b.*\b(?:face|chehra|b\s?roll|clip|motion)\b|\b(?:face|chehra|b\s?roll|clip)\b.*\b(?:upar|upper|neeche|niche)\b|\bhalf\s+screen\b|\bsplit\b/ },
  { tag: 'good', pattern: /\b(?:achha|badhiya|mast|perfect|zabardast|great|nice|love|awesome)\b|\bsahi\s+hai\b|\bthik\s+hai\b|\bpasand\s+aaya\b/, unless: new RegExp(`\\b(?:achha|badhiya|sahi|thik)\\s+(?:hai\\s+)?${NOT}\\b|\\b${NOT}\\s+(?:achha|badhiya|sahi|thik)\\b`) },
]);

/** The chips shown when his words are unsure or unknown: the choices he picks from (never a guess). */
export const CHIPS = Object.freeze({
  pace_unsure: { question: 'The speed: too fast or too slow?', chips: [['pace_down', 'Too fast (make it slower)'], ['pace_up', 'Too slow (make it faster)']] },
  unknown: { question: 'What is it about?', chips: [['story', 'A part of the story is missing'], ['pace_down', 'Too fast'], ['pace_up', 'Too slow'], ['cut_style', 'The cuts and joins'], ['audio_missing', 'The sound'], ['look_polish', 'Colour and sharpness'], ['layout', 'What is on top and what is below'], ['good', 'I liked it']] },
});
