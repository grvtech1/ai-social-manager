// The cover of a Reel and the pictures of a carousel, given to Instagram through unpublished photos on his own Facebook Page
// instead of a temporary link. Any trouble with that falls back to the temporary link; the photos are deleted afterwards, and
// nothing else ever is. Nothing contacts Meta.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LINK, PAGE_TOKEN, approveWithNewCover, connectDirect, countingTunnel, directPost, meta, named, publishNow, resetMeta, saveRaw, secrets, sessionOf } from './instagram-direct-world.js';
import { freshDb, settingsFor } from './helpers.js';

const { cancelPost, schedulePublishing } = await import('../src/publishing/publisher.js');
const { publishImagePostInstagram } = await import('../src/imageposts/jobs.js');
const { getImagePost, setIgState } = await import('../src/imageposts/store.js');
const { setFacebookSwitch } = await import('../src/publishing/facebook-switch.js');
const { addApprovedPost } = await import('./fb-post-helpers.js');

const TODAY = { scopes: ['pages_read_engagement', 'pages_manage_posts'] };      // a Page token of before: no Instagram permissions
const NOT_FETCHED = { http: 400, json: { error: { message: 'The media could not be fetched from this URI', code: 9004, error_subcode: 2207052 } } };
const PAGE_PICTURE = /^https:\/\/pictures\.example\/\d+\.jpg$/;

/** The start of a JPEG file that says its size (all the app reads of it here). */
function jpeg(width, height) {
  const b = Buffer.alloc(64);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8]);
  b.writeUInt16BE(height, 7);
  b.writeUInt16BE(width, 9);
  return b;
}

/** A Reel with a cover he chose (1080x1920), its post waiting. */
async function coverPost(name, account) {
  const ctx = await directPost(name, { account });
  cancelPost(ctx.db, ctx.postId);
  await approveWithNewCover(ctx);
  const { cover_path: cover } = ctx.db.get('SELECT cover_path FROM renders WHERE id = ?', ctx.approval.render_id);
  fs.writeFileSync(cover.replace(/\.png$/, '.upload.jpg'), jpeg(1080, 1920));
  [ctx.postId] = schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: ['instagram'] });
  return ctx;
}
const covers = (host) => named(`${host}.create`).map((c) => c.body.cover_url);
const allDeleted = () => assert.deepEqual(meta.photos.deleted, meta.photos.made, 'every photo made here is deleted, and nothing else');

test('Reel, direct: the cover is an unpublished photo of the Page, deleted afterwards; no temporary link at all', async () => {
  const ctx = await coverPost('cover-page');
  const { result, error } = await publishNow(ctx);
  assert.equal(error, undefined, error?.message);
  assert.equal(result.state, 'published');
  assert.equal(covers('fb').length, 1);
  assert.match(covers('fb')[0], PAGE_PICTURE, 'the largest size');
  assert.equal(named('fb.photo')[0].user, '111');
  assert.equal(named('fb.images')[0].token, PAGE_TOKEN);
  assert.equal(ctx.tunnel.opened, 0);
  assert.equal(meta.photos.made.length, 1);
  allDeleted();
  const order = meta.calls.map((c) => c.name);
  assert.ok(order.indexOf('fb.delete') > order.indexOf('fb.publish'), 'deleted only once the Reel is out');
});

test('Reel, today\'s way with a Page token of before: the cover needs no temporary link of its own', async () => {
  const ctx = await coverPost('cover-page-today', TODAY);
  await publishNow(ctx);
  assert.match(covers('ig').at(-1), PAGE_PICTURE);
  assert.equal(ctx.tunnel.opened, 1, 'only the video');
  assert.deepEqual(named('fb.create'), []);
  allDeleted();
});

