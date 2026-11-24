import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, withPackage, SCENE_CLOCK } from './edit-diff-helpers.js';

const drop = { type: 'line.decision', lineId: 's2:1', decision: 'drop' };
const rejects = (ctx, pattern = /does not belong to the 'before' project/) => {
  const before = baseProject();
  const after = afterCommands(before, drop);
  assert.throws(() => diffProjects(before, after, ctx), (e) => e.name === 'AppError' && e.code === 'validation_failed' && pattern.test(e.message), JSON.stringify(ctx));
};

test('a render context of another version (scene ids the before project does not have) is refused, not read as empty', () => {
  rejects({ scenes: [{ sceneId: 'other_a', start: 0, end: 8 }, { sceneId: 'other_b', start: 8, end: 16 }], duration: 16 });
  rejects({ scenes: [...SCENE_CLOCK.slice(0, 3), { sceneId: 'ghost', start: 24, end: 32 }], duration: 48 });
});

test('a context whose points are not in video order, overlap, repeat or run past the duration is refused', () => {
  rejects({ scenes: [SCENE_CLOCK[1], SCENE_CLOCK[0], ...SCENE_CLOCK.slice(2)], duration: 48 });
  rejects({ scenes: [{ sceneId: 'hook', start: 0, end: 9 }, { sceneId: 's2', start: 8, end: 16 }], duration: 48 });
  rejects({ scenes: [SCENE_CLOCK[0], SCENE_CLOCK[0]], duration: 48 });
  rejects({ scenes: SCENE_CLOCK, duration: 30 });
});

test('a context taken from a longer version of the project (more points than the before project) is refused', () => {
  const before = withPackage(baseProject(), (p) => { p.scenes = p.scenes.filter((s) => s.id !== 's3'); p.takePlan.points = p.takePlan.points.filter((x) => x.sceneId !== 's3'); p.takePlan.lines = p.takePlan.lines.filter((x) => x.sceneId !== 's3'); });
  assert.throws(() => diffProjects(before, before, baseContext()), /does not belong to the 'before' project/);
});

test('a context that fits the before project still works, with gaps between points and an exact duration', () => {
  const before = baseProject();
  const after = afterCommands(before, drop);
  const ctx = { scenes: [{ sceneId: 'hook', start: 0, end: 7 }, { sceneId: 's2', start: 8, end: 16 }], duration: 16 };
  assert.equal(diffProjects(before, after, ctx).length, 1);
  assert.equal(diffProjects(before, after, { scenes: SCENE_CLOCK, duration: 48 }).length, 1);
  assert.equal(diffProjects(before, after, { scenes: SCENE_CLOCK }).length, 1);
});
