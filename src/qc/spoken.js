// Lines that sound unfinished when spoken. Hindi puts the verb last ("…milta hai", "…kar sakte
// ho"), so a Hinglish line that stops on a noun reads like a caption, not like speech:
// "Ek setting, aur ye jhanjhat khatam." / "Indian examples do, chhote answers." Questions and short
// spoken reactions ("Bas.", "Zaroori nahi.") are fine. Advice, never a blocker.

// Helpers and forms that finish a clause on their own.
const VERB_WORDS = new Set([
  'hai', 'hain', 'ho', 'hoon', 'hu', 'hun', 'tha', 'thi', 'the', 'hoga', 'hogi', 'honge', 'hota', 'hoti', 'hote', 'hua', 'hui', 'hue',
  'chahiye', 'do', 'lo', 'de', 'le', 'dena', 'lena', 'karna', 'jao', 'aao', 'chalo', 'suno', 'liya',
  // Short pasts that drop a vowel from the stem (nikal → nikla), so no stem + ending spells them.
  'nikla', 'nikli', 'nikle', 'gira', 'giri', 'gire', 'phansa', 'phansi', 'phanse', 'utra', 'utri', 'utre', 'atka', 'atki', 'atke',
]);
// Verb stems, then the endings that make them a spoken verb (karo, kholo, milta, bataya, rakhte).
// No "liy": "ke liye" means "for", it does not finish a clause.
const STEMS = [
  'kar', 'kr', 'khol', 'likh', 'dekh', 'bata', 'bol', 'sun', 'padh', 'parh', 'rakh', 'ruk', 'soch', 'mil', 'lag', 'laga', 'chal', 'chala',
  'bana', 'ban', 'maang', 'mang', 'chhod', 'chod', 'bhej', 'daal', 'dal', 'pooch', 'poochh', 'puch', 'samajh', 'samjh', 'samjha',
  'seekh', 'sikh', 'sikha', 'bach', 'bhool', 'bhul', 'chun', 'dhoondh', 'dhundh', 'dikh', 'dikha', 'dikhla', 'bula', 'jaan', 'jan',
  'pahunch', 'baith', 'uth', 'badal', 'bhar', 'jod', 'tod', 'kha', 'pi', 'maan', 'man', 'pakad', 'sambhal', 'sakt', 'sak', 'pad', 'rah',
  'reh', 'keh', 'kah', 'aa', 'ja', 'jaa', 'de', 'le', 'ho', 'ga', 'gay', 'kiy', 'diy', 'nikal', 'nikla', 'gin', 'chhup', 'sudhar', 'jaanch',
  'daba', 'dab', 'hata', 'utha', 'suna', 'chalay', 'gir', 'phans', 'utar', 'atak', 'kaat', 'kat',
];
const ENDINGS = 'o|iye|ie|na|ne|ni|ta|ti|te|a|i|e|ya|yi|ye|ke|kar|ga|gi|nge|ega|egi|enge|oge|ogi|unga|ungi';
const STEM_VERB = new RegExp(`^(${STEMS.join('|')})(${ENDINGS})$`);
// Future, polite and "-ao" imperative forms are verbs whatever the stem: aayega, dikhaunga,
// kariye, dabao, lagao.
const FORM_VERB = /^[a-z]{2,}(ega|egi|enge|oge|ogi|unga|ungi|iyega|iye)$|^[a-z]{3,}ao$/;
// A whole English sentence inside a Hinglish script is judged by English grammar, not this check.
const ENGLISH_CUE = /\b(is|are|was|were|am|will|can|could|would|should|have|has|had|does|did|we|i|it's|let's|you're|i'm)\b/;
const HINDI_CUE = /\b(hai|hain|ka|ki|ke|ko|mein|se|aur|toh|ye|yeh|woh|nahi|kya|bhi|ab|jo)\b/;
// Short replies people really say: "Bas.", "Zaroori nahi.", "Bas itna hi.", "Bilkul."
const REACTION_END = /^(bas|nahi|nahin|hi|haan|bilkul|pakka|sach|yaar|accha|achha|theek)$/;

const words = (t) => String(t).toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).filter(Boolean);
/** True for a Hinglish verb or helper (karo, milta, hai, bataunga): a spoken line ends on one. */
export const isVerb = (w) => VERB_WORDS.has(w) || STEM_VERB.test(w) || FORM_VERB.test(w);
const hasVerb = (t) => words(t).some(isVerb);

