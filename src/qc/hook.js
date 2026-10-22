// The first three seconds decide whether a Short/Reel is watched. What the strongest reels in
// this niche share (and the weak ones miss): the opening talks to the viewer ("you / aap"),
// says what they gain or lose, never opens on a company or a person's name, and opens a loop
// that the end of the video pays off ("end mein 3 checks bataunga"). Advice, never a blocker.

// Hinglish often leaves "tum" out and says it in the verb at the end of the clause: "intro dete
// ho?", "kya karti ho?" (not a passive that goes on: "job create ho jata hai").
export const ADDRESS = /\b(you|your|you'?re|you'?ll|you'?ve|aap|aapka|aapke|aapki|aapko|aapne|tum|tumhe|tumhara|tumhari|tumhare|tumko|tumne|tu|tera|teri|tere|tujhe|bhai|dosto|yaar|[a-z]+(?:te|ti) ho(?=\s*(?:[?.!,।]|$)))\b|(आप|तुम|तू|तेरा|तेरी|भाई|दोस्तों)/i;
// Names that make a hook feel like a news bulletin when they come first.
export const NAME_FIRST =/^(openai|google|meta|apple|microsoft|amazon|nvidia|anthropic|chatgpt|gemini|claude|grok|deepseek|perplexity|mistral|samsung|tesla|jio|reliance|elon|musk|sam altman|altman|zuckerberg|mark zuckerberg|sundar|pichai|satya|nadella|jensen|breaking|news|update|aaj ki news)\b/i;
// An open loop: a promise the video keeps later on, or a curiosity gap ("dekho kya hua").
export const LOOP =/\b(end mein|end tak|last mein|aakhir mein|aakhri|baad mein|bataunga|bataungi|batata hoon|dikhaunga|dikhaungi|dekh(o|iye|na) (kya|kaise|kyun)|(watch|see|look) what happen(s|ed)|at the end|by the end|stick around|stay till|stay for|the last (one|line|part|step|tip)|the third one|third one|teesra|teesri|number \d|\d (cheezein|cheezen|tareeke|steps|checks|things|ways|mistakes|galtiyan))\b/i;
export const HOOK_MAX_WORDS = 9;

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
    : { id: 'hook.length', group: 'Hook', label, status: 'warn', detail: `The hook has ${n} words: about ${secs} s to say, and the first 3 s decide whether people stay.`, fix: 'Keep the hook to about 8 words; move the rest to the next sentence.' };
}

/**
 * Run the hook checks (length and formula) for hook at `index`, without mutating the input.
 * Returns [hookLengthCheck result, hookCheck result] for that hook option.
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
  return [hookLengthCheck(candidate), hookCheck(withNarration)];
}

/** One QC check for the opening: who it talks to, how it starts, the open loop, the on-screen line. */
export function hookCheck(pkg) {
  const opening = pkg.scenes[0]?.narration ?? '';
  const early = pkg.scenes.slice(0, 2).map((s) => s.narration).join(' ');
  const line = hookLineOf(pkg) ?? '';
  const misses = [];
  if (!ADDRESS.test(`${opening} ${line}`)) misses.push('the opening does not talk to the viewer (use "you"/"aap" and what they gain or lose)');
  // A name first reads like news, unless that first sentence is a question to the viewer about it.
  const newsy = (t) => NAME_FIRST.test(t.trim()) && !ADDRESS.test(t.trim().split(/(?<=[?.!।])\s/)[0]);
  if (newsy(opening) || newsy(line)) misses.push('it opens with a company or person\'s name, which reads like news; start with what it means for the viewer');
  if (!LOOP.test(early)) misses.push('no open loop in the first two points (e.g. "end mein 3 checks bataunga"), so nothing keeps them watching');
  if (wordCount(line) > HOOK_MAX_WORDS) misses.push(`the on-screen hook line has ${wordCount(line)} words (keep it to ${HOOK_MAX_WORDS} or fewer)`);
  return misses.length
    ? { id: 'hook.formula', group: 'Hook', label: 'Hook: talks to the viewer, has stakes, opens a loop', status: 'warn', detail: misses.join('; '), fix: 'Edit the first point: ask the viewer a question with something at stake, promise the payoff for the end, and keep the white-box line short.' }
    : { id: 'hook.formula', group: 'Hook', label: 'Hook: talks to the viewer, has stakes, opens a loop', status: 'pass', detail: `Opens on the viewer, with a loop the video pays off. On screen: "${line}".`, fix: null };
}
