// P1D D7: writing a one-shot spec into <reels folder>/_shots/<video>/<line> (src/reels/write-spec.js). Ids are checked, the final
// path is resolved and must stay inside the reels folder (no ".." and no link out of it), and only files from the engine's own
// templates are copied. Temp folders only: never the real reels projects folder.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEngineSpec } from '../src/reels/engine-spec.js';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { writeShotSpec } from '../src/reels/write-spec.js';

const NAME = 'a1b2c3d4e5f60718.spec.json';
const TEMPLATES = path.join(import.meta.dirname, '..', 'src', 'reels', 'engine', 'templates');

function area(t) {
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'write-spec-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const root = path.join(base, 'reels');
  fs.mkdirSync(root);
  return { base, root };
}
const made = () => specFromLine({ line: { lineId: 's3', narration: 'The biggest UPI saving is hidden.' }, timing: { seconds: 6 } });
const args = (root, over = {}) => ({ root, contentId: 'cnt_a', lineId: 's3', specName: NAME, ...made(), ...over });
const refuses = (fn, label) => assert.throws(fn, (e) => e.code === 'validation_failed' && e.status === 422 && !/[A-Za-z]:[\\/]/.test(e.message), label);
/** Every file below `dir`, relative, sorted. */
const listing = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

test('the spec and its scene land in <root>/_shots/<video>/<line>, and the engine itself can load what was written', (t) => {
  const { root } = area(t);
  const out = writeShotSpec(args(root));
  const real = fs.realpathSync.native(root);
  assert.equal(out.projectDir, path.join(real, '_shots', 'cnt_a', 's3'));
  assert.equal(out.specFile, path.join(out.projectDir, NAME));
  assert.deepEqual(listing(out.projectDir), ['scenes', path.join('scenes', 'shot.js'), NAME].sort());
  assert.equal(fs.readFileSync(path.join(out.projectDir, 'scenes', 'shot.js'), 'utf8'), fs.readFileSync(path.join(TEMPLATES, 'hero3d.js'), 'utf8'));
  const loaded = loadEngineSpec({ projectDir: out.projectDir, specFile: out.specFile });
  assert.equal(loaded.spec.duration, 6);
  assert.deepEqual(loaded.files.map((f) => f.from), ['scenes/shot.js']);
  assert.ok(Object.isFrozen(out));
});

test('repair3d is a known template (written like the hero3d case): the scene is the engine repair3d template, byte for byte, and the engine can load the spec', (t) => {
  const { root } = area(t);
  const repair = specFromLine({ line: { lineId: 's3', narration: 'The biggest UPI saving is hidden.' }, timing: { seconds: 6 }, action: 'repair', seatT: 3 });
  const out = writeShotSpec({ root, contentId: 'cnt_a', lineId: 's3', specName: NAME, ...repair });
  assert.deepEqual(listing(out.projectDir), ['scenes', path.join('scenes', 'repair.js'), NAME].sort());
  assert.equal(fs.readFileSync(path.join(out.projectDir, 'scenes', 'repair.js'), 'utf8'), fs.readFileSync(path.join(TEMPLATES, 'repair3d.js'), 'utf8'));
  const loaded = loadEngineSpec({ projectDir: out.projectDir, specFile: out.specFile });
  assert.equal(loaded.spec.beats[0].params.seatT, 3);
  assert.deepEqual(loaded.files.map((f) => f.from), ['scenes/repair.js']);
});

test('writing again for the same line replaces the files (a remake), and the input is left alone', (t) => {
  const { root } = area(t);
  const first = args(root);
  writeShotSpec(first);
  const again = args(root, specFromLine({ line: { lineId: 's3', narration: 'Another GPT idea entirely.' }, timing: { seconds: 9 } }));
  const given = structuredClone(again);
  const out = writeShotSpec(again);
  assert.equal(JSON.parse(fs.readFileSync(out.specFile, 'utf8')).duration, 9);
  assert.deepEqual(JSON.parse(JSON.stringify(again)), JSON.parse(JSON.stringify(given)));
});

test('a video id or line id that is not a plain name is refused, and nothing is written', (t) => {
  const { base, root } = area(t);
  for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', 'C:x', 'a b', 'x'.repeat(81), null, 5]) {
    refuses(() => writeShotSpec(args(root, { contentId: bad })), `contentId ${String(bad)}`);
    refuses(() => writeShotSpec(args(root, { lineId: bad })), `lineId ${String(bad)}`);
  }
  assert.deepEqual(listing(base), ['reels']);
});

