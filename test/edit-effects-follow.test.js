// Effects stay on their words when he cuts, restores, splits, copies, reorders, changes the speed or takes another telling
// (the captions' own rules), and the table of section 2 of the plan: what each effect then does and the sentence he reads.
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { effectNotes } from '../src/content/edit-effects.js';
import { carryWordEdits } from '../src/content/word-edits-carry.js';
import { placeWords } from '../src/edit/caption-anchors.js';
import { frameAt } from '../src/footage-fx/frames.js';
import { planFootage } from '../src/footage-fx/index.js';
import { TAKE, TAKE_B, WORDS, WORDS_B, context, makePackage, openDb, planJoin, wordIndex } from './caption-anchors-helpers.js';

before(() => openDb('edit-effects-follow'));

const go = (project, command, ctx = context()) => applyEditorCommand(project, command, ctx).project;
const effects = (project) => project.package.editSettings?.effects ?? [];
const add = (first, last = first, effect = 'zoom') => ({ type: 'effect.set', effect, takeId: TAKE, firstWord: wordIndex(first), lastWord: wordIndex(last) });
/** One zoom on "OpenAI released another model" (point s3). */
const made = () => go({ package: makePackage() }, add('OpenAI', 'model'));
const cut = (project, first, last = first, on = true) => go(project, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: wordIndex(first), lastWord: wordIndex(last) }], cut: on });
const notes = (project) => effectNotes(project.package).map((n) => [n.drawn, n.message]);
const lineWords = (texts) => texts.map((text, i) => ({ text, start: 1 + i * 0.4, end: 1.3 + i * 0.4 }));
const retake = (project, words) => go(project, { type: 'line.take', lineId: 's3:1', takeId: TAKE_B, firstWord: 0, lastWord: words.length - 1 }, { takeWords: words });
/** What the planner draws for the project: its words are those of the joined clip the app itself plans. */
async function drawn(project, wordsB = WORDS_B) {
  const plan = await planJoin(project.package);
  const words = placeWords(plan.clip, { [TAKE]: WORDS, [TAKE_B]: wordsB });
  return { words, ...planFootage({ clip: { frames: 3000 }, words, effects: effects(project) }) };
}

test('nothing changed: the part starts 8 frames before the first of its words in the joined clip', async () => {
  const { words, parts, notes: said } = await drawn(made());
  assert.deepEqual(said, []);
  const first = words.find((w) => w.takeId === TAKE && w.index === wordIndex('OpenAI'));
  assert.equal(parts[0].startFrame, frameAt(first.start) - 8);
});

test('some words cut: it stays on the words left, with a check mark', async () => {
  const project = cut(made(), 'OpenAI');
  assert.equal(effects(project)[0].anchor.review, true);
  assert.deepEqual(notes(project), [[true, 'Some of its words were cut. Check it.']]);
  const { words, parts } = await drawn(project);
  assert.equal(parts[0].startFrame, frameAt(words.find((w) => w.index === wordIndex('released')).start) - 8);
  assert.deepEqual(notes(cut(project, 'OpenAI', 'OpenAI', false)), [], 'the word put back takes the mark off');
});

test('all its words cut: kept, not drawn, and it returns when they are restored', async () => {
  const project = cut(made(), 'OpenAI', 'model');
  assert.equal(effects(project).length, 1);
  assert.deepEqual(notes(project), [[false, 'Its words were cut']]);
  assert.equal((await drawn(project)).notes[0].message, 'Its words were cut');
  const back = cut(project, 'OpenAI', 'model', false);
  assert.deepEqual(notes(back), []);
  assert.equal((await drawn(back)).parts.length, 1);
});

test('a sentence left out is the same as its words cut', () => {
  const out = go(made(), { type: 'line.decision', lineId: 's3:1', decision: 'drop' });
  assert.deepEqual(notes(out), [[false, 'Its words were cut']]);
  assert.deepEqual(notes(go(out, { type: 'line.decision', lineId: 's3:1', decision: null })), []);
});

test('sentence taken again: it moves to the same words in the new take', async () => {
  const out = retake(made(), WORDS_B);
  assert.deepEqual([effects(out)[0].anchor.takeId, effects(out)[0].anchor.firstWord, effects(out)[0].anchor.lastWord], [TAKE_B, 1, 4]);
  assert.deepEqual(notes(out), []);
  assert.equal((await drawn(out)).parts.length, 1);
});

test('sentence taken again and its words are not found: not drawn, pick the words again', async () => {
  const words = lineWords(['Today', 'Open', 'AI', 'released', 'another', 'model', 'for', 'everyone.']);
  const out = retake(made(), words);
  assert.deepEqual([effects(out)[0].anchor.takeId, effects(out)[0].anchor.why], [TAKE, 'Pick the words again']);
  assert.deepEqual(notes(out), [[false, 'Pick the words again']]);
  assert.equal((await drawn(out, words)).notes[0].message, 'Pick the words again');
});

test('split: an effect wholly in one part goes with it; one across the split stays and is marked', () => {
  const clean = go(made(), { type: 'point.split', sceneId: 's3', wordIndex: 1 });
  const right = clean.package.scenes.find((s) => s.narration.startsWith('OpenAI')).id;
  assert.deepEqual([effects(clean)[0].anchor.sceneId, notes(clean)], [right, []]);
  const across = go(made(), { type: 'point.split', sceneId: 's3', wordIndex: 3 });
  assert.deepEqual(notes(across), [[true, 'This effect runs across the split. Check where it should be.']]);
});

