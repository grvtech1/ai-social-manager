// src/footage-fx only plans and draws: it imports its own files, and Node built-ins only in the files that are for Node.
// core, blocks, recipes and runtime are also served to the Edit page, so they import each other and nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../../src/footage-fx');
const BROWSER = ['core', 'blocks', 'recipes', 'runtime'].map((dir) => path.join(ROOT, dir) + path.sep);
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
const served = (file) => BROWSER.some((dir) => file.startsWith(dir));

const allowed = (file, spec) => {
  if (!spec.startsWith('.')) return !served(file) && (spec.startsWith('node:') || builtinModules.includes(spec));
  const target = path.resolve(path.dirname(file), spec);
  return served(file) ? served(target) && spec.endsWith('.js') : target.startsWith(ROOT + path.sep);
};

test('boundary: the footage-fx folder imports only itself; the parts a page loads import no Node file and no package', () => {
  const files = filesUnder(ROOT);
  assert.ok(files.length >= 20, `${files.length} files`);
  assert.ok(files.every((f) => f.endsWith('.js')), 'only .js files: the page route serves nothing else');
  for (const file of files) {
    for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      assert.ok(allowed(file, spec), `${path.relative(ROOT, file)} imports ${spec}`);
    }
  }
});

test('boundary: the check itself refuses an import from outside, and a Node or root file from a page part', () => {
  const root = path.join(ROOT, 'index.js');
  for (const spec of ['../content/store.js', '../media/ffmpeg.js', '../db/db.js', 'opentype.js', 'zod']) assert.equal(allowed(root, spec), false, spec);
  const core = path.join(ROOT, 'core', 'plan.js');
  for (const spec of ['node:fs', 'fs', 'zod', '../registry.js', '../version.js', '../../core/settings.js']) assert.equal(allowed(core, spec), false, spec);
  assert.equal(allowed(core, '../blocks/camera.js'), true);
});
