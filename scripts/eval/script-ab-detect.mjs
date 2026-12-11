// Detectors and scoring for the script A/B harness (scripts/eval/script-ab.mjs).
//
// HEURISTICS, not truth: each detector reads the spoken lines with word lists and simple position rules, so it can
// miss a feature that is phrased in an unusual way and can fire on a coincidence. Use the rates to compare A with B on
// the same cases, and read the side-by-side lines in the report before trusting any single number.
//
//   relate   one of the first two spoken lines talks to the viewer ("aap", "your") AND names a situation or a problem
//            (a problem word, or a situation cue such as "jab", "agar", "karte ho").
//   mistake  a line outside the hook scene names a mistake ("galti", "aksar log", "mistake", "avoid", "mat karo" ...).
//   loop     inside the last scene: 1 or 2 short lines (at most 14 words) after the call-to-action line, and the last
//            of them either reuses a content word of the recommended hook or carries a loop cue ("wapas", "phir se").
//   banned   fear/shock words, hype words, and "watch till the end" / "end tak" promises, anywhere in hooks or narration.
import { checkScriptQuality } from '../../src/qc/script-quality.js';
import { scriptRules } from '../../src/qc/script-rules.js';

const SENTENCE_SPLIT = /(?<=[.!?।])\s+/;
const AAP_MARKER = /\b(?:aap\w*|your|you)\b/i;
const PROBLEM_WORD = /\b(?:problem|dikkat|pareshan\w*|atak\w*|slow|fail\w*|error|bug|galti|kharab|band|nahi (?:chal\w*|ho\w*|kar\w*)|nuksaan|risk|khatra|scam|stuck|waste|time lag\w*)\b/i;
const SITUATION_CUE = /\b(?:jab|agar|jaise hi|kabhi|roz|aksar|har baar|baar baar|bar bar|karte ho|karte hain|rehte ho|lagta hai|if you|when you)\b/i;
const MISTAKE_WORD = /\b(?:galti|ghalti|mistakes?|aksar log|zyadatar log|log aksar|bachein|bachiye|bachna|avoid|mat karo|mat karna|mat karein|na karo)\b/i;
const CTA_VERB = /\b(?:follow|subscribe|comment|save|share|like|bookmark)\b/i;
const LOOP_CUE = /\b(?:wapas|waapas|phir se|dobara|shuru mein|pehli line|first line|back to|once again)\b/i;
const LOOP_MAX_LINES = 2;
const LOOP_MAX_WORDS = 14;
// Words that carry no topic (so a shared "karo" does not make a loop line).
const FILLER = new Set(['karo', 'karna', 'karne', 'kijiye', 'dekho', 'dekhna', 'video', 'tips', 'aise', 'wala', 'wali', 'wale', 'aapka', 'aapki', 'aapke', 'hain', 'hota', 'hoga', 'yeh', 'wahi', 'abhi', 'toh', 'phir', 'bhi', 'lekin', 'ke', 'liye', 'aur', 'ek']);

const FEAR_WORDS = /\b(?:darr\w*|dar jao\w*|khauf|khatarnaak|dangerous|scary|terrifying|horrifying|shocking|shocked|shock|hairan\w*|chaunk\w*|hosh ud\w*|tabah\w*|barbaad\w*|panic|nightmare)\b/gi;
const HYPE_WORDS = /\b(?:insane|crazy|game[- ]?changer|secret|guaranteed|mind[- ]?blowing|next[- ]level|viral|zabardast|jabardast|dhamaka\w*|unbelievable|must[- ]watch|epic)\b/gi;
const WATCH_END = [/\b(?:end|aakhir|akhir|ant|last)\s+tak\b/gi, /\b(?:till|until|to)\s+the\s+end\b/gi];

const sentencesOf = (text) => String(text ?? '').split(SENTENCE_SPLIT).map((s) => s.trim()).filter((s) => /[a-z]/i.test(s));
const wordsOf = (text) => String(text ?? '').split(/\s+/).filter(Boolean);
const matches = (re, text) => [...String(text ?? '').matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))].map((m) => m[0].toLowerCase());
const contentWords = (text) => new Set((String(text ?? '').toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !FILLER.has(w)));