test('copy a point: the copy has its own effect; past 12 the copy is refused', () => {
  const out = go(made(), { type: 'point.duplicate', sceneId: 's3' });
  const [first, second] = effects(out);
  assert.deepEqual([first.id, second.id], ['fx1', 'fx2']);
  assert.notEqual(first.anchor.sceneId, second.anchor.sceneId);
  assert.deepEqual({ ...second.anchor, sceneId: 's3' }, first.anchor);
  const words = ['Today', 'OpenAI', 'released', 'another', 'model', 'for', 'everyone'];
  const full = words.reduce((project, word) => go(project, add(word, word, 'whip')), made());
  assert.throws(() => go(full, { type: 'point.duplicate', sceneId: 's3' }), /at most 12 effects\. Take one off before you copy this point\./);
});

test('remove a point: its effects go with it; reorder and speed leave them as they are', () => {
  const two = go(made(), add('Water'));
  const removed = go(two, { type: 'point.remove', sceneId: 's3' });
  assert.deepEqual(effects(removed).map((e) => e.anchor.sceneId), ['s2']);
  assert.equal(Object.hasOwn(go(removed, { type: 'point.remove', sceneId: 's2' }).package.editSettings ?? {}, 'effects'), false);
  assert.deepEqual(effects(go(two, { type: 'point.move', sceneId: 's3', toIndex: 4 })), effects(two));
  const faster = go(two, { type: 'speed.range', takeId: TAKE, firstWord: wordIndex('OpenAI'), lastWord: wordIndex('model'), speed: 1.2 });
  assert.deepEqual(effects(faster), effects(two));
});

test('takes chosen again: an effect follows its sentence to the new take, or asks for its words', () => {
  const project = made();
  const before = project.package;
  const moved = (words) => {
    const lines = before.takePlan.lines.map((l) => (l.id === 's3:1' ? { ...l, takeId: TAKE_B, start: words[0].start, end: words.at(-1).end } : l));
    return carryWordEdits(before, { ...before, takePlan: { ...before.takePlan, lines } }, { [TAKE]: WORDS, [TAKE_B]: words }).package;
  };
  const found = moved(WORDS_B).editSettings.effects[0];
  assert.deepEqual([found.anchor.takeId, found.anchor.firstWord, found.anchor.why], [TAKE_B, 1, undefined]);
  const lost = moved(lineWords(['Today', 'a', 'new', 'model', 'arrived.'])).editSettings.effects[0];
  assert.deepEqual([lost.anchor.takeId, lost.anchor.why], [TAKE, 'Pick the words again']);
  assert.deepEqual(carryWordEdits(before, before, { [TAKE]: WORDS }).package.editSettings.effects, before.editSettings.effects);
});

test('takes chosen again with other words on the same take: pick the words again', () => {
  const before = made().package;
  const shifted = WORDS.map((w) => ({ ...w, start: w.start + 1, end: w.end + 1 }));
  const lines = before.takePlan.lines.map((l) => ({ ...l, start: l.start + 1, end: l.end + 1 }));
  const out = carryWordEdits(before, { ...before, takePlan: { ...before.takePlan, lines } }, { [TAKE]: shifted }).package;
  assert.equal(out.editSettings.effects[0].anchor.why, 'Pick the words again');
});

test('a package without effects is left as it was by the same commands', () => {
  const project = { package: makePackage() };
  for (const command of [{ type: 'point.duplicate', sceneId: 's3' }, { type: 'point.split', sceneId: 's3', wordIndex: 3 }, { type: 'point.remove', sceneId: 's3' }]) {
    assert.equal(go(project, command).package.editSettings, undefined, command.type);
  }
});

// ---- an effect over two sentences of one point ----
const overTwo = () => go({ package: makePackage() }, add('model', 'Developers'));

test('split: a two-sentence effect goes with the part that holds it, and is marked only when both parts do', () => {
  const split = (at) => go(overTwo(), { type: 'point.split', sceneId: 's3', wordIndex: at });
  const right = split(1);
  assert.equal(effects(right)[0].anchor.sceneId, right.package.scenes.find((s) => s.narration.startsWith('OpenAI')).id);
  assert.deepEqual(notes(right), []);
  const left = split(9);
  assert.deepEqual([effects(left)[0].anchor.sceneId, notes(left)], ['s3', []]);
  assert.deepEqual(notes(split(7)), [[true, 'This effect runs across the split. Check where it should be.']]);
});

test('takes chosen again for one sentence of a two-sentence effect: it is marked', () => {
  const before = overTwo().package;
  const words = lineWords(['Developers', 'tried', 'it', 'immediately.']);
  const lines = before.takePlan.lines.map((l) => (l.id === 's3:2' ? { ...l, takeId: TAKE_B, start: words[0].start, end: words.at(-1).end } : l));
  const out = carryWordEdits(before, { ...before, takePlan: { ...before.takePlan, lines } }, { [TAKE]: WORDS, [TAKE_B]: words }).package;
  assert.equal(out.editSettings.effects[0].anchor.why, 'Some of its words now come from another take. Check it.');
});

test('"pick the words again" stays through a cut and its undoing, until he picks them', () => {
  const [effect] = effects(made());
  const marked = { ...effect, anchor: { ...effect.anchor, review: true, why: 'Pick the words again' } };
  const stale = { package: { ...made().package, editSettings: { effects: [marked] } } };
  const back = cut(cut(stale, 'OpenAI'), 'OpenAI', 'OpenAI', false);
  assert.deepEqual(notes(back), [[false, 'Pick the words again']]);
  const picked = go(back, { type: 'effect.move', id: 'fx1', takeId: TAKE, firstWord: wordIndex('OpenAI'), lastWord: wordIndex('model') });
  assert.deepEqual(notes(picked), []);
});
