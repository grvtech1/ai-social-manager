// After he deleted a film (Settings, "Old files and disk room") every reader of it says so, with the day, instead of
// "missing"; and the two routes. Throw-away folders only.
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem, listContent, verifyIntegrity } from '../src/content/store.js';
import { assertReelFile } from '../src/content/finished-reel.js';
import { pictureSlot } from '../src/content/seen-pictures.js';
import { queueEditorDelivery } from '../src/content/editor-delivery.js';
import { renderEditorRange } from '../src/content/editor-preview.js';
import { listMyVideos } from '../src/analytics/my-videos.js';
import { criticChecks } from '../src/critic/index.js';
import { sourceForCover } from '../src/media/cover-choice.js';
import { filmDeletedAt, MARKER } from '../src/media/film-gone.js';
import { deleteFilms } from '../src/ops/films.js';
import { exportPackage } from '../src/publishing/export.js';
import { recordManualPost, schedulePublishing } from '../src/publishing/publisher.js';
import { renderChecks } from '../src/qc/checks.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { registerContent } from '../src/web/api-content.js';
import { enqueueFbVersion } from '../src/web/api-fb-version.js';
import { registerFilms } from '../src/web/api-films.js';
import { listExtras } from '../src/web/content-list.js';
import { jobDetail } from '../src/web/engine-reels-support.js';
import { createRouter, fail } from '../src/web/http.js';
import { phoneBlockEntry } from '../src/web/phone.js';
import { ago, posted } from './free-space-seed.mjs';

const LINE = /The video file was deleted from this computer on \d{1,2} \w{3,4} \d{4}\./;
const LINK = 'https://www.youtube.com/watch?v=madeUp01';

/** A real approved video, recorded as posted 20 days ago; `drop()` deletes its film by the same press as the page. */
async function realPosted(db) {
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: getIdea('token-basics').title, series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const { renderId, video } = await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { versionId: version.id, acknowledged: ['disclosure.ai'], reviewer: 'owner' });
  recordManualPost(db, item.id, { platform: 'youtube', url: LINK }, null);
  db.run('UPDATE posts SET published_at = ? WHERE content_id = ?', ago(20), item.id);
  db.run("UPDATE content_items SET target_platforms_json = '[\"youtube\"]' WHERE id = ?", item.id);
  const render = () => db.get('SELECT * FROM renders WHERE id = ?', renderId);
  const drop = () => assert.equal(deleteFilms(db, { ids: [item.id] }).files, 1);
  return { item, version, renderId, video, render, drop, settings };
}

async function call(router, method, url, body, viaPhone = false) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { viaPhone, headers: {} });
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

test('approve, export, publish and a kept finished reel refuse with the day, not "missing"', async () => {
  const db = freshDb();
  const p = await realPosted(db);
  p.drop();
  await assert.rejects(verifyIntegrity(db, p.version.id, p.render()), LINE);
  await assert.rejects(exportPackage({ db, settings: p.settings, contentId: p.item.id }), LINE);
  const open = { ...p.settings, publishing: { ...p.settings.publishing, mode: 'publish_approved' } };
  assert.throws(() => schedulePublishing(db, open, p.item.id, { platforms: ['instagram'] }), LINE);
  assert.equal(db.all('SELECT * FROM posts WHERE platform = ?', 'instagram').length, 0);
  assert.throws(() => assertReelFile(p.render()), LINE);
});

test('the checks, the cover maker and the Facebook version say the same line', async () => {
  const db = freshDb();
  const p = await realPosted(db);
  p.drop();
  const [present] = await renderChecks(p.render(), { settings: p.settings });
  assert.equal(present.id, 'video.present');
  assert.match(present.detail, LINE);
  const [critic] = await criticChecks({ render: p.render() });
  assert.match(critic.detail, LINE);
  assert.throws(() => sourceForCover(db, p.render()), LINE);
  db.run('UPDATE renders SET duration_s = 120 WHERE id = ?', p.renderId);
  assert.throws(() => enqueueFbVersion(db, p.item.id), LINE);
  assert.equal(db.all("SELECT * FROM jobs WHERE type = 'content.fb_version'").length, 0);
});

test('a sample of the finished video, another shape of it and the reel maker say it too, and give no address', async () => {
  const db = freshDb();
  const p = await realPosted(db);
  const version = p.render().version_id;
  const row = { id: 'job_1', type: 'reels.engine_master', status: 'succeeded', payload_json: JSON.stringify({ mode: 'full' }), result_json: JSON.stringify({ contentId: p.item.id, renderId: p.renderId }) };
  assert.equal(typeof jobDetail(db, row).result.videoUrl, 'string', 'while the file is there');
  p.drop();
  await assert.rejects(renderEditorRange({ db, contentId: p.item.id, versionId: version, from: 0, to: 1 }), LINE);
  assert.throws(() => queueEditorDelivery(db, p.item.id, { aspectRatio: '1:1', versionId: version, renderId: p.renderId }), LINE);
  const { result } = jobDetail(db, row);
  assert.deepEqual([result.renderId, result.videoUrl], [p.renderId, undefined]);
});

