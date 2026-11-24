import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, only, SCENE_CLOCK } from './edit-diff-helpers.js';

const drop = { type: 'line.decision', lineId: 's2:1', decision: 'drop' };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.001, `${actual} is not ${expected}`);

test('every item says whether its new-clock numbers are an estimate; the old clock is exact', () => {
  const before = baseProject();
  const after = afterCommands(before, drop, { type: 'scene.layout', sceneId: 's4', layout: 'split' }, { type: 'music.set', volumeDb: -25 }, { type: 'pace.set', speed: 1.02 });
  const items = diffProjects(before, after, baseContext());
  assert.ok(items.length >= 4);
  for (const item of items) {
    assert.equal(typeof item.estimated, 'boolean', item.id);
    assert.equal(item.estimated, item.newRange !== null || (typeof item.deltaSeconds === 'number' && item.deltaSeconds !== 0), item.id);
    assert.ok(!('estimated' in (item.oldRange ?? {})), 'the old range is a plain exact range');
  }
  assert.equal(items.find((i) => i.kind === 'layout').estimated, true);
});

test('without a render nothing on the new clock is claimed; a cut still says its seconds are modelled', () => {
  const before = baseProject();
  const [layout] = diffProjects(before, afterCommands(before, { type: 'scene.layout', sceneId: 's4', layout: 'split' }));
  assert.equal(layout.estimated, false);
  const cut = diffProjects(before, afterCommands(before, drop))[0];
  assert.equal(cut.estimated, true);
  assert.equal(cut.newRange, null);
});

test('the pace item keeps the render length exact and flags the new length as an estimate of the pace alone', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'pace.set', speed: 1.04 });
  const item = only(diffProjects(before, after, baseContext()), 'timing')[0];
  assert.equal(item.before.durationSeconds, 48);
  near(item.after.durationSeconds, 48 / 1.04);
  assert.equal(item.after.durationEstimated, true);
  assert.equal(item.estimated, true);
});

test('the pace item does not silently include the effect of cuts made in the same change', () => {
  const before = baseProject();
  const after = afterCommands(before, drop, { type: 'pace.set', speed: 1.04 });
  const speed = only(diffProjects(before, after, baseContext()), 'timing')[0];
  near(speed.after.durationSeconds, 48 / 1.04);
});

test('a cuts-only change has a length summary with the video total before and after', () => {
  const before = baseProject();
  const after = afterCommands(before, drop);
  const items = diffProjects(before, after, baseContext());
  const [total] = only(items, 'length');
  assert.equal(total.labelKey, 'diff.length.total');
  assert.equal(total.id, 'length:total');
  assert.equal(total.command, null);
  assert.equal(total.lengthBefore, 48);
  assert.equal(total.lengthAfter, 44);
  assert.equal(total.estimated, true);
  assert.deepEqual(total.oldRange, { from: 0, to: 48 });
  assert.deepEqual(total.newRange, { from: 0, to: 44 });
  assert.equal(items.at(-1), total, 'the summary comes last');
});

test('the length summary adds the pace and the cuts together, and is absent when nothing changes the length', () => {
  const before = baseProject();
  const both = afterCommands(before, drop, { type: 'pace.set', speed: 1.04 });
  near(only(diffProjects(before, both, baseContext()), 'length')[0].lengthAfter, 44 / 1.04);
  const quiet = afterCommands(before, { type: 'scene.layout', sceneId: 's4', layout: 'split' }, { type: 'music.set', volumeDb: -25 });
  assert.deepEqual(only(diffProjects(before, quiet, baseContext()), 'length'), []);
  assert.deepEqual(only(diffProjects(before, afterCommands(before, drop)), 'length'), [], 'no render, no length');
});

test('putting a line back lengthens the new clock: the numbers, not only the delta', () => {
  const dropped = afterCommands(baseProject(), drop);
  const back = afterCommands(dropped, { type: 'line.decision', lineId: 's2:1', decision: null });
  const clock = [{ sceneId: 'hook', start: 0, end: 8 }, { sceneId: 's2', start: 8, end: 12 }, ...SCENE_CLOCK.slice(2).map((s) => ({ ...s, start: s.start - 4, end: s.end - 4 }))];
  const items = diffProjects(dropped, afterCommands(back, { type: 'scene.layout', sceneId: 's4', layout: 'split' }), { scenes: clock, duration: 44, takeWords: baseContext().takeWords });
  const restore = only(items, 'cut')[0];
  assert.equal(restore.deltaSeconds, 4);
  const layout = only(items, 'layout')[0];
  assert.deepEqual(layout.oldRange, { from: 20, to: 28 });
  assert.deepEqual(layout.newRange, { from: 24, to: 32 });
  const total = only(items, 'length')[0];
  assert.deepEqual([total.lengthBefore, total.lengthAfter], [44, 48]);
});

test('a project without a take plan diffs cleanly (most real packages have none)', () => {
  const bare = (project) => { const { takePlan: _gone, ...rest } = project.package; return { package: rest }; };
  const before = bare(baseProject());
  const after = afterCommands(before, { type: 'scene.layout', sceneId: 's4', layout: 'split' }, { type: 'music.set', volumeDb: -25 }, { type: 'point.move', sceneId: 's4', toIndex: 2 });
  const items = diffProjects(before, after, { scenes: SCENE_CLOCK, duration: 48 });
  assert.deepEqual(items.map((i) => i.kind), ['order', 'layout', 'audio']);
  assert.deepEqual(diffProjects(before, before, baseContext()), []);
});
