// One question to the free text AI before the first edit is made: which heard words are written wrong. Same door and same rules as
// ask-meaning.js: text only, never the AI that may cost money, 40 seconds, the answer kept so that the same words are never asked
// twice. The AI only proposes. Every proposal is checked here against the words that were heard: a few are taken, those that may turn
// a meaning or stand on nothing but the AI's word are shown to him, and the rest is dropped. Without an answer nothing changes.
import { z } from 'zod';
import { editAiSettings } from '../ai/edit-ai.js';
import { structuredCall } from '../ai/llm.js';
import { UNTRUSTED_RULE, untrusted } from '../ai/untrusted.js';
import { canonicalJson, nowIso, parseJson, sha256 } from '../core/util.js';
import { TIMEOUT_MS, within } from './ask-meaning.js';
import { alikeEars, ear } from './ear.js';
import { bare, isCommon, sameSpelling } from './common-words.js';
import { isCapital, knownWord, MAX_PAIR_WORDS, phrase } from './heard-finish.js';
import { hasNo, soundsSame, turnsMeaning, turnsRound, wordsOf } from './respelled.js';

// Part of the stored answer's key: raise it when the question or the checks change.
export const RULES_VERSION = 'spelling-2';
const MAX_SENTENCES = 200;
const MAX_FIXES = 120; // an answer with more is no list of mistakes
const MAX_ASKED = 12; // he is not sent through more than this for the AI's sake
const NAME_ALIKE = 0.5; // ear.js: below it two words have nothing in common

const answerSchema = z.object({ fixes: z.array(z.object({ sentence: z.string().max(12), heard: z.string().min(1).max(80), right: z.string().min(1).max(80) })).max(MAX_FIXES) });

const SYSTEM = [
  'A creator spoke to the camera in Hinglish: Hindi in Roman letters, mixed with English. A machine wrote down what it heard, so some words are written wrong: names, months, English words by their sound, and Hindi words with a letter too few. You get every sentence with its id, and what he typed himself about the video.',
  'Find the words that are written wrong and say what he said. Change the spelling only, never what he says: no better words, no grammar, no translation, no word more or less, no other number.',
  'Answer with JSON only: {"fixes":[{"sentence":"s2","heard":"klaud","right":"Claude"}]}',
  'Rules:',
  '1. "heard" is copied from that sentence exactly: only the wrong word, or at most three words that belong together.',
  '2. "right" sounds the same as "heard". If you are not sure what he said, leave it out.',
  '3. Hindi stays in Roman letters, in the everyday spelling: "nahi", "hai", "mein", "karta".', // hinglish-ok: the spelling the question asks for
  '4. A sentence with nothing wrong is not in the list. An empty list is a good answer.',
  UNTRUSTED_RULE,
].join('\n');

const idOf = (i) => `s${i + 1}`;

/** { system, user } for the sentences [text] and what he typed for this video. */
export function spellingPrompt(sentences, typed = []) {
  const rows = sentences.map((text, i) => JSON.stringify({ id: idOf(i), text }));
  return { system: SYSTEM, user: [untrusted('typed', { lines: typed.length }, typed.join('\n')), untrusted('transcript', { sentences: sentences.length }, rows.join('\n'))].join('\n') };
}

/** The places in a sentence (its words) where a phrase stands. */
const placesOf = (words, heard) => {
  const [size, wanted] = [wordsOf(heard).length, phrase(heard)];
  return wanted ? words.flatMap((_, i) => (i + size <= words.length && phrase(words.slice(i, i + size).join(' ')) === wanted ? [i] : [])) : [];
};

const nearBy = (a, b) => alikeEars(ear(a.join('')), ear(b.join('')));
/** Whether one of the words is simply left out in the shorter text: "Claude app" for "Claude", not "phila de phia" for "Philadelphia". */
const leavesOut = (long, short) => long.length > short.length && long.some((_, k) => nearBy(long.toSpliced(k, 1), short) >= nearBy(long, short));

const LATIN = /^[\x21-\x7e’]+$/; // Hindi stays in Roman letters

/**
 * What becomes of one proposal, by its words alone: 'take', 'ask' (he is shown it) or null. Taken is only a word that is written wrong for
 * sure: it is in no list, and what it becomes sounds the same and is a word the app or he knows. What reads well as it stands is asked at most.
 */
