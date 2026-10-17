// The post page's new routes (17 Oct): the value check and the cover-photo flag in a post's details, another hook on
// the cover, and real photos from Wikimedia Commons (search with copies saved here, then one on the cover with its
// credit). Wikimedia is SIMULATED (fetch is mocked): no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { enqueue } from '../src/jobs/queue.js';
import { createImagePost, getImagePost } from '../src/imageposts/store.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]), Buffer.alloc(200, 0xaa)]);
const FILE = 'File:Tesla roadster 2020 prototype.jpg';
const page = {
  index: 1, title: FILE,
  imageinfo: [{
    url: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Tesla_roadster_2020_prototype.jpg', thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3f/x/330px-x.jpg',
    width: 2739, height: 1563, mime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Tesla_roadster_2020_prototype.jpg',
    extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Smnt">Smnt</a>' }, NonFree: { value: '' }, Restrictions: { value: '' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' }, ImageDescription: { value: 'Tesla Roadster 2020 prototype' } },
  }],
};

function fakeWikimedia(t) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = new URL(String(url));
    calls.push(u.hostname);
    if (u.hostname === 'commons.wikimedia.org') return Response.json({ query: { pages: [page] } });
    if (u.hostname === 'upload.wikimedia.org') return new Response(JPEG, { headers: { 'content-type': 'image/jpeg', 'content-length': String(JPEG.length) } });
    return new Response('no', { status: 404 });
  });
  return calls;
}

function setup() {
  const db = freshDb();
  const settings = settingsFor(db);
  const routes = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => routes.set(`${m.toUpperCase()} ${p}`, h)]));
  registerImagePosts(router, { db, getSettings: () => settings, quickTunnel: null });
  const call = async (key, params = {}, { body = null, query = '' } = {}) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { headers: {} });
    const res = { writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); }, setHeader() {} };
    await routes.get(key)(req, res, params, new URL(`http://127.0.0.1/x${query}`));
    return res;
  };
  const post = (spec, state = 'review') => {
    const p = createImagePost(db, { kind: spec.kind, title: spec.title, origin: 'manual', template: spec.template });
    db.run('UPDATE image_posts SET spec_json = ?, state = ? WHERE id = ?', JSON.stringify(spec), state, p.id);
    return p.id;
  };
  return { db, call, post };
}

test('a post\'s details carry its value check and whether its cover can show a photo; another hook goes on the cover', async () => {
  const { db, call, post } = setup();
  const id = post({ ...TEMPLATE_SAMPLES.breaking, hookOptions: ['Aapko bhi *jhoothi tip* mili?'] });
  const detail = await call('GET /api/image-posts/:id', { id });
  assert.equal(detail.body.data.coverPhoto, true);
  assert.ok(detail.body.data.value.total >= 5);
  assert.ok(detail.body.data.value.items.every((i) => typeof i.label === 'string'));
  const chat = await call('GET /api/image-posts/:id', { id: post(TEMPLATE_SAMPLES.chat) });
  assert.equal(chat.body.data.coverPhoto, false);

  const swapped = await call('POST /api/image-posts/:id/hook', { id }, { body: { hook: 'Aapko bhi *jhoothi tip* mili?' } });
  assert.equal(swapped.status, 202);
  assert.equal(getImagePost(db, id).spec.slides[0].hook, 'Aapko bhi *jhoothi tip* mili?');
  await assert.rejects(call('POST /api/image-posts/:id/hook', { id }, { body: { hook: 'Aapko bhi *jhoothi tip* mili?' } }), /still being made/, 'one change at a time');
  db.close();
});

