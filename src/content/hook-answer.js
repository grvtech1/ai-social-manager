// A6: a hook is chosen by the line that answers it. Pure and immutable: which line of a script (or slide of a post) answers a
// hook, the answer link and its span, whether the figures in the hook are backed by a source (A4's matchClaim), the three
// angles, the recorded choice (`hookChoice`), and the payoff_deleted flag when an edit removes the answer.
// Number and pronoun points of a hook stay advice (src/imageposts/hooks.js scoreHook): nothing here scores them.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { datesIn, numbersIn, partsIn } from '../research/figures.js';
import { matchClaim, spokenFigures } from '../scripting/claim-match.js';

export const ANGLES = Object.freeze(['result', 'problem', 'contrast']);
/** The package's hook angles (package-schema.js) on the three angles a draft offers. */
export const ANGLE_OF = Object.freeze({ outcome: 'result', news: 'result', mistake: 'problem', question: 'problem', contrast: 'contrast', myth: 'contrast' });
/** What the answer carries when no option has evidence: a next action and a plain line. */
export const NO_EVIDENCE = Object.freeze({ nextAction: 'capture_evidence', line: 'None of these hooks has a source line behind it. Add the source, then pick again.' });

const REF = z.object({
  sceneId: z.string().max(40).optional(),
  slideId: z.string().max(40).optional(),
  span: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
});
export const hookChoiceSchema = z.object({
  offerId: z.string().regex(/^hk_[0-9a-f]{12}$/),
  chosenBy: z.enum(['owner', 'app']),
  text: z.string().min(1).max(200),
  answerRef: REF.nullable(),
  // The version (video) or spec revision (post) the choice was made on.
  contentRevision: z.union([z.number().int().min(0), z.string().max(80)]),
  format: z.enum(['video', 'image_post']),
  angle: z.enum(ANGLES),
  flag: z.literal('payoff_deleted').nullable().optional(),
});
export const answerRefSchema = REF;

// Words that never say what a hook is about. FILLER opens a hook (Hinglish and English fillers, "sawaal" itself); WEAK is a
// topic word every post of this app uses (ai, tool, free ...): sharing it proves nothing.
const FILLER = new Set([
  'aapke', 'aapka', 'aapki', 'aapko', 'aapse', 'aapne', 'aapmein', 'hain', 'hota', 'hoti', 'hote', 'karte', 'karta', 'karti', 'karna', 'karne', 'karo', 'kare', 'karein', // hinglish-ok: filler words of a spoken Hinglish hook (matching, not UI)
  'kaise', 'kyun', 'kyon', 'kaun', 'kaunsa', 'kaunsi', 'kitna', 'kitne', 'kitni', 'pehle', 'baad', 'sawaal', 'sawal', 'sabse', 'yeh', 'wala', 'wali', 'wale', 'mein', 'nahi', // hinglish-ok: filler words of a spoken Hinglish hook (matching, not UI)
  'nahin', 'bhi', 'liye', 'jaise', 'dekho', 'jaano', 'abhi', 'kuch', 'raha', 'rahe', 'rahi', 'tumhare', 'tumhara', 'chahiye', 'sabko', 'sabke', 'sabhi', 'sabki', 'sabka', 'kiye', 'kiya', 'kiyi', // hinglish-ok: filler words of a spoken Hinglish hook (matching, not UI)
  'करने', 'करना', 'करें', 'कैसे', 'लिए', 'क्यों', // hinglish-ok: filler words of a spoken Hindi hook (matching, not UI)
  'question', 'questions', 'with', 'that', 'this', 'from', 'your', 'what', 'which', 'when', 'will', 'have', 'about', 'these', 'those', 'there', 'their',
]);
const WEAK = new Set(['free', 'tool', 'tools', 'app', 'apps', 'video', 'videos', 'sach', 'naya', 'nayi', 'feature', 'features', 'tips', 'trick', 'tricks', 'kaam', 'cheez', 'cheezein', 'baat', 'phone']); // hinglish-ok: topic words of a spoken Hinglish hook (matching, not UI)
export const KNOWN_NAMES = new Set(['gemini', 'chatgpt', 'claude', 'openai', 'google', 'anthropic', 'meta', 'whatsapp', 'instagram', 'youtube', 'muse', 'copilot', 'grok', 'deepseek', 'perplexity', 'midjourney', 'canva']);
const MIN_WORD = 4;

