// The First edit: every sentence of all his takes, in the order he said them, 'in', 'out' or 'ask'. The promise: a
// thing he said only once never leaves by itself (first-edit-words.js). The model's answer can only ask; the app checks
// whether an asked sentence is said again. Without an answer the rules ask about what is nearly said again. Pure: the heard words and the checked answer in, new objects out.
import { sentencesFromWords } from './transcript-sentences.js';
import { readerOf } from './first-edit-words.js';
import { tellingsOf } from './first-edit-groups.js';

const BROKEN = new Set(['slip', 'unfinished']);
const LEAST_WORDS = 3; // a video needs three points (recording-package.js)
const WHY_ASKED = Object.freeze({ repeat: 'again', aside: 'side', slip: 'broke', unfinished: 'broke' });

/** Every sentence of every take: [{ takeId, firstWord, lastWord, start, end, text, words }] (takes in the order given). */
export const sentencesOfTakes = (takes) => takes.flatMap((take) => sentencesFromWords(take.words)
  .map((s) => ({ takeId: take.id, ...s, words: take.words.slice(s.firstWord, s.lastWord + 1) })));

const withoutWords = ({ words: _words, ...s }) => s;

/** The staying sentence that says sentence i best (most of its words, then nearest), or null. */
function witnessOf(run, i) {
  const { reader, states, broke, repeat } = run;
  const found = states.map((_, j) => j)
    .filter((j) => states[j] === 'in' && (reader.repeats(i, j) || reader.startOf(i, j) || (repeat.has(i) && reader.says(i, j)) || (broke.has(i) && reader.saysAfterBreak(i, j))))
    .sort((x, y) => reader.covered(i, y) - reader.covered(i, x) || Math.abs(x - i) - Math.abs(y - i));
  return found[0] ?? null;
}

/** What the model would leave out is asked; then what is said again elsewhere, or is only filler, leaves. */
function askTheModelsLines(run, answer) {
  answer.forEach((a, i) => {
    if (a.use) return;
    run.states[i] = 'ask';
    if (BROKEN.has(a.reason)) run.broke.add(i);
    if (a.reason === 'repeat' && a.sameAs !== i && run.states[a.sameAs]) run.repeat.add(i);
  });
  answer.forEach((a, i) => {
    if (!a.use && (witnessOf(run, i) !== null || run.reader.onlyFiller(i))) run.states[i] = 'out';
  });
}

/** A start he broke off leaves when the line he then said stays. */
function dropBrokenStarts(run) {
  for (let i = run.states.length - 2; i >= 0; i -= 1) {
    if (run.states[i] === 'in' && run.states.some((state, j) => state === 'in' && run.reader.startOf(i, j))) { run.states[i] = 'out'; run.starts.add(i); }
  }
}

/**
 * Without an answer of the model he is asked about tellings that are only near: first where another says every word of one, then where it says most.
 * The last one stays when it can. What is there word for word again is not asked: it leaves (keepTheLastTelling).
 */
function askNearTellings(run, { groups, reader }) {
  const staying = (test, i) => run.states.findLastIndex((state, j) => state === 'in' && test(i, j));
  const near = (i) => staying(reader.mayRepeat, i);
  for (const test of [reader.says, reader.mayRepeat]) {
    for (const group of groups) {
      const last = group.at(-1);
      const leaves = (i) => staying((x, j) => (j > x || x === last) && reader.repeats(x, j), i) >= 0;
      for (const i of [...group.slice(0, -1).reverse(), last]) if (run.states[i] === 'in' && !reader.onlyFiller(i) && staying(test, i) >= 0 && !leaves(i)) run.states[i] = 'ask';
    }
  }
  run.near = near;
}

/** What he is asked about must have a line to be compared with; one whose line has left meanwhile stays. */
function askOnlyBeside(run) {
  run.states.forEach((state, i) => { if (state === 'ask' && run.near(i) < 0) run.states[i] = 'in'; });
}

