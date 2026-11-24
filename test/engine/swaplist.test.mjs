// swaplist.test.mjs - runner/.v13-swap.txt is the sha256 list the app's vendor sync (ai-social-manager test/engine/sync-from-upstream.mjs) checks the runner
// against before it copies anything: every copied file must be listed with its sha256, and nothing else. lib/swaplist.mjs writes it.
// Here: the file selection is the app's (dot files and the SKIP_TOP names are not copied), and the list names exactly the files of this folder.
// Hashes are of the live runner's raw bytes (line endings differ between the live folder and a fresh checkout, see lib/swaplist.mjs), so they are
// checked by `node lib/swaplist.mjs --check` in the live runner, not here.
// The app's copy has no .v13-swap.txt (dot files are not copied): there this test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { swapFiles, parseSwapList } from '../../src/reels/engine/lib/swaplist.mjs';

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine'), LIST = path.join(RUNNER, '.v13-swap.txt');

test('swap list selection: the files the app copies (no dot files, test/, out/, node_modules or the review tools it skips)', () => {
  const files = swapFiles(RUNNER);
  for (const f of ['render.mjs', 'preview.mjs', 'lib/range.mjs', 'lib/preview.mjs', 'page/engine.js', 'lib/swaplist.mjs']) assert.ok(files.includes(f), `${f} is copied by the app`);
  for (const f of files) assert.ok(!/^(\.|test\/|out\/|node_modules\/)/.test(f) && !['RUNBOOK-4h.md', 'run-tests.mjs', 'sheet.mjs', 'regress.mjs', 'parity.mjs', 'still.mjs'].includes(f), `${f} is not copied by the app`);
  assert.deepEqual(files, [...files].sort());
});

test('swap list: .v13-swap.txt names exactly the files the app copies from this folder', { skip: !fs.existsSync(LIST) && 'no .v13-swap.txt (the app copy)' }, () => {
  const listed = [...parseSwapList(fs.readFileSync(LIST, 'utf8')).keys()].sort(), files = swapFiles(RUNNER);
  assert.deepEqual(files.filter((f) => !listed.includes(f)), [], 'files missing from .v13-swap.txt: run node lib/swaplist.mjs on a fresh checkout');
  assert.deepEqual(listed.filter((f) => !files.includes(f)), [], 'files listed in .v13-swap.txt that are gone');
});
