// An upload the app stopped in the middle of leaves half a file. It has a part name until every check is passed, so it is never taken for an
// upload: no backup copies it, and the next start of the app removes it. A file with a row is never removed. Made-up files only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { registerVoiceRef } from '../src/web/api-voice-ref.js';
import { removeHalfUploads } from '../src/web/upload-part.js';
import { createBackup } from '../src/ops/backup.js';
import { runBinary } from '../src/media/ffmpeg.js';
import { nowIso } from '../src/core/util.js';

const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(32)]);
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const kept = () => fs.readdirSync(paths.uploads).sort();

function app(t) {
  const db = freshDb();
  fs.rmSync(paths.uploads, { recursive: true, force: true });
  fs.mkdirSync(paths.uploads, { recursive: true });
  t.after(() => fs.rmSync(paths.uploads, { recursive: true, force: true }));
  const router = createRouter();
  const ctx = { db, getSettings: () => settingsFor(db, {}), secrets: { has: () => false, get: async () => null } };
  registerContent(router, ctx);
  registerVoiceRef(router, ctx);
  const send = (req, address) => {
    const url = new URL(address, 'http://127.0.0.1');
    const { handler, params } = router.match('POST', url.pathname);
    return handler(Object.assign(req, { headers: {} }), { writeHead() {}, end() {} }, params, url);
  };
  return { db, send };
}
const picture = '/api/assets?kind=image&filename=a.png&usage_rights=owned';
const addRow = (db, file) => db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES (?, 'take_video', ?, 'user_upload', 'owned', ?)", path.basename(file).split('.')[0], file, nowIso());

test('while an upload is on its way it has a part name; it gets its own name when it is checked', async (t) => {
  const { db, send } = app(t);
  const req = new PassThrough();
  const done = send(req, picture);
  req.write(PNG);
  while (!kept().length) await new Promise((r) => setTimeout(r, 10));
  assert.match(kept().join(), /^ast_\w+\.part\.png$/);
  req.end();
  await done;
  const row = db.get('SELECT id, path FROM assets');
  assert.equal(path.basename(row.path), `${row.id}.png`);
  assert.deepEqual(kept(), [`${row.id}.png`]);
});

test('an upload that is refused leaves nothing', async (t) => {
  const { send } = app(t);
  await assert.rejects(send(Readable.from([Buffer.from('no picture')]), picture), /does not match its extension/);
  assert.deepEqual(kept(), []);
});

test('the start of the app removes half uploads, and never a file with a row or another file', (t) => {
  const { db } = app(t);
  const write = (name) => { const file = path.join(paths.uploads, name); fs.writeFileSync(file, 'made up'); return file; };
  for (const name of ['ast_half.part.mp4', 'ast_halftwo.converting.part.mp4']) write(name);
  addRow(db, write('ast_row.part.mp4'));
  addRow(db, write('ast_whole.mp4'));
  write('notes.part.txt');
  assert.equal(removeHalfUploads(db), 2);
  assert.deepEqual(kept(), ['ast_row.part.mp4', 'ast_whole.mp4', 'notes.part.txt']);
  fs.rmSync(paths.uploads, { recursive: true });
  assert.equal(removeHalfUploads(db), 0, 'no uploads folder yet');
});

test('a half file that Windows holds does not stop the start of the app: it goes the next time', (t) => {
  const { db } = app(t);
  for (const name of ['ast_held.part.mp4', 'ast_free.part.mp4']) fs.writeFileSync(path.join(paths.uploads, name), 'made up');
  const real = fs.rmSync;
  const held = t.mock.method(fs, 'rmSync', (file, opts) => { if (String(file).includes('ast_held')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(file, opts); });
  assert.equal(removeHalfUploads(db), 1);
  held.mock.restore();
  assert.deepEqual(kept(), ['ast_held.part.mp4']);
  assert.equal(removeHalfUploads(db), 1);
});

test('a backup made while an upload is on its way does not hold the half file', async (t) => {
  const { db } = app(t);
  for (const name of ['ast_half.part.mp4', 'ast_whole.jpg']) fs.writeFileSync(path.join(paths.uploads, name), 'made up');
  const made = await createBackup(db, { statfs: () => ({ bavail: 100e9, bsize: 1 }) });
  t.after(() => fs.rmSync(made.file, { force: true }));
  const inside = (await runBinary(TAR, ['-tzf', made.file])).stdout;
  assert.match(inside, /ast_whole\.jpg/);
  assert.doesNotMatch(inside, /ast_half/);
});
