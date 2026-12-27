// object-shot.test.mjs - E1 step R2: from one spoken line to a model3d shot spec (the object chosen by meaning) and the insert record a desk engine reads. No browser, no render.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { objectShotSpec, writeObjectShot, insertRecord } from '../../src/reels/engine/lib/object-shot.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const LINE = 'Google ne Chrome update kiya';

test('a line gives a one-beat shot spec on the chosen object, with the reason; no meaning gives null, not a guess', () => {
  const r = objectShotSpec({ line: LINE, duration: 4 });
  assert.equal(r.pick.id, 'classic_laptop');
  assert.deepEqual(r.spec.beats.map((b) => [b.id, b.a, b.b, b.scene, b.theme, b.params]), [['b1', 0, 4, 'shot', 'paper', { object: 'classic_laptop', bg: 'white' }]]);
  assert.deepEqual([r.spec.fps, r.spec.duration, r.spec.size], [30, 4, [1080, 1920]]);
  assert.equal(objectShotSpec({ line: 'Aaj ka din bahut accha hai' }), null);
  assert.equal(objectShotSpec({ line: LINE, exclude: ['classic_laptop'] }), null);
});

test('input is checked: duration 1-15 s, bg paper or white, a line is required', () => {
  for (const bad of [{ line: LINE, duration: 0.5 }, { line: LINE, duration: 16 }, { line: LINE, duration: NaN }, { line: LINE, bg: 'black' }, { line: '' }, {}]) {
    assert.throws(() => objectShotSpec(bad), /duration|bg|line/, JSON.stringify(bad));
  }
});

test('writeObjectShot writes a folder the shot lint passes with 0 errors, keeps an existing scene, and never writes outside the folder', (t) => {
  const dir = makeTmp(t, 'object-shot-');
  const r = writeObjectShot(dir, { line: LINE, duration: 5, events: [2] });
  assert.ok(fs.existsSync(path.join(dir, 'scenes', 'shot.js')) && fs.existsSync(r.specFile));
  const S = loadSpec(r.specFile);
  assert.deepEqual(lintSpec(S, { range: [0, 5] }).errors, []);
  assert.equal(lintSpec(S, { range: [0, 5] }).stats.profile, 'shot');
  const before = fs.readFileSync(path.join(dir, 'scenes', 'shot.js'), 'utf8');
  fs.writeFileSync(path.join(dir, 'scenes', 'shot.js'), before + '\n');
  assert.equal(writeObjectShot(dir, { line: LINE, duration: 5 }).sceneWritten, false);
  assert.equal(fs.readFileSync(path.join(dir, 'scenes', 'shot.js'), 'utf8'), before + '\n');
  assert.equal(writeObjectShot(dir, { line: 'kuch nahi' }), null);
});

test('the insert record: what the file is, how to lay it on a desk, which object and why, and the licence of the model with its hash', () => {
  const r = objectShotSpec({ line: LINE, duration: 4, bg: 'white' });
  const rec = insertRecord({ ...r, file: 'object-shot.mp4', still: 'object-shot.png' });
  assert.deepEqual([rec.v, rec.kind, rec.type, rec.file, rec.w, rec.h, rec.fps, rec.duration, rec.alpha, rec.blend, rec.background], [1, 'aipop.insert', 'clip', 'object-shot.mp4', 1080, 1920, 30, 4, false, 'multiply', '#ffffff']);
  assert.equal(rec.object, 'classic_laptop'); assert.deepEqual(rec.matched, ['chrome', 'update']);
  assert.equal(rec.model.licence, 'CC0 1.0'); assert.match(rec.model.page, /polyhaven\.com\/a\/classic_laptop/); assert.match(rec.model.hash, /^[0-9a-f]{64}$/);
  assert.equal(rec.crop, null);
  assert.equal(insertRecord({ ...objectShotSpec({ line: LINE, bg: 'paper' }), file: 'x.mp4' }).blend, 'normal');
  assert.deepEqual(insertRecord({ ...r, file: 'x.mp4', crop: { x: 10, y: 20, w: 300, h: 400 } }).crop, { x: 10, y: 20, w: 300, h: 400 });
  assert.throws(() => insertRecord({ ...r, file: 'x.mp4', crop: { x: -1, y: 0, w: 10, h: 10 } }), /crop/);
  assert.throws(() => insertRecord({ ...r, file: '../x.mp4' }), /file/);
});

test('the command line: writes the shot and pick.json, then insert.json; exit 1 for a line with no object, 2 for bad input; the model lint passes', (t) => {
  const dir = makeTmp(t, 'object-shot-cli-'), tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine', 'object-shot.mjs');
  const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' });
  const a = run('--line', LINE, '--out', dir, '--dur', '4');
  assert.equal(a.status, 0, a.stderr); assert.match(a.stdout, /classic_laptop: the line says "chrome", "update"/);
  assert.ok(fs.existsSync(path.join(dir, 'shot.spec.json')) && fs.existsSync(path.join(dir, 'pick.json')));
  const b = run('--record', dir, '--file', 'clip.mp4', '--still', 'still.png', '--crop', '100,200,800,500');
  assert.equal(b.status, 0, b.stderr);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, 'insert.json'), 'utf8'));
  assert.deepEqual([rec.file, rec.still, rec.crop, rec.object, rec.duration], ['clip.mp4', 'still.png', { x: 100, y: 200, w: 800, h: 500 }, 'classic_laptop', 4]);
  assert.equal(run('--line', 'Aaj ka din bahut accha hai', '--out', path.join(dir, 'none')).status, 1);
  assert.equal(run('--line', LINE).status, 2);
  assert.equal(run('--line', LINE, '--out', dir, '--dur', '99').status, 2);
});

test('a see-through object is not a clip: the record refuses it, and the clip command sends the caller to object-cutout.mjs', (t) => {
  assert.throws(() => insertRecord({ ...objectShotSpec({ line: LINE, bg: 'none' }), file: 'x.mp4' }), /object-cutout/);
  const dir = makeTmp(t, 'object-shot-none-'), tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine', 'object-shot.mjs');
  const r = spawnSync(process.execPath, [tool, '--line', LINE, '--out', dir, '--bg', 'none'], { encoding: 'utf8' });
  assert.equal(r.status, 2); assert.match(r.stderr, /object-cutout\.mjs/);
});