/**
 * The words of a text with where they sit: [{ w (lowercase), at, end, num, cap, upper }]. A word keeps its vowel signs
 * (Devanagari). cap: it starts with a capital that is not just the start of a sentence; upper: it is all capitals (AI).
 */
function tokens(text) {
  const src = String(text ?? '');
  const opens = (at) => /(^|[.?!।\n])[\s*"'(]*$/u.test(src.slice(0, at));
  return [...src.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({
    w: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length, num: /^\p{N}+$/u.test(m[0]),
    cap: /^\p{Lu}/u.test(m[0]) && !opens(m.index), upper: m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase(),
  }));
}

/** Two words match when equal, or when both have 5+ letters and the same first 4 (banaye / banane). */
const sameWord = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 4) === b.slice(0, 4));

/**
 * What a hook needs from its answer: its figures, its names (a capital inside the hook, or a known name; AI and the like
 * are not names), and its strong words (never a filler or a topic word).
 */
function needsOf(text) {
  const all = tokens(text);
  const words = all.filter((t) => !t.num);
  const titled = words.length >= 3 && words.every((t) => /^\p{Lu}/u.test(String(text)[t.at])); // Every Word Capitalised: a capital says nothing
  const weak = (t) => FILLER.has(t.w) || WEAK.has(t.w);
  const named = words.filter((t) => t.w.length >= 3 && !weak(t) && ((t.cap && !t.upper && !titled) || KNOWN_NAMES.has(t.w)));
  const strong = words.filter((t) => t.w.length >= MIN_WORD && !weak(t)).map((t) => t.w);
  return { figures: [...new Set(all.filter((t) => t.num).map((t) => t.w))], names: [...new Set(named.map((t) => t.w))], strong: [...new Set(strong)] };
}

/** One sentence at a time: a . ? ! or । that ends a sentence (a figure like 3.5 does not), or a new line. [{ at, end }] */
function sentences(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(/[.?!।]+(?=\s|$)|\n/gu)) {
    out.push({ at: from, end: m.index + (m[0] === '\n' ? 0 : m[0].length) });
    from = m.index + m[0].length;
  }
  return [...out, { at: from, end: text.length }].filter((s) => s.end > s.at);
}

/** How well one sentence answers a hook: the shared strong words and their span, or null when a figure or a name is missing. */
function answerIn(needs, text, { at, end }) {
  const words = tokens(text.slice(at, end)).map((t) => ({ ...t, at: t.at + at, end: t.end + at }));
  const has = (w) => words.some((t) => sameWord(t.w, w));
  if (!needs.figures.every((f) => words.some((t) => t.w === f)) || !needs.names.every(has)) return null;
  const hits = words.filter((t) => needs.strong.some((w) => sameWord(t.w, w)));
  const sharedOf = (list) => list.filter((w) => hits.some((t) => sameWord(t.w, w))).length;
  const shared = sharedOf(needs.strong);
  // the hook's names alone are no answer ("Claude Code" in a line about features): one of its other words must be there too
  const plain = needs.strong.filter((w) => !needs.names.includes(w));
  if (plain.length && !sharedOf(plain)) return null;
  return shared >= Math.min(2, needs.strong.length) ? { shared, span: [hits[0].at, hits.at(-1).end] } : null;
}

/**
 * The unit (a scene or a slide) whose sentence answers a hook (D-A6-1): every figure of the hook is in that sentence, every
 * name of it too, and it shares the hook's strong words (two of them, or the only one a short hook has). Returns
 * { sceneId|slideId, span: [from, to] } (the span covers the shared words of that sentence), or null when no sentence answers
 * it: a missed link is the safe side, a false link is not. `units` = [{ key, id, text }].
 */