const NO_PAGE_PICTURE = {
  'Facebook refuses the photo': () => { meta.photos.answer = { http: 400, json: { error: { message: 'no', code: 200 } } }; },
  'its address cannot be read': () => { meta.photos.sizeFails = { http: 400, json: { error: { message: 'no', code: 100 } } }; },
  'the copy came back smaller': () => { meta.photos.size = [960, 1706]; },
  'the address is not a secure one': () => { meta.photos.address = 'http://pictures.example/x.jpg'; },
};
for (const [what, trouble] of Object.entries(NO_PAGE_PICTURE)) {
  test(`Reel: ${what}: the cover goes through the temporary link as before, and the Reel still goes direct`, async () => {
    const ctx = await coverPost('cover-page-trouble');
    trouble();
    const { result } = await publishNow(ctx);
    assert.equal(result.state, 'published');
    assert.ok(covers('fb')[0].startsWith(`${LINK}/share/`), covers('fb')[0]);
    assert.deepEqual([ctx.tunnel.opened, ctx.tunnel.open], [1, 0]);
    allDeleted();
  });
}

test('Reel: "Post to Facebook" is off: nothing is put on the Page', async () => {
  const ctx = await coverPost('cover-page-off');
  setFacebookSwitch(ctx.db, false);
  await publishNow(ctx);
  assert.deepEqual(named('fb.photo'), []);
  assert.ok(covers('fb')[0].startsWith(LINK));
});

test('Reel: Instagram cannot fetch the Page\'s photo: once more the direct way with the temporary link for the cover', async () => {
  const ctx = await coverPost('cover-page-not-fetched');
  meta.fb.create = (body) => (PAGE_PICTURE.test(body.cover_url) ? NOT_FETCHED : null);
  const { result } = await publishNow(ctx);
  assert.equal(result.state, 'published');
  assert.equal(covers('fb').length, 2);
  assert.ok(covers('fb')[1].startsWith(LINK));
  assert.deepEqual([named('fb.publish').length, named('ig.publish').length], [1, 0]);
  allDeleted();
});

test('Reel: after a container ERROR the Page\'s photo is not used again', async () => {
  const ctx = await coverPost('cover-page-error', TODAY);
  meta.ig.create = (body) => { if (!body.video_url) return { http: 400, json: { error: { message: 'The parameter video_url is required', code: 100 } } }; meta.ig.status = PAGE_PICTURE.test(body.cover_url) ? 'ERROR' : 'FINISHED'; return null; };
  const { result } = await publishNow(ctx);
  assert.equal(result.state, 'published');
  assert.ok(covers('ig').at(-1).startsWith(LINK));
  assert.equal(named('ig.publish').length, 1);

  const direct = await coverPost('cover-page-direct-error');
  meta.fb.status = 'ERROR';
  assert.equal((await publishNow(direct)).result.state, 'published');
  assert.ok(covers('ig').every((c) => c.startsWith(LINK)));
});

test('Reel: a saved direct container has its cover already: no photo and no link for it', async () => {
  const ctx = await coverPost('cover-page-resume');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'c1', route: 'direct', uploaded: true, createdAt: new Date().toISOString() }));
  await publishNow(ctx);
  assert.deepEqual([named('fb.photo').length, ctx.tunnel.opened, named('fb.publish').length], [0, 0, 1]);
});

test('Reel: a photo that cannot be deleted never fails the publish', async () => {
  const ctx = await coverPost('cover-page-delete');
  meta.photos.deleteFails = true;
  assert.equal((await publishNow(ctx)).result.state, 'published');
  assert.ok(ctx.logs.some((l) => /could not be deleted/.test(l)), ctx.logs.join('\n'));
  assert.ok(sessionOf(ctx).mediaId);
});

/** An approved carousel of 4 pictures (1080x1350), both accounts connected. */
async function carousel(name, account = TODAY) {
  resetMeta();
  meta.photos.size = [1080, 1350];
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectDirect(db, account);
  const { id } = await addApprovedPost(db, { jpg: () => jpeg(1080, 1350) });
  const tunnel = countingTunnel();
  const publish = () => publishImagePostInstagram({ db, secrets, settings, postId: id, origin: null, tunnel, wait: async () => {} }).then((result) => ({ result }), (error) => ({ error }));
  return { db, id, tunnel, publish, post: () => getImagePost(db, id) };
}
const pictures = () => named('ig.create').map((c) => c.body.image_url).filter(Boolean);

