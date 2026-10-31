// The first three seconds decide whether a Short/Reel is watched. What the strongest reels in
// this niche share (and the weak ones miss): the opening talks to the viewer ("you / aap"),
// says what they gain or lose, never opens on a company or a person's name, and opens a loop
// that the end of the video pays off ("end mein 3 checks bataunga"). Advice, never a blocker.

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
export const hookLineOf = (pkg) => (pkg.scenes[0]?.visual?.type === 'title' ? pkg.scenes[0].visual.headline : pkg.cover.text);

// The hook must be said within the first 3 seconds: at his natural pace (about 2.6 words a second,
// src/media/takes.js PACE) that is about 8 words.
const HOOK_SECONDS = 3;
const WORDS_PER_SECOND = 2.6;

/** One QC check: is the recommended hook short enough to be said in the first 3 seconds? */
export function hookLengthCheck(pkg) {
  const hook = pkg.hooks?.[pkg.recommendedHook]?.text ?? '';
  const n = wordCount(hook);
  const secs = Math.round((n / WORDS_PER_SECOND) * 10) / 10;
  const label = 'Hook said in the first 3 seconds';
  return secs <= HOOK_SECONDS + 0.4
    ? { id: 'hook.length', group: 'Hook', label, status: 'pass', detail: `${n} words: about ${secs} s at your pace.`, fix: null }
    : { id: 'hook.length', group: 'Hook', label, status: 'warn', detail: `The hook has ${n} words: about ${secs} s to say — over the 8-word limit, and the first 3 s decide whether people stay.`, fix: 'Keep the hook text to at most 8 words; move the open-loop sentence to the narration.' };
}

/**
 * Run the hook checks (length, formula, opener style) for hook at `index`, without mutating the input.
 * Returns [hookLengthCheck, hookCheck, hookOpenerStyleCheck] results for that hook option, so the
 * Hooks tab warns before he records.
 */
export function hookChecksFor(pkg, index) {
  // Clone the package with this hook selected — never mutate the caller's object.
  const candidate = { ...pkg, recommendedHook: index };
  // hookCheck reads scenes[0].narration for the formula check, but the hook's text itself is
  // what the length check measures.  For the formula check we need the scenes to match the hook
  // text, so we swap narration in a shallow clone of scene 0.
  const withNarration = {
    ...candidate,
    scenes: [
      { ...(pkg.scenes[0] ?? {}), narration: pkg.hooks[index]?.text ?? '' },
      ...(pkg.scenes.slice(1) ?? []),
    ],
  };
  return [hookLengthCheck(candidate), hookCheck(withNarration), hookOpenerStyleCheck(withNarration)];
}

// ---------------------------------------------------------------------------
// Bundle 2 retention checks (hook.title_words, hook.opener_style, hook.rehook)
// ---------------------------------------------------------------------------

// A show-result opener: the hook shows a result before the viewer is directly addressed.
// Validated by channel data (review-136): "Ye racing game, ye mandir…" held viewers at 54.5 %
// skip — the best skip rate among real-reach items.  These openers do not need the ADDRESS
// pattern ("aap/you") because showing a result IS talking to the viewer about what they gain.
const SHOW_RESULT = /^(ye |yeh |in |ek |teen |teeno |is |dekho )/i; // hinglish-ok: Hinglish "show result" opener detection pattern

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
const REHOOK = /\b(asli (?:kaam|kahani|baat|cheez|game|maza)|abhi baaki|ab (?:dekho|suno|asli)|ruko|(?:lekin|par) ek (?:problem|dikkat|baat|cheez)|but wait|here'?s the (?:catch|thing)|the (?:catch|best part))\b/i; // hinglish-ok: Hinglish re-hook phrase detection pattern

// Four opener styles that kept viewers watching (his data, 17–21 Oct reels).
const OPENER_FIX =
  'Try one of the four openers that kept viewers: (1) show the result in the first frame; ' +
  '(2) open with a story and a twist; (3) say the money or time benefit in ≤ 5 words; ' +
  '(4) "aap galat kar rahe ho".';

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
  const opening = narration.split(/\s+/).filter(Boolean).slice(0, OPENING_WORDS).join(' ');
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
 * Returns null for videos estimated under 15 s.
 */
export function hookRehookCheck(pkg) {
  const scenes = pkg.scenes ?? [];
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
      if (startT >= 6 && startT <= 14 && (LOOP.test(part) || REHOOK.test(part) || part.includes('?'))) {
        return { id: 'hook.rehook', group: 'Hook', label: 'Re-hook at 6–14 s', status: 'pass',
          detail: 'An open loop or question found in the 6–14 s window.', fix: null };
      }
    }
  }
  return {
    id: 'hook.rehook', group: 'Hook', label: 'Re-hook at 6–14 s', status: 'warn',
    detail: 'No open loop or question between 6 s and 14 s, where most of your viewers leave.',
    fix: 'At about 8–12 s, add one line that opens the next part: a question ("Par ye free kaise?") or a promise ("Ab asli kaam ki cheez dikhata hoon.").', // hinglish-ok: Hinglish example rehook phrases in QC fix guidance
  };
}

/** One QC check for the opening: who it talks to, how it starts, the open loop, the on-screen line. */
export function hookCheck(pkg) {
  const opening = pkg.scenes[0]?.narration ?? '';
  const early = pkg.scenes.slice(0, 2).map((s) => s.narration).join(' ');
  const line = hookLineOf(pkg) ?? '';
  const misses = [];
  // Show-result openers ("Ye racing game, ye mandir…") are validated by channel data as the best
  // opening style: they do not use "aap"/"you" but they show the viewer a result immediately.
  // Suppress the ADDRESS warn for them — the loop miss (below) still fires when it is missing.
  if (!ADDRESS.test(`${opening} ${line}`) && !SHOW_RESULT.test(opening)) {
    misses.push('the opening does not talk to the viewer (use "you"/"aap" and what they gain or lose)');
  }
  // A name first reads like news, unless that first sentence is a question to the viewer about it.
  const newsy = (t) => NAME_FIRST.test(t.trim()) && !ADDRESS.test(t.trim().split(/(?<=[?.!।])\s/)[0]);
  if (newsy(opening) || newsy(line)) misses.push('it opens with a company or person\'s name, which reads like news; start with what it means for the viewer');
  if (!LOOP.test(early)) misses.push('no open loop in the first two points (e.g. "end mein 3 checks bataunga"), so nothing keeps them watching');
  return misses.length
    ? { id: 'hook.formula', group: 'Hook', label: 'Hook: talks to the viewer, has stakes, opens a loop', status: 'warn', detail: misses.join('; '), fix: 'Edit the first point: ask the viewer a question with something at stake, promise the payoff for the end, and keep the white-box line short.' }
    : { id: 'hook.formula', group: 'Hook', label: 'Hook: talks to the viewer, has stakes, opens a loop', status: 'pass', detail: `Opens on the viewer, with a loop the video pays off. On screen: "${line}".`, fix: null };
}