export function findAnswer(text, units) {
  const needs = needsOf(text);
  if (!needs.strong.length) return null;
  let best = null;
  for (const u of units) {
    for (const s of sentences(u.text)) {
      const hit = answerIn(needs, u.text, s);
      if (hit && (!best || hit.shared > best.shared)) best = { shared: hit.shared, ref: { [u.key]: u.id, span: hit.span } };
    }
  }
  return best ? best.ref : null;
}

/** The scenes of a package that can answer its hook: every scene but the hook scene itself. */
export function packageUnits(pkg) {
  const scenes = pkg?.scenes ?? [];
  const at = Math.max(0, scenes.findIndex((s) => s.role === 'hook'));
  return scenes.flatMap((s, i) => (i === at ? [] : [{ key: 'sceneId', id: s.id, text: String(s.narration ?? '') }]));
}

// What a slide says in words: every text of it, never its type, picture ids, sources or credits.
const NOT_WORDS = new Set(['id', 'type', 'assetId', 'icon', 'tone', 'sourceIds', 'credit', 'photo', 'person', 'answer', 'rank', 'time', 'from']);
function wordsOfSlide(value, key = '') {
  if (NOT_WORDS.has(key)) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((v) => wordsOfSlide(v, key));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => wordsOfSlide(v, k));
  return [];
}

/** The slides of an image post that can answer its cover hook: every slide but the cover, named by its id (slide-<n>, n from 1, for a slide saved before ids). */
export function specUnits(spec) {
  return (spec?.slides ?? []).flatMap((s, i) => (s.type === 'cover' ? [] : [{ key: 'slideId', id: s.id ?? `slide-${i + 1}`, text: wordsOfSlide(s).join('\n') }]));
}

