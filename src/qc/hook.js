// The first three seconds decide whether a Short/Reel is watched. What the strongest reels in
// this niche share (and the weak ones miss): the opening talks to the viewer ("you / aap"),
// names the stakes or shows something the viewer can immediately understand. Advice, never a blocker.
import { titleLine } from '../../public/v5/features/edit/title.rule.js';
import { chooseHook, opensWithChosenHook } from '../content/hook-choice.js';

// Hinglish often leaves "tum" out and says it in the verb at the end of the clause: "intro dete
// ho?", "kya karti ho?" (not a passive that goes on: "job create ho jata hai").
export const ADDRESS = /\b(you|your|you'?re|you'?ll|you'?ve|aap|aapka|aapke|aapki|aapko|aapne|tum|tumhe|tumhara|tumhari|tumhare|tumko|tumne|tu|tera|teri|tere|tujhe|bhai|dosto|yaar|[a-z]+(?:te|ti) ho(?=\s*(?:[?.!,।]|$)))\b|(आप|तुम|तू|तेरा|तेरी|भाई|दोस्तों)/i; // hinglish-ok: Hinglish second-person address detection pattern
// Names that make a hook feel like a news bulletin when they come first.
export const NAME_FIRST =/^(openai|google|meta|apple|microsoft|amazon|nvidia|anthropic|chatgpt|gemini|claude|grok|deepseek|perplexity|mistral|samsung|tesla|jio|reliance|elon|musk|sam altman|altman|zuckerberg|mark zuckerberg|sundar|pichai|satya|nadella|jensen|breaking|news|update|aaj ki news)\b/i;
// An open loop: a promise the video keeps later on, or a curiosity gap ("dekho kya hua").
export const LOOP =/\b(end mein|end tak|last mein|aakhir mein|aakhri|baad mein|bataunga|bataungi|batata hoon|dikhaunga|dikhaungi|dekh(o|iye|na) (kya|kaise|kyun)|(watch|see|look) what happen(s|ed)|at the end|by the end|stick around|stay till|stay for|the last (one|line|part|step|tip)|the third one|third one|teesra|teesri|number \d|\d (cheezein|cheezen|tareeke|steps|checks|things|ways|mistakes|galtiyan))\b/i; // hinglish-ok: Hinglish open-loop phrase detection pattern
// The on-screen hook line is read in one glance: 3–5 words (C5; his best reel, Argon, showed 4).
// hook.title_words owns this limit (hook.formula no longer counts the line).
export const HOOK_TITLE_MAX_WORDS = 5;

const wordCount = (t) => String(t).split(/\s+/).filter(Boolean).length;

/** The line shown in the white box: the hook scene's headline, else the cover text. */
export const hookLineOf = titleLine;

// The same check on his own recording, by the clock and not by a guess.
function measuredHook(n, seconds) {
  const base = { id: 'hook.length', group: 'Hook', label: 'First sentence said in the first 3 seconds' };
  return seconds <= HOOK_SECONDS + 0.4
    ? { ...base, status: 'pass', detail: `Your first sentence takes ${seconds} s.`, fix: null }
    : { ...base, status: 'warn', detail: `Your first sentence takes ${seconds} s (${n} words), and the first 3 s decide whether people stay.`, fix: 'Cut words out of the first sentence in Edit, or start with a shorter one.' };
}

// The hook must be said within the first 3 seconds: at his natural pace (about 2.6 words a second,
// src/media/takes.js PACE) that is about 8 words.
const HOOK_SECONDS = 3;
const WORDS_PER_SECOND = 2.6;

/**
 * One QC check: is the recommended hook short enough to be said in the first 3 seconds? `seconds`: how long the first sentence `line` of
 * his own recording really is (own-words.js); without it the time is guessed from the words.
 */
export function hookLengthCheck(pkg, { seconds = null, line = null } = {}) {
  const hook = line ?? pkg.hooks?.[pkg.recommendedHook]?.text ?? '';
  const n = wordCount(hook);
  if (Number.isFinite(seconds)) return measuredHook(n, seconds);
  const secs = Math.round((n / WORDS_PER_SECOND) * 10) / 10;
  const label = 'Hook said in the first 3 seconds';
  return secs <= HOOK_SECONDS + 0.4
    ? { id: 'hook.length', group: 'Hook', label, status: 'pass', detail: `${n} words: about ${secs} s at your pace.`, fix: null }
    : { id: 'hook.length', group: 'Hook', label, status: 'warn', detail: `The hook has ${n} words: about ${secs} s to say — over the 8-word limit, and the first 3 s decide whether people stay.`, fix: 'Keep the hook text to at most 8 words; move the open-loop sentence to the narration.' };
}

/**
 * Run the hook checks (length, formula, opener style) for hook at `index`, without mutating the input.
 * Check the actual opening and the continuation used by the hook picker.
 */
export function hookChecksFor(pkg, index) {
  const candidate = index === (pkg.recommendedHook ?? 0) ? pkg : opensWithChosenHook(pkg) ? chooseHook(pkg, index).pkg : {
    ...pkg,
    recommendedHook: index,
    scenes: [
      { ...(pkg.scenes[0] ?? {}), narration: pkg.hooks?.[index]?.text ?? '' },
      ...(pkg.scenes.slice(1) ?? []),
    ],
  };
  return [hookLengthCheck(candidate), hookCheck(candidate), hookOpenerStyleCheck(candidate), openingValueCheck(candidate)];
}

// ---------------------------------------------------------------------------
// Bundle 2 retention checks (hook.title_words, hook.opener_style, hook.rehook)
// ---------------------------------------------------------------------------

// A show-result opener: the hook shows a result before the viewer is directly addressed.
// Validated by channel data (review-136): "Ye racing game, ye mandir…" held viewers at 54.5 %
// skip — the best skip rate among real-reach items.  These openers do not need the ADDRESS
// pattern ("aap/you") because showing a result IS talking to the viewer about what they gain.
const SHOW_RESULT = /^(ye |yeh |in |ek |teen |teeno |is |dekho )/i; // hinglish-ok: Hinglish "show result" opener detection pattern
const RESULT_VERB = /\b(?:banay[aei]|bana(?:ya|yi|ye)|ban g(?:aya|ayi|aye)|mil g(?:aya|ayi|aye)|nikl[aei]|nikal g(?:aya|ayi|aye)|bachay[aei]|pakad li(?:ya|yi|ye))\b/i; // hinglish-ok: completed-result cues

// Advice or a warning first lost the most viewers (82 % skipped "Apna server aur wallet hack hone
// se bachaao."): English imperatives at the start, Hinglish warning verbs anywhere in the first
// sentence ("…se bachaao", "dhyan rakho", "… mat karna"). "bachaye" (saved) is a result, not advice.
const ADVICE_START = /^(never|don'?t|do not|stop|avoid|careful|beware|warning)\b/i;
const WARNING_VERB = /\b(bacha+o+|bachaiye|bachiye|bachna|bach ke|bachke|sa+vdha+n|sambhal ke|dhyan rakh(?:o|na|iye|ein|en)?|mat [a-z]+(?:na|o|iye|ein|en))\b/i;

// A tool or model with its version, in the first 4 words or on screen: "LTX-2.5", "GPT-6",
// "Gemini 3.8", "GPT 6", "v2". Counts ("3 tools", "aap 5 minute") are not versions.
const VERSION = /\b(v\d+(?:\.\d+)*|[A-Za-z][A-Za-z0-9]*[-_.]\d[\d.]*|[A-Z][A-Za-z0-9]*\s\d+\.\d+|[A-Z]{2,}\s\d+)\b/;

// The opening lines: about the first 10 seconds at his pace. Three figures there ("10 lakh tokens…
// ek 50 dollar leta hai, ek 20…", 73 % skipped) are too many to follow while deciding to stay.
const OPENING_WORDS = Math.round(10 * WORDS_PER_SECOND);
const FIGURE = /\d+(?:[.,]\d+)*/g;
// On screen a number word counts too ("Teen AI, ek kaam, 83 guna farak"); not "do", which is also "give".
const FIGURE_ON_SCREEN = /\d+(?:[.,]\d+)*|\b(?:ek|teen|chaar|char|paanch|panch|das|sau|hazaar|hazar|lakh|crore|one|two|three|four|five|ten|hundred|thousand|million|billion)\b/gi;

// A re-hook: a line that opens the next part ("Ab asli kaam ki cheez dikhata hoon.", "Ruko.").
// Not "Par twist ye hai…": writing.human flags that formula.
export const REHOOK = /\b(asli (?:kaam|kahani|baat|cheez|game|maza)|abhi baaki|ab (?:dekho|suno|asli)|ruko|(?:lekin|par) ek (?:problem|dikkat|baat|cheez)|but wait|here'?s the (?:catch|thing)|the (?:catch|best part))\b/i; // hinglish-ok: Hinglish re-hook phrase detection pattern

// Four opener styles that kept viewers watching (his data, 17–21 Oct reels).
const OPENER_FIX =
  'Try one of the four openers that kept viewers: (1) show the result in the first frame; ' +
  '(2) open with a story and a twist; (3) say the money or time benefit in ≤ 5 words; ' +
  '(4) "aap galat kar rahe ho".';

export const DEFER_VALUE = /\b(?:end (?:mein|me|tak)|last (?:mein|me|tak)|aakhi?ri? (?:mein|me|tak)|baad mein (?:dikhaunga|bataunga)|(?:at|by) the end|watch till the end|stay till the end|keep watching|stick around)\b|आखिर में|अंत में/i; // hinglish-ok: hard-coded spoken delay phrases
const REAL_DEMO = new Set(['recording', 'page']);
const earlyNarration = (pkg) => (pkg.scenes ?? []).map((s) => String(s.narration ?? '')).join(' ').trim();

const EARLY_NUMBER = /(?:₹\s?\d[\d,]*|\d+(?:[.,]\d+)?\s?(?:%|din|ghante|minute|second|sec|rupaye|rs|lakh|crore|gb|mb|x)?)/i; // hinglish-ok: Hinglish units in a detail detector

/** Whether a sentence shows a finished result. */
export const showsResult = (sentence) => SHOW_RESULT.test(sentence) && RESULT_VERB.test(sentence);

/** The first concrete detail in a stretch of narration (a number / amount, or a shown result), or null. */
export function earlyValueIn(text) {
  const t = String(text ?? '');
  const first = t.split(/(?<=[.?!।])\s+/)[0] ?? '';
  if (showsResult(first)) return first.trim().slice(0, 60);
  const m = t.match(EARLY_NUMBER);
  return m && /\d/.test(m[0]) ? m[0].trim() : null;
}

/** An advisory check for early evidence and obvious delays. Scene plans cannot verify the actual payoff. */
export function openingValueCheck(pkg, { wordsPerSecond = WORDS_PER_SECOND } = {}) {
  const [first, second] = pkg.scenes ?? [];
  const pace = Number.isFinite(wordsPerSecond) && wordsPerSecond > 0 ? wordsPerSecond : WORDS_PER_SECOND;
  const base = { id: 'hook.early_value', group: 'Hook', label: 'Early value in the script' };
  const fix = 'Put a specific result, first useful step or sourced example in the opening. Show it on screen by about 5 seconds. Save the backstory for after it.';
  const hasDemo = (scene) => scene?.role === 'demo' || REAL_DEMO.has(scene?.broll?.kind);
  const firstLength = wordCount(first?.narration ?? '') / pace;
  const demoAt = hasDemo(first) ? 0 : hasDemo(second) ? firstLength : null;
  if (demoAt !== null && demoAt <= 5) {
    return { ...base, status: 'pass', detail: `The script schedules a demo or source visual at about ${demoAt.toFixed(1)} s. Check that the first visible action pays off the hook.`, fix: null };
  }
  const opening = earlyNarration(pkg).split(/\s+/).slice(0, Math.ceil(7 * pace)).join(' ');
  if (DEFER_VALUE.test(opening) || DEFER_VALUE.test(first?.narration ?? '')) {
    // An open loop is fine AFTER a concrete detail lands in the first 5 s (his choice, 22 Nov: "useful detail by 5 s, a loop
    // only on top of it"): a number or amount said, or a shown result ("Ye website maine 2 minute mein banayi").
    const early = earlyValueIn(earlyNarration(pkg).split(/\s+/).slice(0, Math.ceil(5 * pace)).join(' '));
    if (early) return { ...base, status: 'pass', detail: `A concrete detail comes first ("${early}"), so the later open loop is on top of real value. Check it is on screen by about 5 seconds.`, fix: null };
    return { ...base, status: 'warn', detail: 'The opening asks viewers to wait for the payoff. There is no demo, source visual or concrete detail in the first 5 seconds.', fix };
  }
  if (demoAt !== null) return { ...base, status: 'warn', detail: `The first planned demo or source visual starts at about ${demoAt.toFixed(1)} s. Check whether the viewer gets an earlier useful detail.`, fix };
  if (second?.role === 'context') return { ...base, status: 'warn', detail: 'The next scene goes to background or context. Check that the opening already gives the viewer a useful result or example.', fix };
  return { ...base, status: 'pass', detail: 'No obvious hold-until-the-end phrase or immediate context scene detected. Check that the opening shows or says one useful thing.', fix: null };
}

/**
 * hook.title_words: the on-screen hook line should be 3–5 words (readable in a glance).
 * Warns when the line is longer than 5 words (cf. C5 in the plan).
 */
export function hookTitleWordsCheck(pkg) {
  const line = hookLineOf(pkg) ?? '';
  const n = wordCount(line);
  const label = `On-screen hook line: 3–${HOOK_TITLE_MAX_WORDS} words`;
  return n > HOOK_TITLE_MAX_WORDS
    ? { id: 'hook.title_words', group: 'Hook', label, status: 'warn',
        detail: `The on-screen hook line has ${n} words: "${line.slice(0, 80)}". More than ${HOOK_TITLE_MAX_WORDS} words can't be read at a glance.`,
        fix: `Keep the on-screen line to 3–${HOOK_TITLE_MAX_WORDS} words; move the rest to the narration.` }
    : { id: 'hook.title_words', group: 'Hook', label, status: 'pass',
        detail: `${n} word${n === 1 ? '' : 's'} on screen.`, fix: null };
}

/**
 * hook.opener_style: warns on the three openings that lost the most viewers (17–21 Oct):
 *   - advice or a warning (an English imperative first; "…se bachaao", "dhyan rakho", "… mat karna")
 *   - a tool or model with its version in the first 4 words or on screen ("LTX-2.5", "Gemini 3.8")
 *   - 3 or more figures in the opening lines (about 10 s), or on screen counting number words
 * Does NOT duplicate the existing NAME_FIRST check in hookCheck.
 */
export function hookOpenerStyleCheck(pkg) {
  const narration = String(pkg.scenes?.[0]?.narration ?? '');
  if (!narration) return { id: 'hook.opener_style', group: 'Hook', label: 'Opener style', status: 'pass', detail: 'No narration to check.', fix: null };
  // First sentence: everything up to and including the first sentence-ending punctuation; the
  // point inside a number ("Gemini 3.8", "₹2.5 lakh") does not end it.
  const firstSentence = (narration.match(/^(?:[^.?!।]|(?<=\d)\.(?=\d))+[.?!।]?/) ?? [narration])[0].trim();
  const first4 = firstSentence.split(/\s+/).slice(0, 4).join(' ');
  const onScreen = String(hookLineOf(pkg) ?? '');
  const opening = earlyNarration(pkg).split(/\s+/).slice(0, OPENING_WORDS).join(' ');
  const warns = [];
  if (ADVICE_START.test(firstSentence) || WARNING_VERB.test(firstSentence)) warns.push('advice or a warning first');
  if (VERSION.test(first4)) warns.push('a tool or version number in the first 4 words');
  else if (VERSION.test(onScreen)) warns.push('a tool or version number on screen');
  const said = (opening.match(FIGURE) ?? []).length;
  const shown = (onScreen.match(FIGURE_ON_SCREEN) ?? []).length;
  if (said >= 3) warns.push(`${said} numbers in the opening lines`);
  else if (shown >= 3) warns.push(`${shown} numbers on screen`);
  const label = 'Opener style';
  return warns.length
    ? { id: 'hook.opener_style', group: 'Hook', label, status: 'warn',
        detail: warns.join('; ') + '.',
        fix: OPENER_FIX }
    : { id: 'hook.opener_style', group: 'Hook', label, status: 'pass',
        detail: 'No advice or warning first, no version number, and few numbers in the opening.', fix: null };
}

/**
 * hook.rehook: is there an open loop or question in the 6–14 s window?
 * His viewers leave between 6 and 14 s, so a re-hook at ~8–12 s keeps them.
 * Estimates narration times at 2.6 words/s (the module constant).
 * Returns null for videos estimated under 15 s. `said`: his own sentences with their measured times ([{ text, start, end }]).
 */
export function hookRehookCheck(pkg, { said = null } = {}) {
  const scenes = pkg.scenes ?? [];
  if (said) return said.at(-1).end < 15 ? null : rehookOf(said.some((l) => l.start >= 6 && l.start <= 14 && pulls(l.text)));
  const totalWords = scenes.reduce((n, s) => n + String(s.narration ?? '').split(/\s+/).filter(Boolean).length, 0);
  const totalDuration = totalWords / WORDS_PER_SECOND;
  if (totalDuration < 15) return null; // skip short videos
  // Walk every sentence, accumulating start times; look for a rehook in the 6–14 s window.
  let t = 0;
  for (const scene of scenes) {
    const parts = String(scene.narration ?? '').split(/(?<=[.?!।])\s+|(?<=[.?!।])$/).filter(Boolean);
    for (const part of parts) {
      const words = part.split(/\s+/).filter(Boolean).length;
      const startT = t;
      t += words / WORDS_PER_SECOND;
      if (startT >= 6 && startT <= 14 && pulls(part)) return rehookOf(true);
    }
  }
  return rehookOf(false);
}

/** Whether a sentence pulls the viewer on: an open loop, a turn or a question. */
const pulls = (text) => LOOP.test(text) || REHOOK.test(text) || text.includes('?');

function rehookOf(found) {
  if (found) return { id: 'hook.rehook', group: 'Hook', label: 'Re-hook at 6–14 s', status: 'pass', detail: 'An open loop or question found in the 6–14 s window.', fix: null };
  return {
    id: 'hook.rehook', group: 'Hook', label: 'Re-hook at 6–14 s', status: 'warn',
    detail: 'No transition cue detected between 6 s and 14 s. A demo or a new piece of evidence can move the story forward without a spoken cue.',
    fix: 'At about 8–12 seconds, advance the example, show a second result or ask a question the next shot answers.',
  };
}

/** One QC check for the opening: who it talks to, how it starts, the open loop, the on-screen line. */
export function hookCheck(pkg) {
  const opening = pkg.scenes[0]?.narration ?? '';
  const early = pkg.scenes.slice(0, 2).map((s) => s.narration).join(' ');
  const resultFirst = SHOW_RESULT.test(opening) && RESULT_VERB.test(opening.split(/(?<=[.?!।])\s+/)[0]);
  const line = hookLineOf(pkg) ?? '';
  const misses = [];
  // Show-result openers ("Ye racing game, ye mandir…") are validated by channel data as the best
  // opening style: they do not use "aap"/"you" but they show the viewer a result immediately.
  // The early-value check separately examines whether there is a clear detour or delay.
  if (!ADDRESS.test(`${opening} ${line}`) && !SHOW_RESULT.test(opening)) {
    misses.push('the opening does not talk to the viewer (use "you"/"aap" and what they gain or lose)');
  }
  // A name first reads like news, unless that first sentence is a question to the viewer about it.
  const newsy = (t) => NAME_FIRST.test(t.trim()) && !ADDRESS.test(t.trim().split(/(?<=[?.!।])\s/)[0]);
  if (newsy(opening) || newsy(line)) misses.push('it opens with a company or person\'s name, which reads like news; start with what it means for the viewer');
  if (!LOOP.test(early) && !resultFirst && !REAL_DEMO.has(pkg.scenes[0]?.broll?.kind) && pkg.scenes[1]?.role !== 'demo') misses.push('no open loop or obvious result-first cue in the first two points');
  return misses.length
    ? { id: 'hook.formula', group: 'Hook', label: 'Hook phrasing', status: 'warn', detail: misses.join('; '), fix: 'Start with a concrete result, surprising event or a question about a real viewer problem. Keep the on-screen line short.' }
    : { id: 'hook.formula', group: 'Hook', label: 'Hook phrasing', status: 'pass', detail: `No opening phrasing warnings. On screen: "${line}".`, fix: null };
}
