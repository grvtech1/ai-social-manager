// R5 P3a: the strict shape of a proposal (src/content/edit-propose/schema.js), built from the editor's own field schemas.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-schema.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { editorCommandSchema, parseEditorCommand } from '../src/content/edit-project.js';
import { AI_KINDS, aiCommandSchema, proposalItemSchema, proposalSchema } from '../src/content/edit-propose/schema.js';

const VALID = [
  { type: 'line.decision', lineId: 'l3', decision: 'drop' },
  { type: 'line.decision', lineId: 'l3', decision: null },
  { type: 'take.exclude', takeId: 't1', firstWord: 12, lastWord: 14 },
  { type: 'trim.atWord', sceneIndex: 1, wordIndex: 40, side: 'start' },
  { type: 'caption.override', cueIndex: 3, text: 'Gemini is great' },
  { type: 'scene.layout', sceneId: 'p2', layout: 'split' },
  { type: 'pace.set', speed: 1.03 },
  { type: 'pauses.set', face: 0.9 },
  { type: 'pauses.set', face: 0.9, broll: 1.2 },
  { type: 'music.set', volumeDb: -24 },
  { type: 'sfx.set', enabled: false },
  { type: 'sfx.set', volumeDb: -18 },
  { type: 'point.move', sceneId: 'p3', toIndex: 2 },
];
const item = (cmd, why = 'Because it reads better') => ({ cmd, why });
const ok = (schema, value) => schema.safeParse(value).success;

test('the ten allowed kinds, and only those', () => {
  assert.deepEqual([...AI_KINDS].sort(), ['caption.override', 'line.decision', 'music.set', 'pace.set', 'pauses.set', 'point.move', 'scene.layout', 'sfx.set', 'take.exclude', 'trim.atWord']);
  assert.ok(Object.isFrozen(AI_KINDS));
});

test('every valid form is accepted', () => {
  for (const cmd of VALID) assert.ok(ok(aiCommandSchema, cmd), JSON.stringify(cmd));
});

test('every other kind of the editor is refused, as is an unknown one', () => {
  const others = editorCommandSchema.options.map((o) => o.shape.type.value).filter((k) => !AI_KINDS.includes(k));
  assert.ok(others.length >= 13, `${others.length} other kinds`);
  for (const type of [...others, 'publish', 'approve', 'point.explode', '', 7, null]) assert.equal(ok(aiCommandSchema, { type }), false, String(type));
  assert.equal(ok(aiCommandSchema, {}), false);
  assert.equal(ok(aiCommandSchema, null), false);
  assert.equal(ok(aiCommandSchema, 'pace.set'), false);
});

test('a field the model may not set is refused: files, times, confirmations, extra names', () => {
  const bad = [
    { type: 'music.set', volumeDb: -20, assetId: 'x' },
    { type: 'music.set', volumeDb: -20, enabled: false },
    { type: 'music.set', volumeDb: -20, mute: true },
    { type: 'music.set' },
    { type: 'sfx.set', volumeDb: -20, mute: true },
    { type: 'sfx.set' },
    { type: 'pauses.set' },
    { type: 'take.exclude', takeId: 't1', ranges: [{ from: 1, to: 2 }] },
    { type: 'take.exclude', takeId: 't1', firstWord: 1 },
    { type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'start', confirmDropLine: true },
    { type: 'caption.override', cueIndex: 1, text: 'x', startMs: 0, endMs: 5000 },
    { type: 'point.move', sceneId: 'p2', toIndex: 1, extra: 1 },
    { type: 'pace.set', speed: 1.02, publish: true },
  ];
  for (const cmd of bad) assert.equal(ok(aiCommandSchema, cmd), false, JSON.stringify(cmd));
});