// An end mark ends a sentence only before a space or the end of the text: the dot in "LTX 2.5", "6.8 second" or
// "ƒ1.8" ends nothing (18 Oct 2026: "Iska naam LTX 2." was flagged as a line with no verb), and neither does the dot
// of a short form such as "vs." or "Rs.".
const SHORT_FORM = /(?:^|\s)(?:vs|rs|dr|mr|mrs|ms|no|approx|e\.g|i\.e)\.$/i;

/** Split narration into sentences, keeping each one's end mark. */
function sentences(text) {
  const out = [];
  for (const part of String(text).split(/(?<=[.!?।])\s+/)) {
    if (out.length && SHORT_FORM.test(out.at(-1))) out[out.length - 1] += ` ${part}`;
    else out.push(part);
  }
  return out.map((s) => s.trim()).filter((s) => /[a-z]/i.test(s));
}

/** Why one spoken sentence sounds unfinished, or null when it sounds complete. */
export function unfinished(sentence) {
  const s = sentence.trim();
  if (/\?\s*$/.test(s)) return null;
  const all = words(s);
  if (!all.length) return null;
  const plain = all.join(' ');
  if (ENGLISH_CUE.test(plain) && !HINDI_CUE.test(plain)) return null;
  if (!hasVerb(s)) {
    if (all.length <= 3 && REACTION_END.test(all.at(-1))) return null;
    return 'has no verb';
  }
  const tail = s.split(/[,;]/).at(-1);
  return words(tail).length && !hasVerb(tail) ? `trails off after the verb ("${tail.trim().replace(/[.!।]+$/, '')}")` : null;
}

/** [{ scene, sentence, reason }] for every Hinglish line that would sound unfinished. */
export function unfinishedLines(pkg) {
  return (pkg.scenes ?? []).flatMap((scene, i) => sentences(scene.narration ?? '')
    .map((sentence) => ({ scene: i + 1, sentence, reason: unfinished(sentence) }))
    .filter((x) => x.reason));
}

// Real speech mixes a two-word check-in ("Theek hai?") with a long explanation. On 8 Oct his
// takes varied by a coefficient of 0.48–1.09; the 7 Oct scripts, every line 7–14 words, by
// 0.11–0.19, and that sameness is what makes a script sound read out.
const RHYTHM_MIN_SENTENCES = 8;
const RHYTHM_MIN_CV = 0.3;

/** Sentence-length spread of the narration: { n, mean, min, max, cv } (cv = sd / mean). */
export function rhythm(pkg) {
  const lengths = (pkg.scenes ?? []).flatMap((scene) => sentences(scene.narration ?? '')).map((s) => words(s).length).filter(Boolean);
  if (!lengths.length) return { n: 0, mean: 0, min: 0, max: 0, cv: 0 };
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const sd = Math.sqrt(lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length);
  return { n: lengths.length, mean, min: Math.min(...lengths), max: Math.max(...lengths), cv: sd / mean };
}

/** QC check: Hinglish lines that are all the same length sound read, not said. */
export function rhythmCheck(pkg) {
  if (pkg.language !== 'hinglish') return null;
  const r = rhythm(pkg);
  if (r.n < RHYTHM_MIN_SENTENCES) return null;
  const base = { id: 'writing.rhythm', group: 'Human', label: 'Lines vary like real speech' };
  if (r.cv >= RHYTHM_MIN_CV) return { ...base, status: 'pass', detail: `Sentences run ${r.min}–${r.max} words (spread ${r.cv.toFixed(2)}).`, fix: null };
  return {
    ...base,
    status: 'warn',
    detail: `Every sentence is ${r.min}–${r.max} words (spread ${r.cv.toFixed(2)}, his own speech 0.48+): it will sound read out.`,
    fix: 'Mix lengths the way he talks: a short check-in ("Theek hai?", "Bas."), a normal line, and one longer explanation with "matlab" or "jaise". Or give him talking points for that part and let him say it in his own words.',
  };
}

/** QC check for Hinglish narration; null for other languages (the patterns are Hindi grammar). */
export function spokenCheck(pkg) {
  if (pkg.language !== 'hinglish') return null;
  const lines = unfinishedLines(pkg);
  const base = { id: 'writing.spoken', group: 'Human', label: 'Every line sounds finished when spoken' };
  if (!lines.length) return { ...base, status: 'pass', detail: 'Each line ends on a verb, a question or a short spoken reply.', fix: null };
  return {
    ...base,
    status: 'warn',
    detail: lines.slice(0, 4).map((l) => `scene ${l.scene}: "${l.sentence}" ${l.reason}`).join('; ') + (lines.length > 4 ? `; and ${lines.length - 4} more` : ''),
    fix: 'Finish each line the way you would say it to a friend: end on the verb (…hai, …karo, …milega) or ask it as a question. Too long? Cut a point, not the grammar.',
  };
}
