import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { baseProject, baseContext, afterCommands, deepFreeze, withPackage } from './edit-diff-helpers.js';

const style = { type: 'style.set', cardStyle: 'neo' };

test('identical projects give an empty diff, with or without context', () => {
  assert.deepEqual(diffProjects(baseProject(), baseProject(), baseContext()), []);
  assert.deepEqual(diffProjects(baseProject(), baseProject()), []);
});

test('the same input twice gives deep-equal output', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'line.decision', lineId: 's2:1', decision: 'drop' }, { type: 'pace.set', speed: 1.03 }, style);
  assert.deepEqual(diffProjects(before, after, baseContext()), diffProjects(before, after, baseContext()));
});

test('inputs are never mutated: deep-frozen projects and context are accepted and stay equal to their clones', () => {
  const before = baseProject();
  const after = afterCommands(before, { type: 'line.decision', lineId: 's2:1', decision: 'drop' }, { type: 'music.set', volumeDb: -30 });
  const ctx = baseContext();
  const snapshot = structuredClone({ before, after, ctx });
  const items = diffProjects(deepFreeze(before), deepFreeze(after), deepFreeze(ctx));
  assert.deepEqual({ before, after, ctx }, snapshot);
  assert.ok(items.length >= 2);
  deepFreeze(items);
  assert.deepEqual(diffProjects(before, after, ctx), items);
});

test('items come in the plan order (cut, order, captions, layout, audio, timing, length) and carry the fields the UI needs', () => {
  const before = baseProject();
  const after = afterCommands(before,
    { type: 'pace.set', speed: 1.02 }, { type: 'music.set', volumeDb: -26 }, style,
    { type: 'point.move', sceneId: 's4', toIndex: 2 }, { type: 'line.decision', lineId: 's2:1', decision: 'drop' });
  const items = diffProjects(before, after, baseContext());
  const kinds = items.map((i) => i.kind);
  assert.deepEqual([...new Set(kinds)], ['cut', 'order', 'layout', 'audio', 'timing', 'length']);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length, 'ids are unique');
  for (const item of items) {
    for (const key of ['id', 'kind', 'labelKey', 'sceneId', 'before', 'after', 'oldRange', 'newRange', 'command']) assert.ok(key in item, `${item.kind} item has ${key}`);
    assert.match(item.labelKey, /^diff\.[a-z_]+\.[a-z_]+$/);
  }
});

test('a project that is not a valid package throws a typed error, never a silent skip', () => {
  const good = baseProject();
  const bad = withPackage(good, (p) => { p.scenes = []; });
  for (const [a, b] of [[bad, good], [good, bad], [null, good], [good, { package: 5 }], [{}, good]]) {
    assert.throws(() => diffProjects(a, b, baseContext()), (e) => e.name === 'AppError' && e.code === 'validation_failed' && /project/i.test(e.message));
  }
});

test('a malformed context throws a typed error', () => {
  const p = baseProject();
  const bads = [
    { scenes: [{ sceneId: 'hook', start: 5, end: 5 }] },
    { scenes: [{ sceneId: 'hook', start: -1, end: 2 }] },
    { duration: -3 },
    { takeWords: { tk_a: [{ text: 'x', start: 0 }] } },
    { cues: [{ start: 2, end: 1, text: 'x' }] },
    { surprise: true },
  ];
  for (const ctx of bads) assert.throws(() => diffProjects(p, p, ctx), (e) => e.name === 'AppError' && e.code === 'validation_failed' && /context/i.test(e.message), JSON.stringify(ctx));
});

test('a package-shaped fixture has the key set of a real package (checked read-only against a live copy, 24 Nov 2026)', () => {
  const { package: pkg } = baseProject();
  const topLevel = ['claims', 'experiment', 'hookRationale', 'hooks', 'language', 'recommendedHook', 'scenes', 'schemaVersion', 'sources', 'timeSensitive', 'topic', 'demo', 'cta', 'cover', 'disclosures', 'platforms', 'generation', 'takePlan'];
  for (const key of topLevel) assert.ok(key in pkg, `top-level ${key}`);
  assert.deepEqual(Object.keys(pkg.takePlan).sort(), ['by', 'engine', 'leftOut', 'lineChoices', 'lines', 'madeAt', 'pieces', 'points']);
  assert.deepEqual(Object.keys(pkg.takePlan.lines[0]).sort(), ['coverage', 'end', 'id', 'sceneId', 'start', 'status', 'takeId', 'text', 'why']);
  assert.deepEqual(Object.keys(pkg.takePlan.points[0]).sort(), ['added', 'alternatives', 'drop', 'end', 'sceneId', 'score', 'start', 'takeId', 'why']);
  for (const key of ['id', 'role', 'narration', 'visual', 'claimIds']) assert.ok(key in pkg.scenes[0], `scene ${key}`);
});

test('the module is pure by construction: no clock, randomness, I/O or logging, and only these imports', async () => {
  const fs = await import('node:fs');
  const dir = new URL('../src/content/edit-diff/', import.meta.url);
  const allowed = new Set(['zod', '../package-schema.js', '../../core/errors.js', '../../core/util.js', '../../media/transcript.js', '../../edit/speed-ranges.js', '../edit-words.js', '../caption-follow.js']);
  for (const name of fs.readdirSync(dir)) {
    const source = fs.readFileSync(new URL(name, dir), 'utf8');
    assert.doesNotMatch(source, /Date\.now|new Date|Math\.random|node:|process\.|console\.|fetch\(|\.sort\(\)/, name);
    for (const [, from] of source.matchAll(/from '([^']+)'/g)) assert.ok(allowed.has(from) || /^\.\/[a-z]+\.js$/.test(from), `${name} imports ${from}`);
  }
});

test('a bad project names which of the two it was', () => {
  const good = baseProject();
  const bad = withPackage(good, (p) => { p.scenes = []; });
  assert.throws(() => diffProjects(bad, good), /first project/);
  assert.throws(() => diffProjects(good, bad), /second project/);
});
