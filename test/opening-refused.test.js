// What cannot go first (src/content/opening-move.js): each is refused in one sentence, and the draft stays as it was.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TALK, scriptShop, shop } from './opening-helpers.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { REFUSED } from '../src/content/opening-move.js';

const recording = shop();
const script = scriptShop();
const lineOf = (v, start) => v.pkg().takePlan.lines.find((l) => l.id === v.idOf(start));
const sourcesOf = (v) => Object.entries(v.wordsByTake).map(([id, words]) => ({ id, words, exclude: [], marked: [] }));

/** opening.use on a package of the video, changed by \`change(pkg)\` first. Returns the package after it. */
function use(v, start, change = (pkg) => pkg, { kind = 'own', takeSources = sourcesOf(v) } = {}) {
  const pkg = change(structuredClone(v.pkg()));
  const before = structuredClone(pkg);
  try {
    return applyEditorCommand({ package: pkg }, { type: 'opening.use', kind, lineId: v.idOf(start) }, { takeSources }).project.package;
  } finally { assert.deepEqual(pkg, before, 'the draft is never changed in place'); }
}
const refuses = (v, start, code, change, options) => assert.throws(() => use(v, start, change, options), (err) => {
  assert.deepEqual([err.message, err.details], [REFUSED[code], { opening: code }], code);
  assert.match(err.message, /^[A-Z][^\n]+\.$/);
  return true;
});

const withLine = (id, change) => (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === id ? { ...l, ...change } : l)) } });
const withPlan = (change) => (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, ...change } });
const withEdit = (change) => (pkg) => ({ ...pkg, editSettings: { ...pkg.editSettings, ...change } });
const withPoint = (id, change) => (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s) => (s.id === id ? { ...s, ...change } : s)) });

test('the sentence itself: it opens already, it is cut, it is in no take, nobody understood it, it was kept by its place', () => {
  const chai = recording.idOf('chai');
  refuses(recording, 'namaste', 'first');
  refuses(recording, 'chai', 'cut', withLine(chai, { status: 'dropped', decision: 'drop' }));
  refuses(recording, 'chai', 'missing', withLine(chai, { status: 'missing', takeId: undefined }));
  refuses(recording, 'chai', 'unheard', withPlan({ marks: [{ lineId: chai, ask: 'unheard' }] }));
  // a sentence whose words are gone from the transcript, but for one between its neighbours: the line finder keeps it by its place
  const { takeId, start, end } = lineOf(script, 'Your customers');
  const blurred = sourcesOf(script).map((t) => (t.id !== takeId ? t : { ...t, words: t.words.map((w) => (w.start >= start && w.end <= end && w.text !== 'customers' ? { ...w, text: 'mmh' } : w)) }));
  refuses(script, 'Your customers', 'unclear', undefined, { takeSources: blurred });
});

test('a sentence of one word stays: the join plays one word between two sentences, so it would be said twice', () => {
  const v = shop([['meri dukaan ka hisaab roz hota tha', 'suno', 'printer subah chalta hi nahi tha', 'grahak bahar khade rehte the'], TALK[1]]);
  refuses(v, 'suno', 'place');
});

test('the part it leaves: its own picture or role, the third part of a script, only cut sentences left', () => {
  refuses(script, 'This small', 'picture', withPoint('fix', { shot: 'cutaway' }));
  refuses(script, 'Clean the', 'picture');
  refuses(script, 'Follow for', 'picture');
  const three = ['hook', 'fix', 'cta'];
  refuses(script, 'This small', 'parts', (pkg) => ({ ...pkg, scenes: pkg.scenes.filter((s) => three.includes(s.id)), takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.filter((l) => three.includes(l.sceneId)) } }));
  refuses(script, 'The old', 'alone', withLine(script.idOf('Your customers'), { status: 'dropped', decision: 'drop' }));
  assert.equal(use(shop([TALK[0].slice(0, 2), TALK[1].slice(0, 2)]), 'yeh dekho').scenes.length > 0, true, 'a recording may be shorter than three parts');
});

