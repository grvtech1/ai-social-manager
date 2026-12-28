// One question to the free text AI for the First edit: which sentence repeats which, which broke off, which is side
// talk. Text only, through the same door as the other AI Edit calls (ai/edit-ai.js), his words wrapped as untrusted
// text. The answer is checked whole; anything wrong, slow or missing is null and the rules decide alone. The answer
// can only ask (first-edit.js): no words, times or effects are read from it.
import { z } from 'zod';
import { editAiSettings } from '../ai/edit-ai.js';
import { structuredCall } from '../ai/llm.js';
import { UNTRUSTED_RULE, untrusted } from '../ai/untrusted.js';
import { canonicalJson, nowIso, parseJson, sha256 } from '../core/util.js';

// Part of the stored answer's key: raise it when the question or the check changes.
export const RULES_VERSION = 'first-edit-1';
export const TIMEOUT_MS = 40_000;
const REASONS = ['repeat', 'aside', 'slip', 'unfinished'];

const answerSchema = z.object({
  sentences: z.array(z.object({ id: z.string(), use: z.boolean(), why_not: z.enum(REASONS).nullish(), same_as: z.string().nullish() })).max(200),
});

const SYSTEM = [
  'You help to edit one talking video. A creator spoke freely to the camera in Hinglish, in one or more takes, with false starts, repeats and asides. You get every sentence as it was heard, in the order it was said. A machine wrote it down, so a word may be wrong.',
  'Say for each sentence whether the finished video needs it. Do not write new words. Do not decide times, cuts or effects.',
  'Answer with JSON only: {"sentences":[{"id":"s1","use":true,"why_not":null,"same_as":null},{"id":"s2","use":false,"why_not":"repeat","same_as":"s4"}]}',
  'Rules:',
  '1. Every id exactly once.',
  '2. He often says the same thing two to five times until it comes out well. Such sentences are a group, also when the words differ a little. "like" names sentences that look alike by rule; it is a hint and not complete. Use the ONE telling that is complete, clear and fits its neighbours. The others get "use": false, "why_not": "repeat" and "same_as" with the id that is used.',
  '3. The sentences with "use": true, read in order, must tell a full story to a stranger. A fact that is told only once stays, unless it is an aside.',
  '4. Talk to himself or to somebody behind the camera ("yes, this is right", "sorry", "once more") is "aside".',
  '5. A sentence that stops in the middle is "unfinished", unless the next sentence carries it on; then both are used. A wrong start that he puts right at once is "slip".',
  '6. "why_not" is one of "repeat", "aside", "slip", "unfinished"; it and "same_as" are null for a used sentence.',
  UNTRUSTED_RULE,
].join('\n');

const id = (i) => `s${i + 1}`;

/** { system, user } for the sentences [{ takeId, start, end, text }] and their groups of tellings. */
export function meaningPrompt(lines, groups) {
  const takes = [...new Set(lines.map((l) => l.takeId))];
  const rows = lines.map((l, i) => JSON.stringify({
    id: id(i),
    take: takes.indexOf(l.takeId) + 1,
    pause_before: lines[i - 1]?.takeId === l.takeId ? Math.max(0, Math.round((l.start - lines[i - 1].end) * 10) / 10) : 0,
    like: (groups.find((g) => g.includes(i)) ?? []).filter((j) => j !== i).map(id),
    text: l.text,
  }));
  return { system: SYSTEM, user: untrusted('transcript', { sentences: lines.length }, rows.join('\n')) };
}

/**
 * The model's answer checked whole, as [{ use, reason, sameAs }] in the order of the sentences, or null: every sentence
 * exactly once, only known numbers, a reason from the fixed list for every sentence left out.
 */
export function checkAnswer(raw, count) {
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success || parsed.data.sentences.length !== count) return null;
  const places = new Map(Array.from({ length: count }, (_, i) => [id(i), i]));
  const out = Array(count).fill(null);
  for (const s of parsed.data.sentences) {
    const at = places.get(s.id);
    const sameAs = s.same_as == null ? null : places.get(s.same_as);
    if (at === undefined || out[at] || sameAs === undefined || sameAs === at || (!s.use && !s.why_not)) return null;
    out[at] = s.use ? { use: true, reason: null, sameAs: null } : { use: false, reason: s.why_not, sameAs };
  }
  return out;
}

/** The request, or a rejection after `ms`. */
export function within(ms, request) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} s`)), ms); });
  return Promise.race([request, late]).finally(() => clearTimeout(timer));
}

/**
 * The checked answer about these sentences, or null (no free AI, no internet, too slow, a bad answer). An answer that
 * came, good or bad, is stored under a hash of the words, the model's name and the rules version: the same words are
 * never asked twice.
 */
export async function askMeaning({ db, secrets, settings, contentId = null, jobId = null, lines, groups, log = () => {}, aiCall = structuredCall, timeoutMs = TIMEOUT_MS }) {
  const ai = await editAiSettings({ settings, secrets });
  // The main AI may cost money: nothing is sent to it by itself.
  if (ai.none || settings.aiEdit?.ai === 'main') {
    log('the first edit is made by simple rules: there is no free AI to ask');
    return null;
  }
  const key = sha256(canonicalJson({ rules: RULES_VERSION, model: ai.model ?? ai.source, words: lines.map((l) => l.text) }));
  const stored = db.get('SELECT response_json FROM ai_cache WHERE key = ?', key);
  if (stored) return parseJson(stored.response_json, null);
  try {
    const request = aiCall({ db, secrets, settings: ai.settings, task: 'first_edit', ...meaningPrompt(lines, groups), schema: answerSchema, schemaName: 'first-edit.v1', jobId, contentId });
    const res = await within(timeoutMs, request);
    const answer = checkAnswer(res?.data, lines.length);
    db.run('INSERT OR REPLACE INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, ?, ?, ?, ?)', key, 'first-edit', ai.model, JSON.stringify(answer), nowIso());
    if (!answer) log('the free AI did not answer clearly: the first edit is made by simple rules', null, 'warn');
    return answer;
  } catch (err) {
    log(`the free AI could not be asked (${String(err?.code ?? err?.message ?? err).slice(0, 160)}): the first edit is made by simple rules`, null, 'warn');
    return null;
  }
}
