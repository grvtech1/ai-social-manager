// One question to the free text AI for the First edit: which sentence repeats which, which broke off, which is side
// talk, and which ones a short version needs. Text only, through the same door as the other AI Edit calls (ai/edit-ai.js), his words wrapped as untrusted
// text. The answer is checked whole; anything wrong, slow or missing is null and the rules decide alone. The answer
// can only ask (first-edit.js), and offer a short version the app checks (short-version.js): no words, times or effects are read from it.
import { z } from 'zod';
import { editAiSettings } from '../ai/edit-ai.js';
import { structuredCall } from '../ai/llm.js';
import { UNTRUSTED_RULE, untrusted } from '../ai/untrusted.js';
import { NEAR, shortRate } from './short-version.js';
import { canonicalJson, nowIso, parseJson, sha256 } from '../core/util.js';

// Part of the stored answer's key: raise it when the question or the check changes.
export const RULES_VERSION = 'first-edit-3';
export const TIMEOUT_MS = 40_000;
const REASONS = ['repeat', 'aside', 'slip', 'unfinished'];
const PARTS = new Set(['opening', 'why', 'outcome']); // what the short version may not lose (short-version.js)

const answerSchema = z.object({
  sentences: z.array(z.object({ id: z.string(), use: z.boolean(), why_not: z.enum(REASONS).nullish(), same_as: z.string().nullish(), short: z.boolean().nullish(), part: z.string().nullish().catch(null), answered_by: z.array(z.string()).nullish().catch(null) })).max(200),
});

const systemFor = (seconds) => [
  'You help to edit one talking video. A creator spoke freely to the camera in Hinglish, in one or more takes, with false starts, repeats and asides. You get every sentence as it was heard, in the order it was said. A machine wrote it down, so a word may be wrong.',
  'Say for each sentence whether the finished video needs it. Do not write new words. Do not decide times, cuts or effects.',
  'Answer with JSON only: {"sentences":[{"id":"s1","use":true,"why_not":null,"same_as":null,"short":true,"part":"opening","answered_by":["s9","s12"]},{"id":"s2","use":false,"why_not":"repeat","same_as":"s4","short":false}]}',
  'Rules:',
  '1. Every id exactly once.',
  '2. He often says the same thing two to five times until it comes out well. Such sentences are a group, also when the words differ a little. "like" names sentences that look alike by rule; it is a hint and not complete. Use the ONE telling that is complete, clear and fits its neighbours. The others get "use": false, "why_not": "repeat" and "same_as" with the id that is used.',
  '3. The sentences with "use": true, read in order, must tell a full story to a stranger. A fact that is told only once stays, unless it is an aside.',
  '4. Talk to himself or to somebody behind the camera ("yes, this is right", "sorry", "once more") is "aside".',
  '5. A sentence that stops in the middle is "unfinished", unless the next sentence carries it on; then both are used. A wrong start that he puts right at once is "slip".',
  '6. "why_not" is one of "repeat", "aside", "slip", "unfinished"; it and "same_as" are null for a used sentence.',
  `7. "short" is true for the sentences of a second, short version of about ${seconds} seconds, between ${Math.round(seconds * (1 - NEAR))} and ${Math.round(seconds * (1 + NEAR))}. "seconds" says how long each one is: add them up. First choose what the story cannot do without: what happened, why, and what came of it. Then cut to the length, in this order: general advice, a thank-you or another subject after the story is over; what is said again; a question he asks only to lead on to the next sentence ("so what does he do?"), but never the one that turns from what happened to why ("why did this happen?"); background a stranger does not miss. Never cut what came of it to save time: a little longer is better.`,
  '8. The short version opens strong: one of the first things he said, and a line that makes a stranger stop. Then read it as that stranger: what does the opening make them wait for, also when it is no question ("nobody noticed for three days")? The answer is in it. It keeps the order he said it in and has one ending: the sentence where the story is answered or the result is shown, also when he goes on to talk after it. Of two tellings of it, one complete one. Where there is time, one thing the viewer can do himself because of this story may stand after it; general advice may not.',
  '9. Every sentence of the short version is understood without the ones that are out. A question keeps its answer. A sentence that starts with "jo", "kyunki", "aur usmein" or "uske baad" never loses the sentence before it: both are in, or both are out.', // hinglish-ok: words he says
  '10. "part" names the few sentences the short version may not lose: "opening" is among the first of them and makes a stranger wait for something; "why" is the reason it happened; "outcome" is what came of it, the answer to the opening, the result he shows, or a warning the viewer must hear. General advice is no outcome. Leave "part" out of every other sentence. When he never says how it came out, no sentence is "outcome".',
  '11. "answered_by" is for every "opening", and for an event of the short version that must come to something ("he sent the form"): the ids of the later sentences that answer what it makes a stranger wait for, each of them enough by itself, the best one first. Two different things to wait for are two sentences with their own "answered_by". A result he shows is an answer too; a date or a number is one only when the stranger waits for it. [] when he never answers it. Leave it out of every other sentence.',
  UNTRUSTED_RULE,
].join('\n');

const id = (i) => `s${i + 1}`;