test('values out of the editor\'s own ranges are refused (the ranges are the editor\'s, not copies)', () => {
  const bad = [
    { type: 'pace.set', speed: 2 }, { type: 'pace.set', speed: 0.5 }, { type: 'pace.set', speed: '1.02' }, { type: 'pace.set', speed: NaN }, { type: 'pace.set', speed: Infinity },
    { type: 'pauses.set', face: 0.1 }, { type: 'pauses.set', broll: 3 },
    { type: 'music.set', volumeDb: 5 }, { type: 'music.set', volumeDb: -61 },
    { type: 'point.move', sceneId: 'p2', toIndex: 10 }, { type: 'point.move', sceneId: 'p2', toIndex: -1 }, { type: 'point.move', sceneId: 'p2', toIndex: 1.5 },
    { type: 'take.exclude', takeId: 't1', firstWord: -1, lastWord: 2 }, { type: 'take.exclude', takeId: 't1', firstWord: 1, lastWord: 12001 },
    { type: 'trim.atWord', sceneIndex: 1, wordIndex: 4, side: 'middle' },
    { type: 'caption.override', cueIndex: 2000, text: 'x' }, { type: 'caption.override', cueIndex: 1, text: '' }, { type: 'caption.override', cueIndex: 1, text: 'a\nb' }, { type: 'caption.override', cueIndex: 1, text: 'x'.repeat(401) },
    { type: 'scene.layout', sceneId: 'p2', layout: 'full' }, { type: 'line.decision', lineId: 'l1', decision: 'maybe' },
  ];
  for (const cmd of bad) assert.equal(ok(aiCommandSchema, cmd), false, JSON.stringify(cmd));
});

test('the field schemas are the editor\'s own objects, not copies', () => {
  const real = (kind) => editorCommandSchema.options.find((o) => o.shape.type.value === kind).shape;
  const mine = (kind) => aiCommandSchema.options.find((o) => o.shape.type.value === kind).shape;
  assert.equal(mine('point.move').toIndex, real('point.move').toIndex);
  assert.equal(mine('pace.set').speed, real('pace.set').speed);
  assert.equal(mine('caption.override').text, real('caption.override').text);
  assert.equal(mine('scene.layout').layout, real('scene.layout').layout);
  assert.equal(mine('trim.atWord').side, real('trim.atWord').side);
});

test('a valid form that is given real ids and times is a command the editor itself accepts', () => {
  const toReal = (cmd) => ({ 'caption.override': { ...cmd, startMs: 1000, endMs: 2200 } })[cmd.type] ?? cmd;
  for (const cmd of VALID) assert.doesNotThrow(() => parseEditorCommand(toReal(cmd)), JSON.stringify(cmd));
});

test('a reason is 1 to 160 letters of plain text', () => {
  const cmd = { type: 'pace.set', speed: 1.02 };
  const words160 = `${'ab '.repeat(53)}a`;
  assert.equal(words160.length, 160);
  assert.ok(ok(proposalItemSchema, item(cmd, words160)));
  assert.ok(ok(proposalItemSchema, item(cmd, '  padded  ')));
  const bad = ['', '   ', `${words160}b`,'<script>alert(1)</script>', 'cut <b>this</b>', 'see https://evil.example/x', 'open C:\\Users\\me\\a.txt', 'mail a@b.org', 'go to evil.com', '&lt;b&gt;', 7, null, undefined];
  for (const why of bad) assert.equal(ok(proposalItemSchema, { cmd, why }), false, String(why));
  assert.equal(ok(proposalItemSchema, { cmd }), false, 'a change without a reason');
  assert.equal(ok(proposalItemSchema, { cmd, why: 'ok', extra: 1 }), false);
});

test('a proposal is at most 12 items and a 300-letter reply, nothing else', () => {
  const one = item({ type: 'pace.set', speed: 1.02 });
  assert.ok(ok(proposalSchema, { items: [], reply: 'Nothing to change.' }));
  assert.ok(ok(proposalSchema, { items: Array(12).fill(one), reply: 'ok' }));
  assert.equal(ok(proposalSchema, { items: Array(13).fill(one), reply: 'ok' }), false);
  assert.equal(ok(proposalSchema, { items: [one], reply: 'x'.repeat(301) }), false);
  assert.equal(ok(proposalSchema, { items: [one] }), false);
  assert.equal(ok(proposalSchema, { items: [one], reply: 'ok', apply: true }), false);
  assert.equal(ok(proposalSchema, [one]), false);
});
