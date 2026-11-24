import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, only, withPackage } from './edit-diff-helpers.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.001, `${actual} is not ${expected}`);

test('a layout change names the point, both layouts, the command and the point start', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'scene.layout', sceneId: 's4', layout: 'split' });
  const items = diffProjects(before, after, baseContext());
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.kind, 'layout');
  assert.equal(item.labelKey, 'diff.layout.scene');
  assert.equal(item.command, 'scene.layout');
  assert.equal(item.sceneId, 's4');
  assert.deepEqual([item.before, item.after], [{ layout: 'face' }, { layout: 'split' }]);
  assert.deepEqual(item.oldRange, { from: 24, to: 32 });
});

test('cutaway counts as its own layout', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'scene.layout', sceneId: 's4', layout: 'cutaway' });
  const [item] = diffProjects(before, after, baseContext());
  assert.deepEqual(item.after, { layout: 'cutaway' });
});

test('card style, a card move and a clip trim are layout items with their own commands', () => {
  const before = withPackage(baseProject(), (p) => { p.scenes[3].broll = { kind: 'motion', motion: { type: 'big', value: '18 July' } }; });
  const after = withPackage(before, (p) => {
    p.cardStyle = 'neo';
    p.editSettings.transforms = [{ sceneId: 's4', x: 0.4, y: 0.6, scale: 1, opacity: 1, keyframes: [] }];
    p.scenes[1].visual = { type: 'media', assetId: 'ast_clip', label: 'Illustration', clipStart: 1, clipEnd: 3 };
  });
  const items = only(diffProjects(before, after, baseContext()), 'layout');
  assert.deepEqual(items.map((i) => [i.labelKey, i.command]), [
    ['diff.layout.clip', 'scene.clip'], ['diff.layout.motion', 'motion.control'], ['diff.layout.card_style', 'style.set'],
  ]);
  assert.deepEqual(items.map((i) => i.sceneId), ['s2', 's4', null]);
  assert.deepEqual([items[2].before, items[2].after], [{ cardStyle: 'auto' }, { cardStyle: 'neo' }]);
  assert.equal(items[1].before, null);
});

test('a music level change shows only the changed fields, in dB and in percent, over the whole video', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'music.set', volumeDb: -26 });
  const [item, ...rest] = diffProjects(before, after, baseContext());
  assert.equal(rest.length, 0);
  assert.equal(item.kind, 'audio');
  assert.equal(item.labelKey, 'diff.audio.music');
  assert.equal(item.command, 'music.set');
  assert.equal(item.channel, 'music');
  assert.deepEqual(item.before, { volumeDb: -20, volumePercent: 10 });
  assert.deepEqual(item.after, { volumeDb: -26, volumePercent: 5 });
  assert.deepEqual(item.oldRange, { from: 0, to: 48 });
  assert.equal(item.sceneId, null);
});

test('a sound-effects change and a muted music track are separate items; a missing value reads as null', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'sfx.set', mute: true }, { type: 'music.set', mute: true });
  const items = only(diffProjects(before, after, baseContext()), 'audio');
  assert.deepEqual(items.map((i) => i.channel), ['music', 'sfx']);
  assert.deepEqual(items[1].before, { mute: null });
  assert.deepEqual(items[1].after, { mute: true });
});

test('pace shows the speeds and the estimated video length before and after', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'pace.set', speed: 1.04 });
  const [item] = diffProjects(before, after, baseContext());
  assert.equal(item.kind, 'timing');
  assert.equal(item.labelKey, 'diff.timing.speed');
  assert.equal(item.command, 'pace.set');
  assert.equal(item.before.speed, 1);
  assert.equal(item.after.speed, 1.04);
  near(item.before.durationSeconds, 48);
  near(item.after.durationSeconds, 48 / 1.04);
  near(item.newRange.to, 48 / 1.04);
});

test('pace is read against the context default when the video has no pace of its own', () => {
  const before = withPackage(baseProject(), (p) => { delete p.takePlan.speed; });
  const after = afterCommands(before, { type: 'pace.set', speed: 1.04 });
  const [item] = diffProjects(before, after, { ...baseContext(), defaultSpeed: 1.02 });
  assert.equal(item.before.speed, 1.02);
  near(item.after.durationSeconds, 48 * 1.02 / 1.04);
});

test('pauses show the changed side only; the old single pause scale has no command', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'pauses.set', face: 0.8 });
  const [item] = diffProjects(before, after, baseContext());
  assert.equal(item.labelKey, 'diff.timing.pauses');
  assert.equal(item.command, 'pauses.set');
  assert.deepEqual([item.before, item.after], [{ face: null }, { face: 0.8 }]);
  const legacy = withPackage(before, (p) => { p.takePlan.pauseScale = 1.2; });
  const [old] = diffProjects(before, legacy, baseContext());
  assert.equal(old.labelKey, 'diff.timing.pause_scale');
  assert.equal(old.command, null);
});

test('timing and audio items are still produced without a render, with null ranges and durations', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'pace.set', speed: 1.04 });
  const [item] = diffProjects(before, after);
  assert.equal(item.oldRange, null);
  assert.equal(item.before.durationSeconds, null);
});
