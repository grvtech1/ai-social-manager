// P10 E1 (A2): write-spec.js with the gauge / comparison templates and the page crop. Until the engine copy has the kit's templates the choice is refused (nothing written).
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { proveObject } from '../src/reels/object-input.js';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { objectTemplatesThere, writeShotSpec } from '../src/reels/write-spec.js';

const NAME = 'a1b2c3d4e5f60718.compare-1a2b3c4d.spec.json';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pretend picture')]);
const words = 'The fridge is at 4 °C and the freezer -18 °C today'.split(' ').map((w) => [w, 0, 0, 10, 10, 0]);
const proved = proveObject({
  type: 'compare', purpose: 'Compare', unit: '°C', source: 'Example Labs', sourceId: 'src_1', assetId: 'ast_1', page: 1, stopT: 3,
  a: { label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 }, b: { label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 9 },
}, { sourceId: 'src_1', assetId: 'ast_1', page: 1, words }).object;
const line = { lineId: 's3', narration: 'The freezer is much colder.' };
const compare = () => specFromLine({ line, timing: { seconds: 6 }, action: 'compare', object: proved, crop: { key: '1a2b3c4d', marks: { a: [0.1, 0.1, 0.2, 0.1], b: [0.5, 0.1, 0.2, 0.1] } } });

function area(t) {
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'write-obj-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const root = path.join(base, 'reels');
  const templateDir = path.join(base, 'templates');
  fs.mkdirSync(root);
  fs.mkdirSync(templateDir);
  for (const n of ['gauge3d.js', 'compare3d.js']) fs.writeFileSync(path.join(templateDir, n), `// ${n}\n`);
  fs.mkdirSync(path.join(base, 'lib'));
  for (const n of ['object-stop.mjs', 'source-numbers.mjs']) fs.writeFileSync(path.join(base, 'lib', n), '');
  return { root, templateDir, base };
}
const args = (root, over = {}) => ({ root, contentId: 'cnt_a', lineId: 's3', specName: NAME, ...compare(), ...over });
const refuses = (fn, label) => assert.throws(fn, (e) => e.code === 'validation_failed' && e.status === 422 && !/[A-Za-z]:[\\/]/.test(e.message), label);

test('the scene and the verified crop are written next to the spec', (t) => {
  const { root, templateDir } = area(t);
  const out = writeShotSpec(args(root, { crop: PNG, templateDir }));
  assert.equal(fs.readFileSync(path.join(out.projectDir, 'scenes', 'compare.js'), 'utf8'), '// compare3d.js\n');
  assert.deepEqual(fs.readFileSync(path.join(out.projectDir, 'crops', '1a2b3c4d.png')), PNG);
});

test('a choice the engine copy has no template for is refused, and no folder is made', (t) => {
  const { root } = area(t);
  const templates = path.join(import.meta.dirname, '..', 'src', 'reels', 'engine', 'templates');
  if (fs.existsSync(path.join(templates, 'compare3d.js'))) return t.skip('the engine copy already has the template');
  refuses(() => writeShotSpec(args(root, { crop: PNG })), 'engine copy');
  assert.deepEqual(fs.readdirSync(root), []);
});

test('a crop that is missing, not a picture, too big or named outside crops/ is refused before any folder is made', (t) => {
  const { root, templateDir } = area(t);
  const files = compare().files;
  refuses(() => writeShotSpec(args(root, { templateDir })), 'no crop');
  refuses(() => writeShotSpec(args(root, { templateDir, crop: Buffer.from('<svg/>') })), 'not a png');
  refuses(() => writeShotSpec(args(root, { templateDir, crop: Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]) })), 'too big');
  refuses(() => writeShotSpec(args(root, { templateDir, crop: PNG, files: [files[0], { to: 'scenes/page.png', crop: true }] })), 'outside crops');
  refuses(() => writeShotSpec(args(root, { templateDir, crop: PNG, files: [files[0], { to: 'crops/x.png', crop: true, template: 'hero3d.js' }] })), 'both');
  assert.deepEqual(fs.readdirSync(root), []);
});

test('a crop given for a shot that names no crop file is not written', (t) => {
  const { root, templateDir } = area(t);
  const gauge = specFromLine({ line, timing: { seconds: 6 }, action: 'gauge', object: { type: 'gauge', unit: '°C', source: 'Example Labs', sourceId: 'src_1', stopT: 3, label: 'Freezer', value: -18, text: '-18 °C', range: [-30, 30] } });
  const out = writeShotSpec({ root, contentId: 'cnt_a', lineId: 's3', specName: 'a1b2c3d4e5f60718.spec.json', ...gauge, crop: PNG, templateDir });
  assert.equal(fs.existsSync(path.join(out.projectDir, 'crops')), false);
});

test('the engine copy is ready only with the templates AND the lint rules of the kit', (t) => {
  const { root, templateDir, base } = area(t);
  assert.equal(objectTemplatesThere(templateDir), true);
  for (const file of ['object-stop.mjs', 'source-numbers.mjs']) {
    fs.renameSync(path.join(base, 'lib', file), path.join(base, 'lib', `${file}.off`));
    assert.equal(objectTemplatesThere(templateDir), false, file);
    refuses(() => writeShotSpec(args(root, { crop: PNG, templateDir })), file);
    fs.renameSync(path.join(base, 'lib', `${file}.off`), path.join(base, 'lib', file));
  }
  assert.deepEqual(fs.readdirSync(root), []);
});
