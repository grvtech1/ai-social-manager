// The cover's hook decides whether people stop on a post. The AI writes three, each from another angle (a number or
// result, the reader's pain as a question, curiosity or a contrast); the app keeps the one these rules score best and
// offers the others in the editor, one press to swap (his 17 Oct ask: "achhe se dikhe, engaging ho").
// The rules are the video hook check's (src/qc/hook.js: talk to the viewer, no brand name first, an open loop) plus what
// stops a scroll on a still picture: a number, a stake (time, money, a mistake, a risk), few words, no hype.
import { ADDRESS, LOOP, NAME_FIRST } from '../qc/hook.js';
import { ANGLES, NO_EVIDENCE, claimSupported, hookOffer, makeHookChoice, renewChoice, specUnits } from '../content/hook-answer.js';
import { accentWords, slideLineOk } from './spec.js';

// The most words each look's cover can show big (templates/prompts.js says the same to the AI).
export const HOOK_WORDS = Object.freeze({ classic: 8, breaking: 8, chat: 7, quiz: 9, mistake: 9, top3: 7 });
// A score this high is a hook that does its job (the value check's line).
export const HOOK_PASS = 4;

// Digits, a share, a price, or a number word that cannot be read as anything else ("do" and "ek" also mean "give"/"a").
const NUMBER = /\d|%|₹|\b(teen|chaar|paanch|chhe|saat|aath|nau|das|bees|sau|hazaar|lakh|crore|three|four|five|seven|ten|hundred|thousand|million|half|aadha|double|dugna)\b/i;
const CURIOUS = /\?|\b(kya|kaise|kyun|kyon|kaun|kaunsa|kaunsi|kab|kahan|kitna|kitne|kitni|why|how|what|which)\b/i;
// What the reader can win or lose: time, money, a job or exam, a mistake, a risk, a truth.
const STAKES = /\b(galti|galtiyan|mistakes?|khatra|khatarnak|danger|dangerous|fraud|scam|jhooth|jhootha|sach|truth|bachao|bachaye|bachega|bachenge|save|free|muft|seconds?|minutes?|min|ghante|ghanta|paise|rupaye|rupay|salary|naukri|jobs?|boss|exam|marks|jaldi|fast|aasaan|easy|mat|never|kabhi nahi|bina|without|chhupa|warning|alert)\b/i;
const HYPE = /\b(insane|crazy|game.?changer|secret|guaranteed|shocking|mind.?blowing|unbelievable|jaw.?dropping|100% guaranteed)\b/i;

/** Plain words of a hook (stars removed). */
const wordsOf = (text) => accentWords(text).map((w) => w.w);

/**
 * How well a hook stops a scroll: { score, words, notes, has: { address, number, question, stakes, loop } }.
 * Advice only: the hook he writes or picks always stays.
 */
export function scoreHook(text, { kind = 'daily', template = 'classic' } = {}) {
  const words = accentWords(text);
  if (!words.length) return { score: -10, words: 0, notes: ['the hook is empty'], has: {} };
  const plain = words.map((w) => w.w).join(' ');
  const max = HOOK_WORDS[template] ?? HOOK_WORDS.classic;
  const runs = words.filter((w, i) => w.accent && !words[i - 1]?.accent).length;
  const has = { address: ADDRESS.test(plain), number: NUMBER.test(plain), question: CURIOUS.test(plain), stakes: STAKES.test(plain), loop: LOOP.test(plain) };
  const notes = [];
  let score = 0;
  if (words.length <= max) score += 2;
  else {
    score -= 3;
    notes.push(`${words.length} words (the cover shows ${max} big)`);
  }
  if (runs === 1) score += 1;
  else notes.push(runs ? 'more than one highlighted phrase' : 'no highlighted key word');
  if (has.address) score += 2;
  if (has.number) score += 2;
  // (a video's "end mein bataunga" is a promise a still picture cannot keep: only a question counts here)
  if (has.question) score += 1;
  if (has.stakes) score += 1;
  if (!has.address && !has.number && !has.question && !has.stakes) notes.push('no number, "aap", question or stake: it says what the post is, not why to stop');
  // A brand or person first reads like a bulletin; news may lead with the name the reader knows ("Tesla ki car…").
  if (kind !== 'news' && NAME_FIRST.test(plain)) {
    score -= 1;
    notes.push('starts with a brand or person');
  }
  if (HYPE.test(plain)) {
    score -= 3;
    notes.push('a hype word (people stop trusting the page)');
  }
  return { score, words: words.length, notes, has };
}

/**
 * A line the cover can show, by the very rules the post is checked with (spec.js: at most 80 characters, no control,
 * hidden or broken character, emoji or web address), and at least 3 characters.
 */
export function hookLineOk(text) {
  const s = typeof text === 'string' ? text.trim() : '';
  return s.length >= 3 && slideLineOk(s, 80);
}

const norm = (s) => wordsOf(s).join(' ').toLowerCase();

