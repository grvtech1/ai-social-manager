// P1D D6: GET /api/content/:id/shots/:lineId/preview?look=riso serves the line's Paper still, only from inside the Paper (reels) folder.
// The path is built from the video and the step read from the database, and from the line's number: never from what the browser sends.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/api-shots-riso-preview.test.js
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { updateStep } from '../src/riso/steps-store.js';
import { slugFor } from '../src/riso/from-content/folder.js';
import { makeRiso } from '../src/looks/adapters/riso.js';
import { JPEG, SHA, putStills, risoShot, risoWorld } from './looks-riso-helpers.js';

const quiet = Object.freeze({ info() {}, warn() {}, error() {} });
const before = process.env.ASM_REELS_PROJECTS_ROOT;
after(() => {
  if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
  else process.env.ASM_REELS_PROJECTS_ROOT = before;
});

class MockRes extends Writable {
  constructor() { super(); this.status = null; this.headers = {}; this.chunks = []; }
  writeHead(status, headers = {}) { this.status = status; this.headers = headers; }
  setHeader(k, v) { this.headers[k] = v; }
  _write(chunk, _enc, cb) { this.chunks.push(Buffer.from(chunk)); cb(); }
  get body() { return Buffer.concat(this.chunks); }
}

/** A finished Paper run with its stills in a reels folder; the route reads that folder from ASM_REELS_PROJECTS_ROOT. */
function world() {
  const w = risoWorld('riso-preview');
  process.env.ASM_REELS_PROJECTS_ROOT = w.root;
  const reelRel = slugFor(w.video.contentId, 1);
  const { runRef } = makeRiso({ activePack: () => ({ sha12: SHA }), root: () => w.root }).start({ db: w.db }, risoShot(w.video, 's1'));
  const router = createRouter();
  registerShotsMake(router, { db: w.db, getSettings: () => ({}), secrets: { has: () => false }, log: quiet }, {});
  const finish = (names = ['l01e_1.2.jpg', 'l02e_3.4.jpg', 'l03e_5.6.jpg', 'l04e_7.8.jpg']) => {
    putStills(w.root, { reelRel, stepId: runRef, names });
    updateStep(w.db, runRef, { status: 'done', resultJson: { count: names.length } });
  };
  const get = async (url, { contentId = w.video.contentId } = {}) => {
    const u = new URL(url.replace('{id}', encodeURIComponent(contentId)), 'http://127.0.0.1');
    const route = router.match('GET', u.pathname);
    if (!route) return { status: 404, body: Buffer.alloc(0), noRoute: true };
    const res = new MockRes();
    const done = new Promise((resolve) => { res.once('finish', resolve); });
    const req = Object.assign(Readable.from([]), { method: 'GET', headers: {}, viaPhone: false });
    try {
      await route.handler(req, res, route.params, u);
    } catch (err) {
      fail(res, err);
    }
    await done;
    return res;
  };
  return { ...w, reelRel, runRef, finish, get };
}

test('the Paper still of a line is served as the picture it is (the line s2 of two Paper lines gets the first)', async () => {
  const w = world();
  w.finish();
  const res = await w.get('/api/content/{id}/shots/s2/preview?look=riso');
  assert.equal(res.status, 200);
  assert.ok(res.body.equals(JPEG));
  assert.match(String(res.headers['Content-Type'] ?? res.headers['content-type']), /image\/jpeg/);
});

test('no finished run, or no picture for the line: 404 that says the picture is gone, never a path', async () => {
  const w = world();
  const queued = await w.get('/api/content/{id}/shots/s1/preview?look=riso');
  assert.equal(queued.status, 404);
  w.finish(['l01e_1.2.jpg']); // the pictures of lines 2 to 4 are not there (D: pulled out, a folder cleaned)
  assert.equal((await w.get('/api/content/{id}/shots/s3/preview?look=riso')).status, 404);
  const text = (await w.get('/api/content/{id}/shots/s3/preview?look=riso')).body.toString();
  assert.doesNotMatch(text, /reels-|Users|[A-Z]:\\/);
  assert.equal((await w.get('/api/content/{id}/shots/s1/preview?look=riso')).status, 200);
});

test('a line that is not in the script, an unknown video and another look are 404 or refused', async () => {
  const w = world();
  w.finish();
  assert.equal((await w.get('/api/content/{id}/shots/s9/preview?look=riso')).status, 404);
  assert.equal((await w.get('/api/content/{id}/shots/s1/preview?look=riso', { contentId: 'cnt_nope' })).status, 404);
  assert.equal((await w.get('/api/content/{id}/shots/s1/preview?look=banana')).status, 422);
});

test('traversal is refused: ../ and absolute paths in the id, the line or the look never reach the disk', async () => {
  const w = world();
  w.finish();
  const outside = path.join(path.dirname(w.root), 'secret.jpg');
  fs.writeFileSync(outside, JPEG);
  try {
    const urls = [
      '/api/content/{id}/shots/..%2F..%2F..%2Fsecret/preview?look=riso',
      '/api/content/{id}/shots/..%5C..%5Csecret/preview?look=riso',
      `/api/content/{id}/shots/${encodeURIComponent(outside)}/preview?look=riso`,
      '/api/content/{id}/shots/s1/preview?look=../../secret',
      '/api/content/{id}/shots/s1/preview?look=riso/../../secret',
    ];
    for (const url of urls) {
      const res = await w.get(url);
      assert.ok([404, 422].includes(res.status), `${url} -> ${res.status}`);
      assert.ok(!res.body.equals(JPEG), url);
    }
    for (const contentId of ['../x', '..\\x', outside, 'a/b']) {
      const res = await w.get('/api/content/{id}/shots/s1/preview?look=riso', { contentId });
      assert.ok([404, 422].includes(res.status), contentId);
    }
  } finally {
    fs.rmSync(outside, { force: true });
  }
});

test('a folder link inside the Paper folder that leads out of it is not followed', async () => {
  const w = world();
  w.finish([]);
  const dir = path.join(w.root, w.reelRel, 'app', 'stills', w.runRef, 'stills');
  const outside = fs.mkdtempSync(path.join(path.dirname(w.root), 'outside-'));
  fs.writeFileSync(path.join(outside, 'l01e_1.2.jpg'), JPEG);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.symlinkSync(outside, dir, 'junction'); // a junction needs no special right on Windows
  try {
    assert.equal((await w.get('/api/content/{id}/shots/s1/preview?look=riso')).status, 404);
    assert.equal(fs.readFileSync(path.join(outside, 'l01e_1.2.jpg')).length, JPEG.length, 'the link was left alone');
  } finally {
    fs.unlinkSync(dir);
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('a file that is not a picture is not served, even under the right name', async () => {
  const w = world();
  w.finish(['l01e_1.2.jpg']);
  const file = path.join(w.root, w.reelRel, 'app', 'stills', w.runRef, 'stills', 'l01e_1.2.jpg');
  fs.writeFileSync(file, 'this is plain text, not a jpeg');
  assert.equal((await w.get('/api/content/{id}/shots/s1/preview?look=riso')).status, 404);
});