test('real photos: a search shows copies saved here (never a path or a remote link); a picked one goes on the cover with its credit', async (t) => {
  const calls = fakeWikimedia(t);
  const { db, call, post } = setup();
  const id = post(TEMPLATE_SAMPLES.breaking);
  const found = await call('POST /api/image-posts/:id/photos/search', { id }, { body: { q: 'Tesla Roadster' } });
  assert.equal(found.body.data.query, 'Tesla Roadster');
  const [r] = found.body.data.results;
  assert.equal(r.title, FILE);
  assert.equal(r.credit, 'Photo: Smnt, CC BY-SA 4.0 · Wikimedia Commons');
  assert.match(r.thumb, /^\/files\/media\/photo-search\/[0-9a-f]{64}\.jpg$/);
  assert.equal('thumbFile' in r || 'thumbUrl' in r, false, 'no path on this PC, no remote link for the browser to load');

  const added = await call('POST /api/image-posts/:id/photos', { id }, { body: { title: FILE, use: 'cover' } });
  assert.equal(added.status, 202);
  const cover = getImagePost(db, id).spec.slides[0];
  assert.equal(cover.photo.credit, 'Photo: Smnt, CC BY-SA 4.0 · Wikimedia Commons');
  const asset = db.get('SELECT kind, origin, license, usage_rights FROM assets WHERE id = ?', cover.photo.assetId);
  assert.deepEqual({ ...asset }, { kind: 'image', origin: 'wikimedia', license: 'CC BY-SA 4.0', usage_rights: 'cc' });
  assert.ok(calls.every((h) => h.endsWith('wikimedia.org')));
  await assert.rejects(call('POST /api/image-posts/:id/photos', { id: post(TEMPLATE_SAMPLES.chat) }, { body: { title: 'http://evil.example/x.jpg', use: 'cover' } }), /title/);

  // the same search again within 10 minutes is answered from what was found then (Wikimedia is not asked again)
  const before = calls.length;
  await call('POST /api/image-posts/:id/photos/search', { id }, { body: { q: 'tesla roadster' } });
  assert.equal(calls.length, before);
  db.close();
});

test('a photo the post cannot take is refused BEFORE anything is downloaded (live post, no room, a cover without a photo)', async (t) => {
  const calls = fakeWikimedia(t);
  const { db, call, post } = setup();
  const live = post(TEMPLATE_SAMPLES.breaking, 'published');
  await assert.rejects(call('POST /api/image-posts/:id/photos', { id: live }, { body: { title: FILE, use: 'cover' } }), /already published/);
  const chat = post(TEMPLATE_SAMPLES.chat);
  await assert.rejects(call('POST /api/image-posts/:id/photos', { id: chat }, { body: { title: FILE, use: 'cover' } }), /chat cover has no place for a photo/);
  const sample = TEMPLATE_SAMPLES.breaking;
  const full = post({ ...sample, slides: [sample.slides[0], ...Array.from({ length: 7 }, () => sample.slides[1]), sample.slides.at(-1)] });
  await assert.rejects(call('POST /api/image-posts/:id/photos', { id: full }, { body: { title: FILE, use: 'slide' } }), /already has 9 slides/);
  await assert.rejects(call('POST /api/image-posts/:id/photos', { id: 'ip_nothere' }, { body: { title: FILE, use: 'cover' } }), /not found/i);
  assert.equal(calls.length, 0, 'nothing was downloaded');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM assets WHERE origin = 'wikimedia'").n, 0, 'no photo left behind');
  db.close();
});

test('a drawing that starts while the photo downloads wins, and the photo it brought is not left behind', async (t) => {
  const { db, call, post } = setup();
  const id = post(TEMPLATE_SAMPLES.breaking);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const filesBefore = fs.readdirSync(paths.uploads).length;
  t.mock.method(globalThis, 'fetch', async (url) => {
    const u = new URL(String(url));
    if (u.hostname === 'commons.wikimedia.org') return Response.json({ query: { pages: [page] } });
    // meanwhile he pressed another edit: the slides are being drawn again
    enqueue(db, { type: 'imagepost.make', payload: { postId: id, rewrite: false }, idempotencyKey: `imagepost-make:${id}`, allowRepeat: true, maxAttempts: 1 });
    return new Response(JPEG, { headers: { 'content-type': 'image/jpeg', 'content-length': String(JPEG.length) } });
  });
  await assert.rejects(call('POST /api/image-posts/:id/photos', { id }, { body: { title: FILE, use: 'cover' } }), /being drawn right now/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM assets WHERE origin = 'wikimedia'").n, 0);
  assert.equal(fs.readdirSync(paths.uploads).length, filesBefore, 'its file is gone too');
  assert.equal(getImagePost(db, id).spec.slides[0].photo, undefined, 'the post is as it was');
  db.close();
});