const plain = (text) => String(text ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();

/**
 * A figure or a date in a hook is a claim, said in digits or in words ("sau", "twelve"): backed when a source sentence says the
 * same (A4: exact, or a figure said in words and printed in digits). A hook with no figure or date needs no source. `excerpts` = the sources' texts.
 */
export function claimSupported(text, excerpts = [], lang = 'hi') {
  const claim = plain(text);
  const spoken = spokenFigures(claim, { hinglish: lang !== 'en', english: true });
  if (!numbersIn(claim).length && !partsIn(claim).length && !datesIn(claim).length && !spoken.length) return true;
  return excerpts.some((excerpt) => ['exact', 'translated'].includes(matchClaim({ claim, excerpt, lang }).match));
}

const offerIdOf = (text, angle) => `hk_${createHash('sha1').update(`${plain(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}|${angle}`).digest('hex').slice(0, 12)}`;

/**
 * One hook as an offer: { offerId, text, angle, answerRef, supported, why }. Supported = a line answers it and the
 * figures in it are backed. why: null | 'no_answer' | 'figure_unsupported'.
 */
export function hookOffer(text, { units = [], evidence = [], lang = 'hi', angle }) {
  const answerRef = findAnswer(text, units);
  const why = !answerRef ? 'no_answer' : claimSupported(text, evidence, lang) ? null : 'figure_unsupported';
  return Object.freeze({ offerId: offerIdOf(text, angle), text, angle, answerRef, supported: why === null, why });
}

/** The record of a pick, from an offer: what was offered and chosen, where it is answered, on which revision and format. */
export function makeHookChoice(offer, { chosenBy, contentRevision, format }) {
  return Object.freeze({ offerId: offer.offerId, chosenBy, text: offer.text, answerRef: offer.answerRef, contentRevision, format, angle: offer.angle });
}

/**
 * His earlier pick offered again against new lines (a rewrite): the same pick and revision, a new answer link, and flagged
 * payoff_deleted when it had a link and the new lines have none.
 */
export function renewChoice(prior, offer) {
  const choice = makeHookChoice(offer, { chosenBy: 'owner', contentRevision: prior.contentRevision, format: prior.format });
  return !offer.answerRef && (prior.answerRef || prior.flag === 'payoff_deleted') ? { ...choice, flag: 'payoff_deleted' } : choice;
}

/** The owner's own pick stands: a rewrite or an app pick never replaces it. */
export const isOwnerChoice = (owner) => owner?.hookChoice?.chosenBy === 'owner';

/**
 * The record after the hook on screen changed (D-A6-4): his own record is made again for the hook now shown (same revision
 * unless one is given); so is any record, or none, when he typed that hook himself (`byOwner` and the hook differs from
 * `previous`, the one shown before his edit); otherwise an app record is dropped. The hook itself is never changed.
 * `on` = { shown, angle, contentRevision, byOwner, previous, format }.
 */
function followed(choice, on, units) {
  if (!on?.shown || (choice && plain(choice.text) === plain(on.shown))) return choice;
  const typed = Boolean(on.byOwner) && plain(on.previous) !== plain(on.shown);
  if (choice?.chosenBy !== 'owner' && !typed) return choice ? null : choice;
  const offer = hookOffer(on.shown, { units, angle: on.angle ?? choice?.angle ?? 'result' });
  return makeHookChoice(offer, { chosenBy: 'owner', contentRevision: on.contentRevision ?? choice?.contentRevision ?? 0, format: choice?.format ?? on.format });
}

/**
 * `owner` (a package or a spec) with its hookChoice following the hook on screen (`follow`, or none), flagged payoff_deleted
 * when no line answers the chosen hook any more, and unflagged when one does again. Never changes the hook. The same object
 * comes back when nothing changes. A choice that never had an answer has none to lose (unless a rewrite flagged it).
 */
function flagged(owner, units, follow = null) {
  const current = owner?.hookChoice;
  const choice = followed(current, follow, units);
  const base = choice === current ? owner : { ...owner, hookChoice: choice };
  if (!choice || (!choice.answerRef && !choice.flag)) return base;
  const flag = findAnswer(choice.text, units) ? null : 'payoff_deleted';
  return (choice.flag ?? null) === flag ? base : { ...base, hookChoice: { ...choice, flag } };
}

/** The package with the offer id and answer link of its hook in use matching its record (none when the record was dropped). */
function withHookOffer(pkg, at) {
  const { offerId, answerRef } = pkg.hookChoice ?? {};
  const hooks = pkg.hooks.map((h, i) => {
    if (i !== at) return h;
    const { offerId: _offer, answerRef: _ref, ...rest } = h;
    return offerId ? { ...rest, offerId, answerRef } : rest;
  });
  return { ...pkg, hooks };
}

/** A package whose hook in use no longer matches its record follows it (hook-choice.js and the script editor write both). */
export function flagPackage(pkg) {
  const at = pkg?.recommendedHook ?? 0;
  const hook = pkg?.hooks?.[at];
  const next = flagged(pkg, packageUnits(pkg), hook?.text ? { shown: hook.text, angle: ANGLE_OF[hook.angle] ?? 'result' } : null);
  return !pkg?.hooks || next.hookChoice?.offerId === pkg.hookChoice?.offerId ? next : withHookOffer(next, at);
}

/**
 * The same for an image post's spec: the hook on screen is the cover's. opts: contentRevision, angleOf(text), and for his
 * own edit byOwner + previous (the cover hook before it), so a hook he typed becomes his pick.
 */
export function flagSpec(spec, { contentRevision, angleOf, byOwner = false, previous = null } = {}) {
  const shown = spec?.slides?.[0]?.type === 'cover' ? spec.slides[0].hook : null;
  const on = { shown, angle: angleOf?.(shown), contentRevision, byOwner, previous, format: 'image_post' };
  return flagged(spec, specUnits(spec), typeof shown === 'string' && shown ? on : null);
}