test('a card, a page or a pop-up that waits for one of its words, in its own part and in the first one', () => {
  const beats = (word) => ({ beats: [{ word, text: 'Look', kind: 'keyword' }] });
  refuses(script, 'The old', 'card', withPoint('why', beats('printer')));
  refuses(script, 'The old', 'card', withPoint('why', beats('morning wait')), undefined); // its words stand in two sentences
  refuses(script, 'The old', 'card', withPoint('why', { broll: { kind: 'page', page: { marks: [{ text: 'a line', word: 'morning' }], stamps: [] } } }));
  refuses(script, 'The old', 'card', withPoint('why', { broll: { kind: 'motion', motion: { items: [{ text: 'a rule', word: 'stops' }] } } }));
  refuses(script, 'The old', 'card', withPoint('hook', beats('the')));
  assert.equal(use(script, 'The old', withPoint('why', beats('customers'))).scenes[1].beats[0].word, 'customers', 'a word of the other sentence keeps its pop-up');
});

test('a card that moves at set times in one of the two parts', () => {
  const moves = (sceneId) => withEdit({ transforms: [{ sceneId, x: 0.5, y: 0.5, scale: 1, opacity: 1, keyframes: [{ at: 1, x: 0.5, y: 0.5, scale: 1, opacity: 1 }] }] });
  for (const sceneId of ['hook', 'why']) refuses(script, 'The old', 'moves', moves(sceneId));
  assert.throws(() => use(script, 'The old', moves('how')), (err) => err.details?.opening !== 'moves', 'another part is no reason');
});

test('captions with times set by hand', () => {
  refuses(recording, 'chai', 'captions', withEdit({ captions: { cues: [{ start: 1, end: 2, text: 'by hand' }] } }));
  refuses(recording, 'chai', 'captions', withEdit({ captionOverride: [{ cueIndex: 0, startMs: 0, endMs: 900, text: 'by hand' }] }));
});

test('an insert, a faster part, an effect or a caption that runs past the sentence', () => {
  const { takeId, start, end } = lineOf(recording, 'chai');
  const past = { takeId, from: start + 0.4, to: end + 1.5 };
  const [firstWord, lastWord] = [0, 9];
  refuses(recording, 'chai', 'insert', withEdit({ inserts: [{ ...past, fromWord: firstWord, toWord: lastWord, look: 'text' }] }));
  refuses(recording, 'chai', 'speed', withPlan({ speedRanges: [{ ...past, firstWord, lastWord, speed: 1.25 }] }));
  const anchor = { ...past, sceneId: 'p2', firstWord, lastWord, heard: 'x' };
  refuses(recording, 'chai', 'effect', withEdit({ effects: [{ id: 'fx1', effect: 'zoom', params: {}, anchor }] }));
  refuses(recording, 'chai', 'caption', withEdit({ captions: { cues: [{ id: 'cq1', start: 1, end: 2, text: 'x', anchor }] } }));
  const over = { ...past, from: start - 2, to: end + 2 };
  refuses(recording, 'chai', 'speed', withPlan({ speedRanges: [{ ...over, firstWord, lastWord, speed: 1.25 }] }));
});

test('too long, too many facts, a script that changed since the takes were chosen, no such opening any more', () => {
  const [first] = script.pkg().scenes;
  refuses(script, 'The old', 'long', (pkg) => ({ ...pkg, scenes: pkg.scenes.map((s) => (s === pkg.scenes[0] ? { ...s, narration: `${first.narration.slice(0, -1)} ${'and more '.repeat(38)}now.` } : s)) }));
  refuses(script, 'The old', 'facts', (pkg) => withPoint('why', { claimIds: ['c4', 'c5', 'c6'] })(withPoint('hook', { claimIds: ['c1', 'c2', 'c3'] })(pkg)));
  refuses(script, 'The old', 'stale', withPoint('hook', { narration: 'Another first sentence. Nobody tells you where it goes.' }));
  refuses(recording, 'chai', 'none', undefined, { kind: 'result' });
  refuses(recording, 'chai', 'none', undefined, { kind: 'straight' });
});
