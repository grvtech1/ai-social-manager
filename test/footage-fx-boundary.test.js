// src/footage-fx only plans: it may import its own files, zod and Node built-ins, nothing else of the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../../src/footage-fx');
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;

const allowed = (file, spec) => {
  if (spec === 'zod' || spec.startsWith('node:') || builtinModules.includes(spec)) return true;
  return spec.startsWith('.') && path.resolve(path.dirname(file), spec).startsWith(ROOT + path.sep);
};

test('boundary: the footage-fx folder imports only itself, zod and Node built-ins', () => {
  const files = filesUnder(ROOT).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= 6, `${files.length} files`);
  for (const file of files) {
    for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      assert.ok(allowed(file, spec), `${path.relative(ROOT, file)} imports ${spec}`);
    }
  }
});

test('boundary: the check itself refuses an import from outside', () => {
  const file = path.join(ROOT, 'index.js');
  for (const spec of ['../content/store.js', '../media/ffmpeg.js', '../db/db.js', 'opentype.js']) assert.equal(allowed(file, spec), false, spec);
});