function verdict(heard, right, isKnown) {
  const fits = right.length && right.every((w) => LATIN.test(w) && bare(w)) && Math.max(heard.length, right.length) <= MAX_PAIR_WORDS && phrase(heard.join(' ')) !== phrase(right.join(' '));
  if (!fits) return null;
  if (turnsRound(heard, right)) return 'ask';
  if (hasNo(heard) !== hasNo(right) || leavesOut(heard, right) || leavesOut(right, heard)) return null;
  const knows = (w) => isCommon(w) || isKnown(w);
  const isNumber = (w) => /\d/.test(w);
  const digits = [...heard, ...right].some(isNumber);
  const spoken = heard.filter((w) => !isNumber(w));
  const readsWell = spoken.every(knows);
  if (soundsSame(heard, right)) {
    if (readsWell) return heard.length === right.length && heard.every((w, k) => sameSpelling(bare(w), bare(right[k]))) ? null : 'ask';
    const otherWord = turnsMeaning(heard, right) || (heard.some(isCapital) && right.every(isCommon)); // a name is no plain word heard wrong
    return !otherWord && right.every((w) => isNumber(w) || knows(w)) ? 'take' : 'ask';
  }
  // a name can be heard badly, but not as just anything
  return !digits && !readsWell && heard.length === right.length && nearBy(heard, right) >= NAME_ALIKE ? 'ask' : null;
}

/**
 * The proposals that stand: { take, ask }, each [{ sentence (its number), first, last, right }] by the words of the sentence.
 * raw: the AI's answer; sentences: [text]; typed: what he typed. Whoever wants to change more than a third of a
 * sentence is not reading its spelling: all of it is dropped.
 */
export function checkSpelling(raw, sentences, { typed = [] } = {}) {
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success) return { take: [], ask: [] };
  const isKnown = knownWord(typed);
  const all = sentences.map((text, i) => {
    const words = wordsOf(text);
    const found = parsed.data.fixes.filter((f) => f.sentence === idOf(i)).flatMap(({ heard, right }) => {
      const [h, r] = [wordsOf(heard), wordsOf(right)];
      return placesOf(words, heard).map((first) => ({ does: verdict(words.slice(first, first + h.length), r, isKnown), sentence: i, first, last: first + h.length - 1, right: r.join(' ') }));
    });
    const single = found.filter((f, k) => !found.slice(0, k).some((x) => x.first <= f.last && f.first <= x.last));
    const changed = single.reduce((n, f) => n + f.last - f.first + 1, 0);
    return changed > Math.max(1, Math.floor(words.length / 3)) ? [] : single.filter((f) => f.does); // it wants another sentence, not the right spelling
  }).flat();
  const of = (what) => all.filter((f) => f.does === what).map(({ does: _does, ...f }) => f);
  return { take: of('take'), ask: of('ask').slice(0, MAX_ASKED) };
}


/** What the free AI proposes for these sentences, checked: { take, ask }; null when it was not asked or did not answer. Never throws. */
export async function askSpelling({ db, secrets, settings, contentId = null, jobId = null, sentences, typed = [], check = null, log = () => {}, aiCall = structuredCall, timeoutMs = TIMEOUT_MS }) {
  try {
    const some = sentences.slice(0, MAX_SENTENCES);
    const ai = await editAiSettings({ settings, secrets });
    if (!some.length || ai.none || settings.aiEdit?.ai === 'main') return null; // the main AI may cost money: nothing is sent to it by itself
    const key = sha256(canonicalJson({ rules: RULES_VERSION, model: ai.model ?? ai.source, words: some, typed }));
    const stored = db.get('SELECT response_json FROM ai_cache WHERE key = ?', key);
    if (stored) return checkSpelling(parseJson(stored.response_json, null), some, { typed });
    const request = aiCall({ db, secrets, settings: ai.settings, task: 'first_edit', ...spellingPrompt(some, typed), schema: answerSchema, schemaName: 'heard-spelling.v1', jobId, contentId, check });
    const res = await within(timeoutMs, request);
    db.run('INSERT OR REPLACE INTO ai_cache (key, provider, model, response_json, created_at) VALUES (?, ?, ?, ?, ?)', key, 'heard-spelling', ai.model, JSON.stringify(res?.data ?? null), nowIso());
    return checkSpelling(res?.data, some, { typed });
  } catch (err) {
    log(`the free AI did not read the spelling: ${String(err?.message ?? err).slice(0, 200)}. The app's own rules are used`, null, 'warn');
    return null;
  }
}
