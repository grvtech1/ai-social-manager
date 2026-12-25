// Slice 2: captions.set writes an anchor for each hand-made cue; the commands that refused because of custom cues now ask
// only whether a cue has NO anchor. A project without custom cues is not touched (same JSON, same messages).
import './helpers.js';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { validatePackage } from '../src/content/package-schema.js';
import { canonicalJson } from '../src/core/util.js';
import { TAKE, WORDS, openDb, made, makePackage, context } from './caption-anchors-helpers.js';

before(() => openDb('caption-anchors-write'));

const project = (pkg = makePackage()) => ({ package: structuredClone(pkg) });
const set = (proj, cues, ctx = {}) => applyEditorCommand(proj, { type: 'captions.set', cues }, ctx).project;

test('captions.set writes an anchor for each cue it can tie to its words, with his spelling and his lead and lag apart', async () => {
  const { cues, anchoring } = await made();
  const next = set(project(), cues, { captionAnchoring: anchoring });
  const saved = next.package.editSettings.captions.cues;
  assert.deepEqual(saved.map((c) => c.text), cues.map((c) => c.text));
  assert.deepEqual(saved.map((c) => c.anchor.sceneId), ['s2', 's3', 's4']);
  assert.equal(new Set(saved.map((c) => c.id)).size, 3, 'every anchored cue has its own id');
  assert.ok(saved[1].anchor.lead < -0.14 && saved[1].anchor.lead > -0.16);
  assert.ok(saved[1].anchor.lag > 0.24 && saved[1].anchor.lag < 0.26);
  assert.equal(validatePackage(next.package).ok, true);
});

test('without anchoring data the cues are saved exactly as sent (no id, no anchor): old behaviour', async () => {
  const { cues } = await made();
  const next = set(project(), cues);
  assert.deepEqual(next.package.editSettings.captions.cues, cues);
});

test('a cue he left alone keeps its anchor when only its text changes; a retimed cue gets a fresh one', async () => {
  const { cues, anchoring } = await made();
  const once = set(project(), cues, { captionAnchoring: anchoring });
  const saved = once.package.editSettings.captions.cues;
  const retext = saved.map((c, i) => ({ id: c.id, start: c.start, end: c.end, text: i === 0 ? 'Water reaches every root' : c.text }));
  const second = set(once, retext, { captionAnchoring: anchoring });
  const twice = second.package.editSettings.captions.cues;
  assert.deepEqual(twice[1], saved[1]);
  assert.equal(twice[0].text, 'Water reaches every root');
  assert.deepEqual(twice[0].anchor, saved[0].anchor);
  const retimed = retext.map((c, i) => (i === 2 ? { ...c, start: c.start + 0.1 } : c));
  const third = set(second, retimed, { captionAnchoring: anchoring }).package.editSettings.captions.cues;
  assert.ok(Math.abs(third[2].anchor.lead - (saved[2].anchor.lead + 0.1)) < 0.002);
});

test('a client cannot send an anchor of its own', async () => {
  const { cues } = await made();
  assert.throws(() => set(project(), [{ ...cues[0], anchor: { sceneId: 's2', takeId: TAKE, firstWord: 0, lastWord: 1, from: 0, to: 1, heard: 'x', lead: 0, lag: 0 } }]), /invalid/i);
});

test('the commands that refused because of custom cues work when every cue is anchored', async () => {
  const { cues, anchoring } = await made();
  const anchored = set(project(), cues, { captionAnchoring: anchoring });
  const ctx = context();
  for (const command of [
    { type: 'point.move', sceneId: 's3', toIndex: 4 },
    { type: 'point.remove', sceneId: 's5' },
    { type: 'point.split', sceneId: 's3', wordIndex: 3 },
    { type: 'point.duplicate', sceneId: 's3' },
    { type: 'speed.range', takeId: TAKE, firstWord: 0, lastWord: 3, speed: 1.2 },
  ]) assert.doesNotThrow(() => applyEditorCommand(anchored, command, ctx), command.type);
});

test('one cue without an anchor keeps today\'s refusal and message', async () => {
  const { cues, anchoring } = await made();
  const mixed = set(project(), cues, { captionAnchoring: anchoring });
  mixed.package.editSettings.captions.cues.push({ start: 40, end: 41, text: 'old cue' });
  const ctx = context();
  const refusals = new Map([
    ['point.move', /Reset custom caption timings before changing the point order/],
    ['point.remove', /Reset custom caption timings before removing a point/],
    ['point.split', /Reset custom caption timings before changing the scene structure/],
    ['point.duplicate', /Reset custom caption timings before changing the scene structure/],
    ['speed.range', /Reset custom caption timings before changing the speed of a part/],
  ]);
  const commands = { 'point.move': { type: 'point.move', sceneId: 's3', toIndex: 4 }, 'point.remove': { type: 'point.remove', sceneId: 's5' }, 'point.split': { type: 'point.split', sceneId: 's3', wordIndex: 3 }, 'point.duplicate': { type: 'point.duplicate', sceneId: 's3' }, 'speed.range': { type: 'speed.range', takeId: TAKE, firstWord: 0, lastWord: 3, speed: 1.2 } };
  for (const [type, message] of refusals) assert.throws(() => applyEditorCommand(mixed, commands[type], ctx), message, type);
});

test('a project without custom cues gives the same package JSON as before for each of these commands', () => {
  const ctx = context();
  const base = project();
  for (const command of [{ type: 'point.move', sceneId: 's3', toIndex: 4 }, { type: 'point.remove', sceneId: 's5' }, { type: 'point.duplicate', sceneId: 's3' }, { type: 'speed.range', takeId: TAKE, firstWord: 0, lastWord: 3, speed: 1.2 }]) {
    const out = applyEditorCommand(base, command, ctx).project;
    assert.equal(Object.hasOwn(out.package.editSettings ?? {}, 'captions'), false, command.type);
    assert.equal(canonicalJson(out).includes('caption_review'), false);
  }
});

test('the stored cache of anchored cues is not a timeline: copies may share times, plain cues still must be ordered', async () => {
  const { cues, anchoring } = await made();
  const anchored = set(project(), cues, { captionAnchoring: anchoring });
  const copy = structuredClone(anchored.package);
  copy.editSettings.captions.cues.push({ ...copy.editSettings.captions.cues[0], id: 'cq9' });
  assert.equal(validatePackage(copy).ok, true);
  const plain = structuredClone(anchored.package);
  plain.editSettings.captions.cues = [{ start: 3, end: 4, text: 'a' }, { start: 2, end: 2.5, text: 'b' }];
  assert.equal(validatePackage(plain).ok, false);
});
