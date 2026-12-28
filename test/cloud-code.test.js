// A video made on Kaggle runs only the files that go along with the job: every file its program imports has to be one of them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cloudCode } from '../src/cloud/bundle.js';
import { paths } from '../src/config.js';

const IMPORTS = /(?:from\s+|import\s*\(?\s*)'(\.{1,2}\/[^']+)'/g;

/** Every file the program reaches by imports -> the file that asks for it. */
function reached(entry) {
  const by = new Map([[entry, 'the job']]);
  for (const file of by.keys()) {
    if (!fs.existsSync(file) || !/\.m?js$/.test(file)) continue;
    for (const [, name] of fs.readFileSync(file, 'utf8').matchAll(IMPORTS)) {
      const next = path.resolve(path.dirname(file), name);
      if (!by.has(next)) by.set(next, path.relative(paths.root, file));
    }
  }
  return by;
}

test('every file the cloud program imports goes along with the job', () => {
  const packed = new Set(cloudCode().map((rel) => path.join(paths.root, rel)));
  const files = [...reached(path.join(paths.root, 'src', 'cloud', 'runner.mjs'))];
  assert.ok(files.length > 100, 'the whole render was followed');
  assert.deepEqual(files.filter(([file]) => !packed.has(file)).map(([file, by]) => `${path.relative(paths.root, file)} (imported by ${by})`), []);
});