/** Of tellings word for word the last one stays. */
function keepTheLastTelling(run, groups) {
  for (const group of groups) {
    for (const i of group) {
      if (run.states[i] === 'in' && group.some((j) => run.states[j] === 'in' && run.reader.repeats(i, j))) run.states[i] = 'out';
    }
  }
}

/**
 * "Yes, okay" leaves by itself, but not where it may answer a question (there only the model's word lets it go), nor from a recording
 * that says nothing else.
 */
function dropFiller(run, sentences) {
  const talk = sentences.reduce((n, s, i) => n + (run.states[i] === 'in' && !run.reader.onlyFiller(i) ? s.words.length : 0), 0);
  if (talk < LEAST_WORDS) return;
  run.states.forEach((state, i) => { if (state === 'in' && run.reader.onlyFiller(i) && !run.reader.mayAnswer(i)) run.states[i] = 'out'; });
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

/**
 * What the app itself hears: { told } when any other line says all of this one, and of an asked line { heard } when a staying line nearly says it, { twin } the asked line that says it as surely as
 * the promise wants, else {}.
 */
function heardOf({ reader, states, repeat }, i) {
  const told = states.some((_, j) => reader.repeats(i, j) || reader.startOf(i, j) || reader.says(i, j)) ? { told: true } : {};
  if (states[i] !== 'ask') return told;
  const twin = states.findLastIndex((s, j) => s === 'ask' && (reader.repeats(i, j) || (repeat.has(i) && reader.says(i, j))));
  return { ...told, ...(states.some((s, j) => s === 'in' && reader.nearlySays(i, j)) ? { heard: true } : {}), ...(twin >= 0 ? { twin } : {}) };
}

function whyAndLike(run, i, answer, facts) {
  const state = run.states[i];
  if (state === 'in') return { why: null, like: null };
  if (state === 'out') {
    if (run.reader.onlyFiller(i)) return { why: 'filler', like: null };
    return { why: run.broke.has(i) || run.starts.has(i) ? 'broke' : 'again', like: witnessOf(run, i) };
  }
  if (!answer) return { why: facts.length ? 'fact' : 'again', like: run.near(i) };
  const { reason, sameAs } = answer[i];
  return { why: facts.length ? 'fact' : WHY_ASKED[reason] ?? 'side', like: reason === 'repeat' ? pointedAt(run, i, sameAs) : null };
}

/**
 * { takes: [{ id, words: [{ text, start, end }] }], answer: [{ use, reason, sameAs }] per sentence, or null } ->
 * { lines: [{ takeId, firstWord, lastWord, start, end, text, state, why, like, facts, told?, heard?, twin? }], groups: [[line places]],
 * answered, unheard }. An answer that does not cover every sentence is not used. unheard: what nobody understood (a sentence of
 * its own, src/edit/unheard.js), apart: it is like no other sentence, and the model is not asked about it.
 */
export function firstEdit({ takes, answer = null }) {
  const all = sentencesOfTakes(takes);
  const sentences = all.filter((s) => !s.unheard);
  const reader = readerOf(sentences);
  const groups = tellingsOf(sentences, reader.sound);
  const said = answer?.length === sentences.length ? answer : null;
  const run = { reader, states: sentences.map(() => 'in'), broke: new Set(), repeat: new Set(), starts: new Set() };
  if (said) askTheModelsLines(run, said);
  dropBrokenStarts(run);
  if (!said) askNearTellings(run, { groups, reader });
  keepTheLastTelling(run, groups);
  dropFiller(run, sentences);
  bringBack(run);
  if (!said) askOnlyBeside(run);
  const facts = factsOnlyInAsked(run);
  const lines = sentences.map((s, i) => ({ ...withoutWords(s), state: run.states[i], ...whyAndLike(run, i, said, facts[i]), facts: facts[i], ...heardOf(run, i) }));
  return { lines, groups, answered: Boolean(said), unheard: all.filter((s) => s.unheard).map(withoutWords) };
}