test('a spec name that is not name.spec.json in the shot folder itself is refused', (t) => {
  const { base, root } = area(t);
  for (const bad of ['x.json', '../a.spec.json', 'a/b.spec.json', 'a\\b.spec.json', '.spec.json', 'C:a.spec.json', '', null]) {
    refuses(() => writeShotSpec(args(root, { specName: bad })), String(bad));
  }
  assert.deepEqual(listing(base), ['reels']);
});

test('a file the spec lists must stay in the shot folder and come from a known template', (t) => {
  const { base, root } = area(t);
  for (const to of ['../evil.js', 'scenes/../../evil.js', '/abs/evil.js', 'C:/evil.js', 'scenes\\evil.js', 'a:b.js', '']) {
    refuses(() => writeShotSpec(args(root, { files: [{ to, template: 'hero3d.js' }] })), to);
  }
  for (const template of ['../../../package.json', 'nothing.js', 'hero3d.js/..', '', null]) {
    refuses(() => writeShotSpec(args(root, { files: [{ to: 'scenes/shot.js', template }] })), String(template));
  }
  assert.deepEqual(listing(base), ['reels']);
});

test('no reels folder (the setting is empty), or one that is not there, is refused in plain words', (t) => {
  const { base, root } = area(t);
  refuses(() => writeShotSpec(args('')), 'empty root');
  refuses(() => writeShotSpec(args(path.join(root, 'missing'))), 'missing root');
  refuses(() => writeShotSpec(args(undefined)), 'no root');
  assert.deepEqual(listing(base), ['reels']);
});

test('a link or junction that leads out of the reels folder is not followed: nothing is written outside', (t) => {
  const { base, root } = area(t);
  const outside = path.join(base, 'outside');
  fs.mkdirSync(outside);
  const attempt = (linkAt) => {
    try {
      fs.symlinkSync(outside, linkAt, 'junction');
      return true;
    } catch {
      return false; // this account may not make links: nothing to test then
    }
  };
  if (!attempt(path.join(root, '_shots'))) return t.skip('links cannot be made here');
  refuses(() => writeShotSpec(args(root)), '_shots is a link out');
  assert.deepEqual(listing(outside), []);
  fs.rmSync(path.join(root, '_shots'), { recursive: true, force: true });
  fs.mkdirSync(path.join(root, '_shots'));
  assert.ok(attempt(path.join(root, '_shots', 'cnt_a')));
  refuses(() => writeShotSpec(args(root)), 'the video folder is a link out');
  assert.deepEqual(listing(outside), []);
  return undefined;
});

test('a name Windows reserves for a device (nul, con, COM1, lpt2 ...) is refused as a video id or a line id', (t) => {
  const { base, root } = area(t);
  for (const bad of ['nul', 'NUL', 'con', 'prn', 'aux', 'com1', 'LPT2', 'conin$']) {
    refuses(() => writeShotSpec(args(root, { lineId: bad })), `lineId ${bad}`);
    refuses(() => writeShotSpec(args(root, { contentId: bad })), `contentId ${bad}`);
  }
  assert.deepEqual(listing(base), ['reels']);
  assert.ok(writeShotSpec(args(root, { lineId: 'nulx' })).projectDir.endsWith('nulx'), 'a name that only starts like one is fine');
});

test('a file is written to a temporary name and renamed over the target: a hard link or a file put there is replaced, never written through', (t) => {
  const { base, root } = area(t);
  const first = writeShotSpec(args(root));
  const outside = path.join(base, 'outside.txt');
  fs.writeFileSync(outside, 'private');
  for (const target of [first.specFile, path.join(first.projectDir, 'scenes', 'shot.js')]) {
    fs.rmSync(target);
    fs.linkSync(outside, target); // another name for a file outside the reels folder
  }
  writeShotSpec(args(root));
  assert.equal(fs.readFileSync(outside, 'utf8'), 'private', 'the file outside was not written through');
  assert.equal(JSON.parse(fs.readFileSync(first.specFile, 'utf8')).duration, 6);
  assert.equal(fs.statSync(first.specFile).nlink, 1, 'the target is a new file');
  assert.deepEqual(listing(first.projectDir), ['scenes', path.join('scenes', 'shot.js'), NAME].sort(), 'no temporary file is left');
});

test('a file system error is wrapped in plain words with no path, and no temporary file stays', (t) => {
  const { root } = area(t);
  const first = writeShotSpec(args(root));
  fs.rmSync(first.specFile);
  fs.mkdirSync(first.specFile); // a folder where the spec file goes: the rename cannot replace it
  assert.throws(() => writeShotSpec(args(root)), (e) => e.code === 'validation_failed' && e.status === 422 && e.message === 'The shot could not be written.' && !/[A-Za-z]:[\\/]|EISDIR|EPERM|ENOENT/.test(e.message));
  assert.deepEqual(fs.readdirSync(first.projectDir).filter((n) => n.endsWith('.tmp')), []);
});
