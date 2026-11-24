import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, only, withPackage, takeWords, SCENE_CLOCK } from './edit-diff-helpers.js';

const drop = { type: 'line.decision', lineId: 's2:1', decision: 'drop' };
const KEY = { at: 0.5, x: 0.5, y: 0.5, scale: 1, opacity: 1, easing: 'linear' };

/** Every object and array inside `value` (the value itself too). */
function objectsIn(value, found = new Set()) {
  if (value && typeof value === 'object' && !found.has(value)) {
    found.add(value);
    for (const child of Object.values(value)) objectsIn(child, found);
  }
  return found;
}

/** A pair of projects and a context whose changes put real input objects (positions, keyframes, words, cues) into items. */
function richPair() {
  const before = withPackage(baseProject(), (p) => {
    p.scenes[3].broll = { kind: 'motion', motion: { type: 'big', value: '18 July' } };
    p.editSettings.transforms = [{ sceneId: 's4', x: 0.4, y: 0.6, scale: 1, opacity: 1, keyframes: [KEY] }];
    p.editSettings.captions.position = { x: 0.5, y: 0.7, scale: 1 };
  });
  const after = withPackage(afterCommands(before, drop), (p) => {
    p.editSettings.transforms[0].keyframes.push({ ...KEY, at: 1, x: 0.6 });
    p.editSettings.captions.position = { x: 0.5, y: 0.9, scale: 1 };
    p.editSettings.captions.style = 'kinetic';
    p.editSettings.music.volumeDb = -30;
  });
  const ctx = { ...baseContext(), cues: [{ start: 0.2, end: 1, text: 'Seeds need water' }] };
  return { before, after, ctx };
}

test('the items share no object with the inputs, and changing them deeply leaves the inputs untouched', () => {
  const { before, after, ctx } = richPair();
  const snapshot = structuredClone({ before, after, ctx });
  const items = diffProjects(before, after, ctx);
  assert.ok(items.some((i) => i.field === 'position') && items.some((i) => i.field === 'motion') && items.some((i) => i.kind === 'cut'));
  const inputs = objectsIn({ before, after, ctx });
  for (const object of objectsIn(items)) assert.ok(!inputs.has(object), 'an item holds an object of the input');
  for (const object of objectsIn(items)) { for (const key of Object.keys(object)) { try { object[key] = 'changed'; } catch { /* frozen */ } } }
  assert.deepEqual({ before, after, ctx }, snapshot);
});

test('no item holds NaN, Infinity or undefined, over many kinds of change', () => {
  const base = baseProject();
  const scenarios = [
    [base, afterCommands(base, drop, { type: 'pace.set', speed: 1.04 }, { type: 'music.set', volumeDb: -30 })],
    [base, afterCommands(base, { type: 'point.move', sceneId: 's2', toIndex: 3 }, { type: 'point.remove', sceneId: 's5' })],
    [base, afterCommands(base, { type: 'point.split', sceneId: 's3', wordIndex: 4 })],
    [base, afterCommands(base, { type: 'point.duplicate', sceneId: 's2' }, { type: 'pauses.set', face: 0.8 })],
    [afterCommands(base, drop), base],
    [base, withPackage(base, (p) => { p.scenes.splice(2, 0, { ...structuredClone(p.scenes[2]), id: 'extra', narration: 'A brand new idea.' }); p.voice = { engine: 'sapi' }; })],
  ];
  for (const [a, b] of scenarios) {
    for (const ctx of [baseContext(), undefined, { duration: 48 }]) {
      const items = diffProjects(a, b, ctx);
      for (const object of objectsIn(items)) {
        for (const [key, value] of Object.entries(object)) {
          assert.notEqual(value, undefined, `${key} is undefined`);
          if (typeof value === 'number') assert.ok(Number.isFinite(value), `${key} is ${value}`);
        }
      }
    }
  }
});

test('a point or take whose id is an object property name does not break the new clock or the words', () => {
  const rename = (project) => withPackage(project, (p) => {
    p.scenes[1].id = 'constructor';
    for (const x of [...p.takePlan.points, ...p.takePlan.lines]) if (x.sceneId === 's2') x.sceneId = 'constructor';
    for (const x of [...p.takePlan.points, ...p.takePlan.lines]) if (x.takeId === 'tk_b') x.takeId = 'toString';
  });
  const before = rename(baseProject());
  const clock = SCENE_CLOCK.map((s) => (s.sceneId === 's2' ? { ...s, sceneId: 'constructor' } : s));
  const ctx = { scenes: clock, duration: 48, takeWords: { tk_a: takeWords(48) } };
  const dropped = afterCommands(before, { type: 'line.decision', lineId: 's2:1', decision: 'drop' });
  const back = diffProjects(dropped, afterCommands(dropped, { type: 'line.decision', lineId: 's2:1', decision: null }), { ...ctx, scenes: clock });
  assert.ok(Number.isFinite(only(back, 'length')[0].lengthAfter));
  const exclude = withPackage(before, (p) => { p.takePlan.takeExcludes = [{ takeId: 'toString', ranges: [{ from: 1, to: 2 }] }]; });
  const [cut] = diffProjects(before, exclude, ctx);
  assert.deepEqual(cut.words, []);
});