/** The lines the cover can show, without repeats: the cover's own hook first, then the AI's others. */
function candidatesOf(main, alternatives) {
  const seen = new Set();
  return [main, ...(Array.isArray(alternatives) ? alternatives : [])]
    .map((h) => (typeof h === 'string' ? h.trim().replace(/\s+/g, ' ') : ''))
    .filter((h) => hookLineOk(h) && wordsOf(h).length)
    .filter((h) => (seen.has(norm(h)) ? false : (seen.add(norm(h)), true)));
}

/**
 * The best of the cover's hook and the AI's other hooks, by the rules above (a tie keeps the cover's own), and the
 * others to offer in the editor: lines the cover can show, without repeats, at most `max`.
 */
export function pickHook(main, alternatives = [], ctx = {}, { max = 3 } = {}) {
  const candidates = candidatesOf(main, alternatives);
  if (!candidates.length) return { hook: main, options: [] };
  const scored = candidates.map((h) => ({ h, score: scoreHook(h, ctx).score }));
  const best = scored.reduce((a, b) => (b.score > a.score ? b : a));
  return { hook: best.h, options: scored.filter((x) => x !== best).map((x) => x.h).slice(0, max) };
}

// A contrast sets two things against each other; a number is a result; a question, "aap" or a stake is the reader's problem.
const CONTRAST = /\b(vs|versus|bajaye|lekin|magar|instead|than)\b/i;

/** result | problem | contrast: the angle a hook takes (a number and a contrast are told from the words, never scored). */
export function angleOf(text, ctx = {}) {
  const { has } = scoreHook(text, ctx);
  if (CONTRAST.test(accentWords(text).map((w) => w.w).join(' '))) return 'contrast';
  if (has.number) return 'result';
  return has.question || has.address || has.stakes ? 'problem' : 'result';
}

/** At most `max` supported offers, the best of each angle first, then the best of the rest; strongest first (a tie keeps the order given). */
function threeOffers(offers, ctx, max) {
  const ranked = offers.map((o) => ({ o, score: scoreHook(o.text, ctx).score })).sort((a, b) => b.score - a.score);
  const perAngle = ANGLES.flatMap((a) => ranked.find((x) => x.o.angle === a) ?? []);
  const chosen = new Set([...perAngle, ...ranked.filter((x) => !perAngle.includes(x))].slice(0, max));
  return ranked.filter((x) => chosen.has(x)).map((x) => x.o);
}

/**
 * With no supported hook (D-A6-6) the cover takes the best-scored hook a slide answers (only its figure has no source),
 * else the best one without a figure, else the top score.
 */
function fallbackHook(all, main, alternatives, ctx, lang) {
  const best = (offers) => offers.reduce((a, b) => (scoreHook(b.text, ctx).score > scoreHook(a.text, ctx).score ? b : a), offers[0]);
  const answered = all.filter((o) => o.answerRef);
  const plain = all.filter((o) => claimSupported(o.text, [], lang));
  const pick = answered.length ? best(answered) : plain.length ? best(plain) : null;
  return pick?.text ?? pickHook(main, alternatives, ctx).hook;
}

/**
 * The cover's hook chosen by the line that answers it (A6), not by its score alone: an offer is a hook with the slide
 * that answers it and its figures backed by a source (src/content/hook-answer.js). Returns { hook, options, offers,
 * hookChoice, nextAction, line }: `offers` are the supported hooks, three at most, one per angle where possible, and
 * `options` their texts without the cover's. A choice the owner made (`ownerChoice`) is never replaced: its offer is made
 * again against these slides (a new answer link, flagged payoff_deleted when it lost its line) and it asks for no source.
 * When no hook has evidence there are no offers and nextAction says to capture evidence; the cover takes the best answered
 * hook, else the best one without a figure, else the best score (fallbackHook).
 * opts: slides (the post's slides), evidence (the sources' texts), lang, contentRevision, ownerChoice, max.
 */
export function pickHookByAnswer(main, alternatives = [], ctx = {}, { slides = [], evidence = [], lang = 'hi', ownerChoice = null, contentRevision = 0, max = 3 } = {}) {
  const units = specUnits({ slides });
  const all = candidatesOf(main, alternatives).map((h) => hookOffer(h, { units, evidence, lang, angle: angleOf(h, ctx) }));
  const offers = threeOffers(all.filter((o) => o.supported), ctx, max);
  const owner = ownerChoice?.chosenBy === 'owner' ? ownerChoice : null;
  const hook = owner?.text ?? offers[0]?.text ?? fallbackHook(all, main, alternatives, ctx, lang);
  const ask = offers.length === 0 && !owner;
  const kept = owner && renewChoice(owner, hookOffer(owner.text, { units, evidence, lang, angle: owner.angle }));
  return {
    hook,
    options: offers.map((o) => o.text).filter((t) => t !== hook),
    offers,
    hookChoice: kept ?? (offers.length ? makeHookChoice(offers[0], { chosenBy: 'app', contentRevision, format: 'image_post' }) : null),
    nextAction: ask ? NO_EVIDENCE.nextAction : null,
    line: ask ? NO_EVIDENCE.line : null,
  };
}
