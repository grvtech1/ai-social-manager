// The First edit: every sentence of all his takes, in the order he said them, 'in', 'out' or 'ask'. The promise: a
// thing he said only once never leaves by itself (first-edit-words.js). The model's answer can only ask; the app checks
// whether an asked sentence is said again. Pure: the heard words and the checked answer in, new objects out.
import { sentencesFromWords } from './transcript-sentences.js';
import { readerOf } from './first-edit-words.js';
import { tellingsOf } from './first-edit-groups.js';

const BROKEN = new Set(['slip', 'unfinished']);
const WHY_ASKED = Object.freeze({ repeat: 'again', aside: 'side', slip: 'broke', unfinished: 'broke' });

/** Every sentence of every take: [{ takeId, firstWord, lastWord, start, end, text, words }] (takes in the order given). */
export const sentencesOfTakes = (takes) => takes.flatMap((take) => sentencesFromWords(take.words)
  .map((s) => ({ takeId: take.id, ...s, words: take.words.slice(s.firstWord, s.lastWord + 1) })));

const withoutWords = ({ words: _words, ...s }) => s;

/** The staying sentence that says sentence i best (most of its words, then nearest), or null. */
function witnessOf(run, i) {
  const { reader, states, broke } = run;
  const found = states.map((_, j) => j)
    .filter((j) => states[j] === 'in' && (reader.says(i, j) || (broke.has(i) && reader.saysAfterBreak(i, j))))
    .sort((x, y) => reader.covered(i, y) - reader.covered(i, x) || Math.abs(x - i) - Math.abs(y - i));
  return found[0] ?? null;
}

/** What the model would leave out is asked; then what is said again elsewhere, or is only filler, leaves. */
function askTheModelsLines(run, answer) {
  answer.forEach((a, i) => {
    if (a.use) return;
    run.states[i] = 'ask';
    if (BROKEN.has(a.reason)) run.broke.add(i);
  });
  answer.forEach((a, i) => {
    if (!a.use && (witnessOf(run, i) !== null || run.reader.onlyFiller(i))) run.states[i] = 'out';
  });
}

/** Of tellings still in, the last one stays; an earlier one leaves only if that last one says it. */
function keepTheLastTelling(run, groups) {
  for (const group of groups) {
    const left = group.filter((i) => run.states[i] === 'in');
    const last = left.at(-1);
    for (const i of left) if (i !== last && run.reader.says(i, last)) run.states[i] = 'out';
  }
}

/** The last look: whatever left must still be said by what stays; if not, it comes back. */
function bringBack(run) {
  for (let again = true; again;) {
    again = false;
    run.states.forEach((state, i) => {
      if (state !== 'out' || run.reader.onlyFiller(i) || witnessOf(run, i) !== null) return;
      run.states[i] = 'in';
      again = true;
    });
  }
}

/** For each asked sentence, from the last to the first, its numbers and names that no staying sentence has. */
function factsOnlyInAsked(run) {
  const keep = run.states.flatMap((state, i) => (state === 'in' ? [i] : []));
  const facts = run.states.map(() => []);
  for (let i = run.states.length - 1; i >= 0; i -= 1) {
    if (run.states[i] !== 'ask') continue;
    facts[i] = run.reader.onlyIn(i, keep);
    if (facts[i].length) keep.push(i);
  }
  return facts;
}

/** The line the model points at, when it stays (or the line that says it), else null. */
function pointedAt(run, i, sameAs) {
  if (!Number.isInteger(sameAs) || sameAs === i || !run.states[sameAs]) return null;
  if (run.states[sameAs] === 'in') return sameAs;
  return run.states[sameAs] === 'out' ? witnessOf(run, sameAs) : null;
}

function whyAndLike(run, i, answer, facts) {
  const state = run.states[i];
  if (state === 'in') return { why: null, like: null };
  if (state === 'out') {
    if (run.reader.onlyFiller(i)) return { why: 'filler', like: null };
    return { why: run.broke.has(i) ? 'broke' : 'again', like: witnessOf(run, i) };
  }
  const { reason, sameAs } = answer[i];
  return { why: facts.length ? 'fact' : WHY_ASKED[reason] ?? 'side', like: reason === 'repeat' ? pointedAt(run, i, sameAs) : null };
}

/**
 * { takes: [{ id, words: [{ text, start, end }] }], answer: [{ use, reason, sameAs }] per sentence, or null } ->
 * { lines: [{ takeId, firstWord, lastWord, start, end, text, state, why, like, facts }], groups: [[line places]],
 * answered, unheard }. An answer that does not cover every sentence is not used. unheard: what nobody understood (a sentence of
 * its own, src/edit/unheard.js), apart: it is like no other sentence, and the model is not asked about it.
 */
export function firstEdit({ takes, answer = null }) {
  const all = sentencesOfTakes(takes);
  const sentences = all.filter((s) => !s.unheard);
  const reader = readerOf(sentences);
  const groups = tellingsOf(sentences, reader.sound);
  const said = answer?.length === sentences.length ? answer : null;
  const run = { reader, states: sentences.map(() => 'in'), broke: new Set() };
  if (said) askTheModelsLines(run, said);
  keepTheLastTelling(run, groups);
  bringBack(run);
  const facts = factsOnlyInAsked(run);
  const lines = sentences.map((s, i) => ({ ...withoutWords(s), state: run.states[i], ...whyAndLike(run, i, said, facts[i]), facts: facts[i] }));
  return { lines, groups, answered: Boolean(said), unheard: all.filter((s) => s.unheard).map(withoutWords) };
}