test('two points on the same take diff separately; two exclusion entries for one take are refused as an invalid project', () => {
  const twice = withPackage(baseProject(), (p) => { p.takePlan.takeExcludes = [{ takeId: 'tk_a', ranges: [{ from: 1, to: 2 }] }, { takeId: 'tk_a', ranges: [{ from: 5, to: 6 }] }]; });
  assert.throws(() => diffProjects(baseProject(), twice, baseContext()), (e) => e.code === 'validation_failed' && /second project/.test(e.message));
  const one = withPackage(baseProject(), (p) => { p.takePlan.takeExcludes = [{ takeId: 'tk_a', ranges: [{ from: 9, to: 10 }, { from: 21, to: 22 }] }]; });
  const cuts = only(diffProjects(baseProject(), one, baseContext()), 'cut');
  assert.deepEqual(cuts.map((c) => c.sceneId), ['s2', 's3']);
});

test('a dropped line and a range cut inside it count once on the new clock', () => {
  const before = baseProject();
  const after = withPackage(afterCommands(before, drop), (p) => { p.takePlan.takeExcludes = [{ takeId: 'tk_a', ranges: [{ from: 9, to: 10 }] }]; });
  const [total] = only(diffProjects(before, after, baseContext()), 'length');
  assert.equal(total.lengthAfter, 44);
});

const cueList = (texts, step = 1, size = 0.9) => texts.map((text, i) => ({ start: 1 + i * step, end: 1 + i * step + size, text }));

test('one cue inserted at the start of a long list is one item, with or without cue ids', () => {
  const texts = Array.from({ length: 400 }, (_, i) => `cue number ${i} says words`);
  for (const withIds of [false, true]) {
    const mark = (cues) => (withIds ? cues.map((c, i) => ({ ...c, id: `c${i}` })) : cues);
    const old = cueList(texts, 0.1, 0.09);
    const next = [{ start: 0.1, end: 0.6, text: 'new first cue' }, ...old];
    const before = withPackage(baseProject(), (p) => { p.editSettings.captions.cues = mark(old); });
    const after = withPackage(baseProject(), (p) => { p.editSettings.captions.cues = withIds ? [{ ...next[0], id: 'new' }, ...mark(old)] : next; });
    const items = only(diffProjects(before, after, baseContext()), 'captions_text');
    assert.equal(items.length, 1, `ids: ${withIds}`);
    assert.equal(items[0].before, null);
    assert.equal(items[0].after.text, 'new first cue');
  }
});

test('cue lists: one removed cue is one item, an edit is one item, a time move is a time item; ids stay unique', () => {
  const list = (texts) => withPackage(baseProject(), (p) => { p.editSettings.captions.cues = cueList(texts); });
  const three = list(['one', 'two', 'three']);
  const [gone, ...more] = only(diffProjects(three, list(['one', 'two']), baseContext()), 'captions_text');
  assert.equal(more.length, 0);
  assert.equal(gone.after, null);
  assert.equal(gone.before.text, 'three');
  const edited = only(diffProjects(three, list(['one', 'too', 'three']), baseContext()), 'captions_text');
  assert.equal(edited.length, 1);
  assert.equal(edited[0].labelKey, 'diff.captions.text');
  const moved = withPackage(three, (p) => { p.editSettings.captions.cues[1] = { ...p.editSettings.captions.cues[1], start: 2.2, end: 2.8 }; });
  const [time] = only(diffProjects(three, moved, baseContext()), 'captions_text');
  assert.equal(time.labelKey, 'diff.captions.time');
  const all = only(diffProjects(three, list(['x', 'y']), baseContext()), 'captions_text');
  assert.equal(new Set(all.map((i) => i.id)).size, all.length);
});

test('a caption that only moves in time reports its old place on the old clock and its new place on the new clock', () => {
  const cues = [{ start: 0.2, end: 1.0, text: 'Seeds need water' }];
  const before = baseProject();
  const after = afterCommands(before, [{ type: 'caption.override', cueIndex: 0, startMs: 100, endMs: 900, text: 'Seeds need water' }, { cues, duration: 48, captionSource: 'srt' }]);
  const [item] = diffProjects(before, after, { ...baseContext(), cues });
  assert.deepEqual(item.oldRange, { from: 0.2, to: 1 });
  assert.deepEqual(item.newRange, { from: 0.1, to: 0.9 });
});
