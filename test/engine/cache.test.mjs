// per-window content cache keys (lib/segkey.mjs + lib/importgraph.mjs): an edit changes only the windows whose pixels it can change.
// Runs on a temp copy of the demo fixture with 3 s windows: w0 0-3 (b1,b2 card), w1 3-6 (b3 num, b4 card), w2 6-9 (b5 card, b6 num), w3 9-12 (b7,b8 card).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { windowKeys, windowsForRange } from '../../src/reels/engine/lib/segkey.mjs';
import { specifiers, importClosure, assetRefs } from '../../src/reels/engine/lib/importgraph.mjs';
import { HERE } from './helpers.mjs';

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cachefix-'));
  fs.cpSync(path.join(HERE, 'fixtures'), dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'scenes/lib'));
  fs.writeFileSync(path.join(dir, 'scenes/lib/helper.js'), 'export const HELPER = 1;\n');
  const num = path.join(dir, 'scenes/num.js');
  fs.writeFileSync(num, "import { HELPER } from './lib/helper.js';\n" + fs.readFileSync(num, 'utf8').replace(/^\/\/.*\n/, ''));
  return dir;
}
const keys = (dir, o = {}) => windowKeys(loadSpec(path.join(dir, 'demo.spec.json')), { segS: 3, mouthFile: path.join(dir, 'mouth.json'), ...o }).map((w) => w.key);
const changed = (a, b) => a.map((k, i) => (k !== b[i] ? i : -1)).filter((i) => i >= 0);
const edit = (f, fn) => fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8')));

test('windows are absolute 3 s slots and keys are deterministic', () => {
  const dir = project();
  const w = windowKeys(loadSpec(path.join(dir, 'demo.spec.json')), { segS: 3 });
  assert.deepEqual(w.map((x) => [x.k, x.a, x.b]), [[0, 0, 3], [1, 3, 6], [2, 6, 9], [3, 9, 12]]);
  assert.deepEqual(keys(dir), keys(dir));
  assert.equal(new Set(keys(dir)).size, 4, 'different content, different keys');
});

test('editing a helper imported by one scene changes only the windows that show that scene', () => {
  const dir = project(), before = keys(dir);
  edit(path.join(dir, 'scenes/lib/helper.js'), () => 'export const HELPER = 22222;\n');
  assert.deepEqual(changed(before, keys(dir)), [1, 2]);          // num is used by b3 (w1) and b6 (w2)
});

test('editing a scene entry file changes the windows of its beats; the other scene stays cached', () => {
  const dir = project(), before = keys(dir);
  edit(path.join(dir, 'scenes/card.js'), (s) => s + '\n// touched\n');
  assert.deepEqual(changed(before, keys(dir)), [0, 1, 2, 3]);    // card appears in every window
  const mid = keys(dir);
  edit(path.join(dir, 'scenes/num.js'), (s) => s + '\n// touched too\n');
  assert.deepEqual(changed(mid, keys(dir)), [1, 2]);
});

test('editing one beat changes only its window; the counter and the mouth schedule are windowed too', () => {
  const dir = project(), spec = path.join(dir, 'demo.spec.json'), a = keys(dir);
  edit(spec, (s) => s.replace('"w":"end."', '"w":"finale"'));
  assert.deepEqual(changed(a, keys(dir)), [3]);
  const b = keys(dir);
  edit(spec, (s) => s.replace('DEMO 2', 'DEMO TWO'));            // counter step at t=6: in force from w2 on
  assert.deepEqual(changed(b, keys(dir)), [2, 3]);
  const c = keys(dir);
  edit(path.join(dir, 'mouth.json'), (s) => s.replace('[60,20,4]', '[60,20,6]'));   // frames 60-80: w0, and w1 through the 1 s margin
  assert.deepEqual(changed(c, keys(dir)), [0, 1]);
});

test('encoder / preview settings change every window; a different range does not touch the keys', () => {
  const dir = project(), a = keys(dir);
  assert.deepEqual(changed(a, keys(dir, { enc: { crf: 23 } })), [0, 1, 2, 3]);
  assert.deepEqual(changed(a, keys(dir, { dsf: 0.5 })), [0, 1, 2, 3]);
  const wins = windowKeys(loadSpec(path.join(dir, 'demo.spec.json')), { segS: 3 });
  assert.deepEqual(windowsForRange(wins, 100, 200).map((w) => w.k), [1, 2]);       // frames 100-199 = 3.33-6.63 s
  assert.deepEqual(windowsForRange(wins, 0, 90).map((w) => w.k), [0]);             // a range ending on a boundary stays inside one window
});

test('a transition that is still running at the start of a window pulls the outgoing beat in; a finished one does not', () => {
  const dir = project();
  // b5 starts at 6.0 with a 0.2 s wipe over b4: the wipe is drawn inside the window that starts at 6.0, so b4 belongs to that window's key
  const w = windowKeys(loadSpec(path.join(dir, 'demo.spec.json')), { segS: 1 });
  assert.deepEqual(w[6].beats, ['b4', 'b5']);                    // 6-7 s
  assert.deepEqual(w[7].beats, ['b5', 'b6']);                    // 7-8 s: the wipe ended at 6.2, so b4 is no longer needed
});

test('specifiers() reads static, re-export and literal dynamic imports', () => {
  const src = `import a from './a.js';\nimport {b} from "../b.js";\nimport './side.js';\nexport * from './c.js';\nexport {d} from './d.js';\nconst e = await import('./e.js');\nimport * as T from 'three';`;
  assert.deepEqual(specifiers(src).sort(), ['../b.js', './a.js', './c.js', './d.js', './e.js', './side.js', 'three']);
});

test('importClosure follows chains and cycles, resolves /reel/ and extensionless paths, skips engine/ and bare imports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  fs.mkdirSync(path.join(dir, 'lib'));
  const w = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  w('s.js', "import './lib/a.js'; import { u } from 'engine/util.js'; import * as T from 'three'; import('/reel/lib/c.js');");
  w('lib/a.js', "import './b';");
  w('lib/b.js', "import './a.js';");                              // cycle
  w('lib/c.js', 'export const c = 1;');
  const rel = (f) => path.relative(dir, f).replace(/\\/g, '/');
  assert.deepEqual(importClosure(path.join(dir, 's.js'), { specDir: dir }).map(rel), ['lib/a.js', 'lib/b.js', 'lib/c.js', 's.js']);
});

test('assetRefs finds the spec assets a text names', () => {
  const rel = (p) => '/proj/' + p;
  assert.deepEqual(assetRefs("img.src = '/assets/plates/x.jpg'", { 'plates/x.jpg': 'art/x.jpg', 'plates/y.jpg': 'art/y.jpg' }, rel), ['/proj/art/x.jpg']);
});

test('a file the scene loads by a /reel/ URL is part of its windows\' key', () => {
  const dir = project();
  fs.writeFileSync(path.join(dir, 'plate.json'), '{"v":1}');
  const num = path.join(dir, 'scenes/num.js');
  fs.writeFileSync(num, fs.readFileSync(num, 'utf8') + "\nexport const PLATE = '/reel/plate.json';\n");
  const before = keys(dir);
  fs.writeFileSync(path.join(dir, 'plate.json'), '{"v":22}');
  assert.deepEqual(changed(before, keys(dir)), [1, 2]);
});
