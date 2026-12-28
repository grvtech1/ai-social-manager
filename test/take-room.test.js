// A take may be up to 2 GB: its upload leaves the 3 GB free that a render, a join and a backup need (src/ops/prune.js), not only 300 MB.
// Said before the first byte is written, in the words of a full disk.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';

process.env.ASM_MIN_FREE_BYTES = String(3e9); // the real floor: test/env.mjs lowers it
const { freshDb, settingsFor } = await import('./helpers.js');
const { paths } = await import('../src/config.js');
const { createRouter } = await import('../src/web/http.js');
const { registerContent } = await import('../src/web/api-content.js');

const db = freshDb();
const settings = settingsFor(db, {});
const router = createRouter();
registerContent(router, { db, getSettings: () => settings, secrets: { has: () => false, get: async () => null } });

/** What an upload of this kind and length is refused with, with 3.2 GB free. */
async function refused(kind, length) {
  const url = new URL(`/api/assets?kind=${kind}&filename=a.mp4&usage_rights=owned&voice_consent=1`, 'http://127.0.0.1');
  const { handler, params } = router.match('POST', url.pathname);
  const free = mock.method(fs, 'statfsSync', () => ({ bavail: 3.2e9, bsize: 1 }));
  try {
    return await handler(Object.assign(Readable.from([Buffer.from('not a video')]), { headers: { 'content-length': String(length) } }), {}, params, url).then(() => null, (err) => err);
  } finally { free.mock.restore(); }
}

test('a take that would leave less than 3 GB is refused in the words of a full disk, and nothing is stored', async () => {
  const err = await refused('take_video', 400e6);
  assert.deepEqual([err.code, err.status, err.message], ['disk_full', 507, 'This laptop has no room left on the disk.']);
  assert.deepEqual(fs.existsSync(paths.uploads) ? fs.readdirSync(paths.uploads) : [], []);
});

test('a take that leaves 3 GB is read; other uploads ask for the room they always did', async () => {
  const other = /does not match its extension/; // it was read: that is all this test asks
  assert.match((await refused('take_video', 100e6)).message, other);
  assert.match((await refused('presenter_video', 400e6)).message, other);
});