test('carousel: every picture is an unpublished photo of the Page, deleted afterwards; no temporary link', async () => {
  const w = await carousel('carousel-page');
  const { error } = await w.publish();
  assert.equal(error, undefined, error?.message);
  assert.equal(pictures().length, 4);
  assert.ok(pictures().every((u) => PAGE_PICTURE.test(u)));
  assert.equal(w.tunnel.opened, 0);
  assert.equal(named('ig.publish').length, 1);
  assert.equal(meta.photos.made.length, 4);
  allDeleted();
});

test('carousel: one smaller copy, or no Page connected: all pictures go through the temporary link', async () => {
  const small = await carousel('carousel-small');
  meta.photos.size = [960, 1200];
  assert.equal((await small.publish()).error, undefined);
  assert.ok(pictures().every((u) => u.startsWith(LINK)));
  allDeleted();

  const none = await carousel('carousel-no-page', { status: 'disconnected' });
  assert.equal((await none.publish()).error, undefined);
  assert.deepEqual(named('fb.photo'), []);
  assert.deepEqual([none.tunnel.opened, none.tunnel.open], [1, 0]);
});

test('carousel: Instagram cannot fetch a picture from the Page: the rest goes through the temporary link, one carousel', async () => {
  const w = await carousel('carousel-not-fetched');
  meta.ig.create = (body) => (body.image_url && body.image_url.endsWith('/9002.jpg') ? NOT_FETCHED : null);
  const { error } = await w.publish();
  assert.equal(error, undefined, error?.message);
  assert.deepEqual(pictures().map((u) => (u.startsWith(LINK) ? 'link' : 'page')), ['page', 'page', 'page', 'link', 'link'], 'the two that were taken are kept');
  assert.equal(named('ig.publish').length, 1);
  allDeleted();
});

test('carousel: a picture Instagram could not take from the Page (ERROR): all are given again through the temporary link', async () => {
  const w = await carousel('carousel-item-error');
  meta.ig.create = (body) => { if (body.image_url) meta.ig.status = PAGE_PICTURE.test(body.image_url) ? 'ERROR' : 'FINISHED'; return null; };
  const { error } = await w.publish();
  assert.equal(error, undefined, error?.message);
  assert.deepEqual(pictures().slice(4).map((u) => u.startsWith(LINK)), [true, true, true, true]);
  assert.equal(w.post().igState.items.length, 4);
  assert.equal(named('ig.publish').length, 1);
});

test('NEVER twice: once the carousel exists, a failure never starts the pictures again', async () => {
  for (const state of [{ items: ['a', 'b', 'c', 'd'], carouselId: 'car1' }, { items: ['a', 'b', 'c', 'd'], carouselId: 'car1', sendingAt: new Date().toISOString() }]) {
    const w = await carousel('carousel-made');
    setIgState(w.db, w.id, state);
    meta.ig.status = 'ERROR';
    const { error } = await w.publish();
    assert.ok(error.details.containerFailed);
    assert.deepEqual([named('ig.create').length, named('ig.publish').length, w.tunnel.opened], [0, 0, 0]);
    assert.equal(w.post().igState.carouselId, 'car1');
  }
});

test('carousel: pictures Instagram already has are not put on the Page again', async () => {
  const w = await carousel('carousel-resume');
  setIgState(w.db, w.id, { items: ['a', 'b', 'c'] });
  assert.equal((await w.publish()).error, undefined);
  assert.equal(meta.photos.made.length, 1);
  assert.equal(pictures().length, 1);
});

// --- photos an earlier run could not take away -------------------------------------------------------------------------------------

