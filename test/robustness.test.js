// Robustness on a laptop that sleeps, fills its disk and gets stopped mid-job (review findings, 18 Oct): a child
// process that exits before reading its input never ends the app; a video the browser stops reading (every seek)
// closes its file at once; a render the app was stopped in is marked failed at start-up and its working files go
// (its small text files stay); the working files of a failed render go too.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { runBinary } from '../src/media/ffmpeg.js';
import { serveFile } from '../src/web/http.js';
import { markInterruptedRenders } from '../src/ops/prune.js';
import { dropIntermediates } from '../src/media/render-files.js';
import { newId, nowIso } from '../src/core/util.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('runBinary: a child that exits before reading its input is reported by its exit code, never an app crash', async () => {
  const input = Buffer.alloc(8 * 1024 * 1024, 1);
  const r = await runBinary(process.execPath, ['-e', 'process.exit(0)'], { input, timeoutMs: 30_000 });
  assert.equal(typeof r.stdout, 'string');
  await assert.rejects(runBinary(process.execPath, ['-e', 'process.exit(3)'], { input, timeoutMs: 30_000 }), /exited with code 3/);
});

test('serveFile: a video request the browser drops closes the file at once (it can be deleted on Windows)', async () => {
  fs.mkdirSync(paths.media, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.media, 'serve-'));
  const file = path.join(dir, 'clip.mp4');
  fs.writeFileSync(file, Buffer.alloc(24 * 1024 * 1024, 7));
  const server = http.createServer((req, res) => serveFile(req, res, file, paths.media));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    await new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/', headers: { Range: 'bytes=0-' } }, (res) => {
        assert.equal(res.statusCode, 206);
        res.once('data', () => { req.destroy(); resolve(); });
      });
      req.on('error', (err) => (err.code === 'ECONNRESET' ? resolve() : reject(err)));
    });
    await sleep(300);
    fs.rmSync(file);
    assert.equal(fs.existsSync(file), false, 'no handle left open on the file');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('interrupted renders: marked failed at start-up, their working files gone, their small text files kept', () => {
  const db = freshDb();
  fs.mkdirSync(paths.media, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.media, 'render-'));
  for (const f of ['seg_0.mp4', 'presenter.mp4', 'face_filter.txt', 'final.mp4', 'captions.ass']) fs.writeFileSync(path.join(dir, f), 'x');
  const running = newId('rnd');
  const preview = newId('rnd');
  const done = newId('rnd');
  for (const [id, status] of [[running, 'running'], [preview, 'previewing'], [done, 'succeeded']]) {
    db.run('INSERT INTO renders (id, content_id, version_id, status, fingerprint, dir, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, 'c1', 'v1', status, 'f', id === running ? dir : null, nowIso());
  }
  assert.equal(markInterruptedRenders(db), 2);
  const status = (id) => db.get('SELECT status, error FROM renders WHERE id = ?', id);
  assert.equal(status(running).status, 'failed');
  assert.match(status(running).error, /Interrupted/);
  assert.equal(status(preview).status, 'preview_failed');
  assert.equal(status(done).status, 'succeeded', 'a finished render is left alone');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['captions.ass', 'face_filter.txt', 'final.mp4']);
  // On success every working file goes, the text ones too.
  assert.equal(dropIntermediates(dir), 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['captions.ass', 'final.mp4']);
  fs.rmSync(dir, { recursive: true, force: true });
});