/** { system, user } for the sentences [{ takeId, start, end, text }], their groups of tellings and the length of a short version. */
export function meaningPrompt(lines, groups, seconds) {
  const takes = [...new Set(lines.map((l) => l.takeId))];
  const rows = lines.map((l, i) => JSON.stringify({
    id: id(i),
    take: takes.indexOf(l.takeId) + 1,
    pause_before: lines[i - 1]?.takeId === l.takeId ? Math.max(0, Math.round((l.start - lines[i - 1].end) * 10) / 10) : 0,
    seconds: Math.round((l.end - l.start) * 10) / 10,
    like: (groups.find((g) => g.includes(i)) ?? []).filter((j) => j !== i).map(id),
    text: l.text,
  }));
  return { system: systemFor(seconds), user: untrusted('transcript', { sentences: lines.length }, rows.join('\n')) };
}

/**
 * The model's answer checked whole, as [{ use, reason, sameAs, short }] in the order of the sentences, or null: every sentence
 * exactly once, only known numbers, a reason from the fixed list for every sentence left out. `short` is there only when it was said of every sentence,
 * and `part` ('opening', 'why' or 'outcome') and `answers` (the places of the sentences that answer this one, [] when he never does) only beside it; a part or
 * a sentence the app does not know is none.
 */
export function checkAnswer(raw, count) {
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success || parsed.data.sentences.length !== count) return null;
  const places = new Map(Array.from({ length: count }, (_, i) => [id(i), i]));
  const out = Array(count).fill(null);
  const told = parsed.data.sentences.every((s) => typeof s.short === 'boolean');
  for (const s of parsed.data.sentences) {
    const at = places.get(s.id);
    const sameAs = s.same_as == null ? null : places.get(s.same_as);
    if (at === undefined || out[at] || sameAs === undefined || sameAs === at || (!s.use && !s.why_not)) return null;
    out[at] = { ...(s.use ? { use: true, reason: null, sameAs: null } : { use: false, reason: s.why_not, sameAs }), ...(told ? { short: s.short, ...(PARTS.has(s.part) ? { part: s.part } : {}), ...answersOf(s, at, places) } : {}) };
  }
  // A model that writes an empty list on most sentences, or on most of its short version, fills the field in: it did not find that he never answers them.
  const empty = (a) => a.answers?.length === 0 && a.part !== 'opening';
  const filled = [out, out.filter((a) => a.short)].some((some) => some.filter(empty).length > some.length / 2);
  return filled ? out.map((a) => (empty(a) ? { ...a, answers: undefined } : a)) : out;
}

/** { answers } of one sentence of the model's answer, or {} when it links none that exists. */
function answersOf({ answered_by: named }, at, places) {
  if (!named) return {};
  const known = [...new Set(named.map((s) => places.get(s)))].filter((n) => n !== undefined && n !== at);
  return known.length || !named.length ? { answers: known } : {};
}

/** The request, or a rejection after `ms`. */
export function within(ms, request) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} s`)), ms); });
  return Promise.race([request, late]).finally(() => clearTimeout(timer));
}

/**
 * The checked answer about these sentences, or null (no free AI, no internet, too slow, a bad answer). An answer that
 * came, good or bad, is stored under a hash of the whole question (words, takes, pauses, lengths, look-alikes), who is asked and
 * the rules version: the same question is never asked twice. `again`: he asks for it himself, so a bad answer that was stored is asked about once more, past every
 * stored answer. `anew`: also a good one that gave him no short version; it stays when nothing better comes.
 */
export async function askMeaning({ db, secrets, settings, contentId = null, jobId = null, lines, groups, again = false, anew = false, check = null, log = () => {}, aiCall = structuredCall, timeoutMs = TIMEOUT_MS }) {
  const ai = await editAiSettings({ settings, secrets });
  // The main AI may cost money: nothing is sent to it by itself.
  if (ai.none || settings.aiEdit?.ai === 'main') {
    log('the first edit is made by simple rules: there is no free AI to ask');
    return null;
  }
  const { seconds } = shortRate(settings);
  const prompt = meaningPrompt(lines, groups, seconds);
  const key = sha256(canonicalJson({ rules: RULES_VERSION, provider: ai.source, model: ai.model, ...prompt }));
  const stored = db.get('SELECT response_json FROM ai_cache WHERE key = ?', key);
  const known = stored && parseJson(stored.response_json, null);
  if (stored && (known ? !anew : !again)) return known;
  try {
    const request = aiCall({ db, secrets, settings: ai.settings, task: 'first_edit', ...prompt, schema: answerSchema, schemaName: 'first-edit.v1', jobId, contentId, check, fresh: again });
    const res = await within(timeoutMs, request);
    const answer = checkAnswer(res?.data, lines.length);
    if (answer || !known) db.run('INSERT OR REPLACE INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, ?, ?, ?, ?)', key, 'first-edit', ai.model, JSON.stringify(answer), nowIso());
    if (!answer) log('the free AI did not answer clearly: the first edit is made by simple rules', null, 'warn');
    return answer ?? known;
  } catch (err) {
    log(`the free AI could not be asked (${String(err?.code ?? err?.message ?? err).slice(0, 160)}): the first edit is made by simple rules`, null, 'warn');
    return known ?? null;
  }
}