const { picturesOnPage } = await import('../src/publishing/page-picture.js');
const picture = (db) => { const { dir } = db.get('SELECT dir FROM renders LIMIT 1'); const file = `${dir}/leftover.jpg`; fs.writeFileSync(file, jpeg(1080, 1920)); return file; };
/** The same module as after a restart of the app: it remembers nothing but what is stored. */
let starts = 0;
const restarted = async () => (await import(`../src/publishing/page-picture.js?start=${starts += 1}`)).picturesOnPage;

test('a photo that could not be deleted is deleted at the next run, once, and nothing else is', async () => {
  const ctx = await coverPost('leftover-delete');
  meta.photos.deleteFails = true;
  await publishNow(ctx);
  assert.deepEqual([meta.photos.made, meta.photos.deleted], [['9000'], []]);
  meta.photos.deleteFails = false;
  const args = { db: ctx.db, secrets, settings: ctx.settings, files: [picture(ctx.db)] };
  await (await picturesOnPage(args)).release();
  assert.deepEqual(meta.photos.deleted, ['9000', '9001']);
  await (await picturesOnPage(args)).release();
  assert.deepEqual(meta.photos.deleted, ['9000', '9001', '9002'], 'a deleted one is forgotten');
});

test('the app stopped while its photo was on the Page: the next start deletes it; a photo still in use is left alone', async () => {
  const ctx = await coverPost('leftover-crash');
  const args = { db: ctx.db, secrets, settings: ctx.settings, files: [picture(ctx.db)] };
  const running = await picturesOnPage(args);
  const other = await picturesOnPage(args);
  assert.deepEqual(meta.photos.deleted, [], 'another publish still needs the first one');
  await other.release();
  const afterCrash = await restarted();
  const next = await afterCrash(args);
  assert.deepEqual(meta.photos.deleted, ['9001', '9000']);
  await next.release();
  await running.release();
  assert.ok(meta.photos.deleted.every((id) => meta.photos.made.includes(id)));
});

test('a leftover photo that is gone already is forgotten; one made on another Page is not asked of this one', async () => {
  const ctx = await coverPost('leftover-gone');
  const args = { db: ctx.db, secrets, settings: ctx.settings, files: [picture(ctx.db)] };
  await picturesOnPage(args);
  meta.photos.gone = [...meta.photos.made];
  await (await (await restarted())(args)).release();
  const asked = named('fb.delete').length;
  meta.photos.gone = [];
  await (await (await restarted())(args)).release();
  assert.equal(named('fb.delete').length, asked + 1, 'only the new one');

  await picturesOnPage(args);
  const elsewhere = { getJson: async (k) => (k === 'facebook_tokens' ? { page_token: 'fb-token', page_id: '222' } : secrets.getJson(k)) };
  const before = meta.photos.deleted.length;
  await (await (await restarted())({ ...args, secrets: elsewhere })).release();
  assert.equal(meta.photos.deleted.length, before + 1);
});

test('leftovers that always fail do not keep the others from their turn; one Facebook still shows is not called deleted', async () => {
  const ctx = await coverPost('leftover-stuck');
  const args = { db: ctx.db, secrets, settings: ctx.settings, files: Array(12).fill(picture(ctx.db)) };
  const first = await picturesOnPage(args);
  meta.photos.stuck = meta.photos.made.slice(0, 10);
  assert.equal(first.urls.length, 12);
  const one = { ...args, files: [args.files[0]] };
  await (await (await restarted())(one)).release();
  await (await (await restarted())(one)).release();
  assert.ok(['9010', '9011'].every((id) => meta.photos.deleted.includes(id)), meta.photos.deleted.join());
  meta.photos.stuck = [];
  await (await (await restarted())(one)).release();
  await (await (await restarted())(one)).release();
  assert.deepEqual([...meta.photos.deleted].sort(), [...meta.photos.made].sort(), 'the refused ones were remembered and are deleted later');
});