test('a film that went some other way is still "missing": nothing says he deleted it', async () => {
  const db = freshDb();
  const p = await realPosted(db);
  fs.unlinkSync(p.video);
  assert.equal(filmDeletedAt(p.render()), null);
  await assert.rejects(verifyIntegrity(db, p.version.id, p.render()), /The rendered video file is missing/);
  fs.writeFileSync(path.join(p.render().dir, MARKER), 'not json');
  assert.equal(filmDeletedAt(p.render()), null);
});

test('the video page: no player address, the day and where to watch it', async () => {
  const db = freshDb();
  const p = await realPosted(db);
  const router = createRouter();
  registerContent(router, { db, getSettings: () => p.settings, secrets: { has: () => false } });
  const before = (await call(router, 'GET', `/api/content/${p.item.id}`)).body.data;
  assert.match(before.urls.video, /^\/files\/media\//);
  assert.equal(before.filmDeleted, null);
  p.drop();
  for (const viaPhone of [false, true]) {
    const after = (await call(router, 'GET', `/api/content/${p.item.id}`, undefined, viaPhone)).body.data;
    assert.equal(after.urls.video, null, 'no broken player');
    assert.equal(after.filmDeleted.at.slice(0, 10), ago(0).slice(0, 10));
    assert.deepEqual(after.filmDeleted.links, [{ platform: 'youtube', url: LINK }]);
  }
});

test('My videos, both lists, carry the day and the links; no address of a film that is gone', async () => {
  const db = freshDb();
  const p = await realPosted(db);
  const [before] = listExtras(db, listContent(db), paths.data);
  assert.equal(Object.hasOwn(before, 'filmDeleted'), false, 'a row says nothing until there is something to say');
  p.drop();
  const [row] = listExtras(db, listContent(db), paths.data);
  assert.equal(row.filmDeleted.at.slice(0, 10), ago(0).slice(0, 10));
  assert.equal(row.filmDeleted.links[0].url, LINK);
  const dir = path.join(paths.data, 'my-videos-empty');
  fs.mkdirSync(dir, { recursive: true });
  const [card] = await listMyVideos(db, { dir, toUrl: (f) => `/files/${path.basename(f)}` });
  assert.equal(card.videoUrl, null);
  assert.equal(card.coverUrl, null, 'this made-up video has no cover');
  assert.equal(card.filmDeletedAt.slice(0, 10), ago(0).slice(0, 10));
});

test('a repeat finding keeps the small picture it already has', () => {
  const db = freshDb();
  const p = posted(db);
  const kept = path.join(p.render.dir, 'seen', '1000.jpg');
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  fs.writeFileSync(kept, 'jpg');
  deleteFilms(db, { ids: [p.id] });
  const render = db.get('SELECT * FROM renders WHERE id = ?', p.render.id);
  assert.equal(pictureSlot(render, 1).picture.state, 'ready');
  assert.equal(pictureSlot(render, 2).picture.state, 'gone');
});

test('the list route: rows with app addresses only, no folder of the disk', async () => {
  const db = freshDb();
  const p = posted(db);
  const router = createRouter();
  registerFilms(router, { db });
  const reply = await call(router, 'GET', '/api/films');
  assert.equal(reply.status, 200);
  assert.equal(reply.body.data.rows[0].id, p.id);
  assert.match(reply.body.data.rows[0].coverUrl, /^\/files\/media\/.+\/cover\.png$/);
  assert.equal(JSON.stringify(reply.body).includes(JSON.stringify(paths.data).slice(1, -1)), false);
});

test('the delete route: a wrong body deletes nothing; a paired phone may ask', async () => {
  const db = freshDb();
  const p = posted(db);
  const router = createRouter();
  registerFilms(router, { db });
  for (const body of [{}, { ids: [] , what: 'films' }, { ids: p.id, what: 'films' }, { ids: [p.id] }, { ids: [p.id], what: 'all', files: 1 }, { ids: [1], what: 'films', files: 1 }, { ids: [p.id], what: 'films' }, { ids: [p.id], what: 'films', files: 0 }]) {
    assert.equal((await call(router, 'POST', '/api/films/delete', body)).status, 422, JSON.stringify(body));
  }
  assert.equal(fs.existsSync(p.render.video), true);
  for (const [method, url] of [['GET', '/api/films'], ['POST', '/api/films/delete']]) assert.equal(phoneBlockEntry(method, url) ?? null, null, url);
  const reply = await call(router, 'POST', '/api/films/delete', { ids: [p.id], what: 'films', files: 1 }, true);
  assert.deepEqual([reply.status, reply.body.data.videos], [200, 1]);
  assert.equal(fs.existsSync(p.render.video), false);
});

test('nothing but that route can delete a film: no job, routine, Telegram command or AI tool imports it', () => {
  const src = path.resolve(import.meta.dirname, '..', 'src');
  const users = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js'))
    .filter((f) => /ops\/films\.js'|from '\.\/films\.js'/.test(fs.readFileSync(path.join(src, f), 'utf8'))).map((f) => f.replaceAll('\\', '/'));
  assert.deepEqual(users, ['web/api-films.js']);
});
