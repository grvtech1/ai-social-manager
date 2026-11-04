// Review L1 (4 Nov 2026): scripts/acceptance/ig-safe-live.mjs left a full copy of the live database in %TEMP% when
// anything failed between VACUUM INTO and the end (or on Ctrl-C). The copy is now made inside a folder of its own that
// is removed in every case. Only throw-away databases are used here; the live one is never touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { withReadOnlyCopy, makeCopyCleanup } from '../scripts/acceptance/db-copy.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-dbcopy-test-'));
  const live = path.join(root, 'live.db');
  const db = new DatabaseSync(live);
  db.exec("CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1), (2);");
  db.close();
  const scratch = path.join(root, 'scratch');
  fs.mkdirSync(scratch);
  return { root, live, scratch };
}
const leftovers = (scratch) => fs.readdirSync(scratch);

test('withReadOnlyCopy: reads the copy, returns the result and leaves nothing behind', async () => {
  const { root, live, scratch } = fixture();
  try {
    const n = await withReadOnlyCopy(live, (db) => db.prepare('SELECT COUNT(*) AS n FROM t').get().n, { tmpRoot: scratch });
    assert.equal(n, 2);
    assert.deepEqual(leftovers(scratch), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('withReadOnlyCopy: the copy is read-only (a write is refused)', async () => {
  const { root, live, scratch } = fixture();
  try {
    await assert.rejects(() => withReadOnlyCopy(live, (db) => db.exec('INSERT INTO t VALUES (3)'), { tmpRoot: scratch }));
    assert.deepEqual(leftovers(scratch), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('withReadOnlyCopy: when the work throws, the copy is still removed and the error comes out', async () => {
  const { root, live, scratch } = fixture();
  try {
    await assert.rejects(() => withReadOnlyCopy(live, () => { throw new Error('boom'); }, { tmpRoot: scratch }), /boom/);
    assert.deepEqual(leftovers(scratch), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('withReadOnlyCopy: when VACUUM INTO itself fails (not a database), nothing is left either', async () => {
  const { root, scratch } = fixture();
  try {
    const notDb = path.join(root, 'junk.db');
    fs.writeFileSync(notDb, 'this is not a sqlite file at all, just text that is long enough to be read as a header');
    await assert.rejects(() => withReadOnlyCopy(notDb, () => 1, { tmpRoot: scratch }));
    assert.deepEqual(leftovers(scratch), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('makeCopyCleanup: removing is safe to call twice, and never throws when the folder is gone', () => {
  const { root, scratch } = fixture();
  try {
    const dir = fs.mkdtempSync(path.join(scratch, 'ig-safe-'));
    fs.writeFileSync(path.join(dir, 'copy.db'), 'x');
    const cleanup = makeCopyCleanup(dir);
    cleanup();
    assert.equal(fs.existsSync(dir), false);
    assert.doesNotThrow(() => cleanup());
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
