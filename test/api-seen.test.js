// GET /api/content/:id/seen (src/web/api-seen.js): the comparison as data, and with ?pictures=1 the missing pictures made first.
// The route is run on its own router; the pictures themselves (FFmpeg): seen-pictures.test.js.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerSeen } from '../src/web/api-seen.js';
import { makePictures } from '../src/content/seen-pictures.js';
import { addVideo, packageOf, dayOf } from './seen-seed.mjs';

const SAME = 'ye setting abhi band karo';

function routeOf(db, extra = {}) {
  const routes = [];
  registerSeen({ get: (pattern, handler) => routes.push({ pattern, handler }) }, { db, ...extra });
  assert.deepEqual(routes.map((r) => r.pattern), ['/api/content/:id/seen'], 'one read-only route');
  return routes[0].handler;
}

async function ask(handler, id, query = '') {
  let body = '';
  const res = { writeHead: () => {}, setHeader: () => {}, end: (text) => { body = String(text); } };
  await handler({ headers: {} }, res, { id }, new URL(`http://app.test/api/content/${id}/seen${query}`));
  return JSON.parse(body).data;
}

function seeded(name) {
  const db = freshDb(name);
  addVideo(db, `${name}-old`, { posted: dayOf(12), pkg: packageOf({ first: SAME }) });
  addVideo(db, `${name}-me`, { pkg: packageOf({ first: SAME, line: 'Something else' }) });
  return db;
}

test('the plain ask answers at once and makes no picture', async () => {
  const db = seeded('plain');
  let made = 0;
  const out = await ask(routeOf(db, { makePicture: async () => { made += 1; } }), 'plain-me');
  assert.equal(out.findings[0].here.picture.state, 'later');
  assert.equal(made, 0);
});

test('?pictures=1 makes each missing picture once and answers with its address; a later ask makes none', async () => {
  const db = seeded('pics');
  let made = 0;
  const handler = routeOf(db, { makePicture: async ({ file }) => { made += 1; fs.mkdirSync(file.slice(0, file.lastIndexOf(process.platform === 'win32' ? '\\' : '/')), { recursive: true }); fs.writeFileSync(file, 'jpg'); } });
  const first = await ask(handler, 'pics-me', '?pictures=1');
  assert.equal(made, 2);
  assert.match(first.findings[0].here.picture.url, /^\/files\/media\/pics-me\/rnd_pics-me\/seen\/0\.jpg$/);
  assert.match(first.findings[0].there.picture.url, /^\/files\/media\/pics-old\/rnd_pics-old\/seen\/0\.jpg$/);
  await ask(handler, 'pics-me', '?pictures=1');
  await ask(handler, 'pics-me');
  assert.equal(made, 2);
});

test('a picture that cannot be made is said so, and the rest of the answer stays', async () => {
  const db = seeded('fail');
  const warned = [];
  const out = await ask(routeOf(db, { makePicture: async () => { throw new Error('no frame'); }, log: { warn: (m) => warned.push(m) } }), 'fail-me', '?pictures=1');
  assert.equal(out.findings[0].here.picture.state, 'failed');
  assert.equal(out.findings[0].there.picture.state, 'failed');
  assert.equal(warned.length, 2);
});

test('the answer never holds a file path of this computer', async () => {
  const db = seeded('leak');
  const out = JSON.stringify(await ask(routeOf(db), 'leak-me'));
  assert.doesNotMatch(out, /[A-Z]:\\\\|final\.mp4|video_path/);
});

test('at most two pictures are made at a time, and at most ten in all', async () => {
  let running = 0;
  let most = 0;
  let made = 0;
  const make = async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    made += 1;
  };
  const failed = await makePictures(Array.from({ length: 13 }, (_, i) => ({ file: `f${i % 12}` })), { make });
  assert.deepEqual([most, made, failed.size], [2, 10, 0]);
});

test('a second ask while the pictures are being made waits for the same work', async () => {
  const jobs = Array.from({ length: 4 }, (_, i) => ({ file: `twice${i}` }));
  let made = 0;
  const make = async ({ file }) => {
    made += 1;
    await new Promise((r) => { setTimeout(r, 5); });
    if (file === 'twice1') throw new Error('no picture');
  };
  const log = { warn: () => {} };
  const both = await Promise.all([makePictures(jobs, { make, log }), makePictures(jobs, { make, log })]);
  assert.equal(made, 4, 'each picture once');
  assert.deepEqual(both.map((failed) => [...failed]), [['twice1'], ['twice1']], 'both are told what could not be made');
  await makePictures([{ file: 'twice1' }], { make, log });
  assert.equal(made, 5, 'asked again later, it is tried again');
});

test('it is in the server', () => {
  const server = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /registerSeen\(router, ctx\)/);
});