/** Every spoken sentence of the script, scene by scene, in order. */
export function scriptLines(pkg) {
  return (pkg.scenes ?? []).flatMap((s) => sentencesOf(s.narration));
}

/** The viewer's own situation or problem within the first two lines. */
export function detectRelate(lines) {
  const hit = lines.slice(0, 2).find((l) => AAP_MARKER.test(l) && (PROBLEM_WORD.test(l) || SITUATION_CUE.test(l)));
  return { found: Boolean(hit), line: hit ?? null };
}

/** A mistake-to-avoid line anywhere outside the hook scene. */
export function detectMistake(pkg) {
  const lines = (pkg.scenes ?? []).filter((s) => s.role !== 'hook').flatMap((s) => sentencesOf(s.narration));
  const hit = lines.find((l) => MISTAKE_WORD.test(l));
  return { found: Boolean(hit), line: hit ?? null };
}

function ctaIndex(lines, action) {
  const byAction = action ? lines.findIndex((l) => new RegExp(`\\b${action}\\b`, 'i').test(l)) : -1;
  return byAction >= 0 ? byAction : lines.findIndex((l) => CTA_VERB.test(l));
}

/** One or two short lines after the call to action in the last scene, the last one linked back to the hook. */
export function detectLoop(pkg) {
  const scenes = pkg.scenes ?? [];
  const last = [...scenes].reverse().find((s) => s.role === 'cta') ?? scenes[scenes.length - 1];
  const lines = sentencesOf(last?.narration);
  const at = ctaIndex(lines, pkg.cta?.action);
  const after = at >= 0 ? lines.slice(at + 1) : [];
  if (after.length < 1 || after.length > LOOP_MAX_LINES) return { found: false, line: null };
  const closing = after[after.length - 1];
  if (wordsOf(closing).length > LOOP_MAX_WORDS) return { found: false, line: null };
  const hookText = pkg.hooks?.[pkg.recommendedHook ?? 0]?.text ?? sentencesOf(scenes[0]?.narration)[0] ?? '';
  const hookWords = contentWords(hookText);
  const linked = [...contentWords(closing)].some((w) => hookWords.has(w)) || LOOP_CUE.test(closing);
  return { found: linked, line: linked ? closing : null };
}

/** Fear/shock words, hype words and "watch till the end" promises in the hooks and the narration. */
export function detectBanned(pkg) {
  const text = [...(pkg.hooks ?? []).map((h) => h.text), ...(pkg.scenes ?? []).map((s) => s.narration)].join('\n');
  const fear = matches(FEAR_WORDS, text);
  const hype = matches(HYPE_WORDS, text);
  const watchEnd = WATCH_END.flatMap((re) => matches(re, text));
  return { fear, hype, watchEnd, total: fear.length + hype.length + watchEnd.length };
}

// Notes or emphasis the voice would read out: a "//" note (not the "://" of a link), *word* emphasis, [bracketed] directions.
const MARK = /(?<!:)\/\/|\*[a-z][^*\n]{0,30}\*|\[[^\]\n]{1,30}\]/gi;

/** Marks in the narration that are not spoken words, in the order they appear. */
export function detectMarks(pkg) {
  return (pkg.scenes ?? []).flatMap((s) => [...String(s.narration ?? '').matchAll(MARK)].map((m) => m[0]));
}

/** The existing script checks plus the heuristic features, banned hits and length of one script. Never mutates it. */
export function scoreScript(pkg, { wordsPerSecond = 2.5 } = {}) {
  const spoken = { ...pkg, language: 'hinglish' };
  const warnings = checkScriptQuality(spoken, { hinglish: true }).warnings;
  const findings = scriptRules(spoken, { wordsPerSecond });
  const words = (pkg.scenes ?? []).reduce((n, s) => n + wordsOf(s.narration).length, 0);
  return {
    quality: { pass: warnings.length === 0, warnings },
    rules: { pass: findings.length === 0, findings },
    features: {
      relate: detectRelate(scriptLines(pkg)).found,
      mistake: detectMistake(pkg).found,
      loop: detectLoop(pkg).found,
    },
    banned: detectBanned(pkg),
    marks: detectMarks(pkg),
    words,
    seconds: Math.round(words / wordsPerSecond),
  };
}
