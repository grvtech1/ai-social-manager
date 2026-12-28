// Post page edits that change the slides (17 Oct): another of the AI's hooks on the cover (the replaced one joins the
// others), a real photo on a Breaking News cover or as a slide of its own. Each goes back to his review and is drawn
// again by a queued job (no AI); a live post never changes. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { createImagePost, getImagePost, markPosted, updateSpec } from '../src/imageposts/store.js';
import { addPhoto, checkAddPhoto, duplicateSlide, moveSlide, removeCopy, swapHook, undoLast } from '../src/imageposts/edits.js';
import { saveDocument } from '../src/imageposts/save-document.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';

function postWith(db, spec, state = 'review') {
  const post = createImagePost(db, { kind: spec.kind, title: spec.title, origin: 'manual', template: spec.template });
  db.run('UPDATE image_posts SET spec_json = ?, state = ? WHERE id = ?', JSON.stringify(spec), state, post.id);
  return getImagePost(db, post.id);
}

function photoAsset(db, kind = 'image') {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.jpg`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]));
  db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at)
    VALUES (?, ?, ?, 'File:Tesla roadster 2020 prototype.jpg', 'x', 'wikimedia', 'CC BY-SA 4.0', 'Photo: Smnt, CC BY-SA 4.0 · Wikimedia Commons', 'cc', '', '["youtube","instagram"]', 0, 0, 0, NULL, ?)`, id, kind, file, nowIso());
  return id;
}

const queuedRedraws = (db, id) => db.all("SELECT payload_json FROM jobs WHERE type = 'imagepost.make' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?", id).map((j) => JSON.parse(j.payload_json));

test('another hook on the cover: the replaced one joins the others, the post goes back to review and is drawn again', () => {
  const db = freshDb();
  const sample = TEMPLATE_SAMPLES.chat;
  const own = sample.slides[0].hook;
  const post = postWith(db, { ...sample, hookOptions: ['Aap bhi ye *galti* karte ho?', 'Boss ko *2 line* ka jawab?'] }, 'approved');
  const { post: after, job } = swapHook(db, post.id, 'Aap bhi ye *galti* karte ho?');
  assert.equal(after.spec.slides[0].hook, 'Aap bhi ye *galti* karte ho?');
  assert.deepEqual(after.spec.hookOptions, [own, 'Boss ko *2 line* ka jawab?']);
  assert.equal(after.state, 'generating', 'an approved post needs his eyes again');
  assert.equal(after.approvedHash, null);
  assert.ok(job.id);
  assert.deepEqual(queuedRedraws(db, post.id), [{ postId: post.id, rewrite: false }]);
  assert.throws(() => swapHook(db, post.id, 'Boss ko *2 line* ka jawab?'), /still being made/, 'one change at a time');
  const other = postWith(db, { ...sample, hookOptions: ['Boss ko *2 line* ka jawab?'] });
  assert.throws(() => swapHook(db, other.id, 'Koi bhi naya hook'), /not one of this post's other hooks/);
  db.close();
});

test('a change whose redraw cannot be queued is not saved either: the post, its approval and the audit list stay as they were', () => {
  const db = freshDb();
  settingsFor(db, { imagePosts: { designTools: true } }); // the undo list is only kept with them on
  const own = { ...TEMPLATE_SAMPLES.breaking, hookOptions: ['Aapko bhi *jhoothi tip* mili?'] };
  const { id } = postWith(db, own);
  duplicateSlide(db, id, { index: 1 }); // a real version first: it gives the post its hash, an undo step and a copy to take back
  db.run("UPDATE jobs SET status = 'succeeded'");
  db.run("UPDATE image_posts SET state = 'approved', approved_hash = spec_hash WHERE id = ?", id);
  const assetId = photoAsset(db);
  const row = () => db.get('SELECT * FROM image_posts WHERE id = ?', id);
  const audits = () => db.get('SELECT COUNT(*) AS n FROM audit_log').n;
  const before = { row: row(), audits: audits() };
  const { specHash, spec } = getImagePost(db, id);
  const { slides, caption, hashtags } = spec;
  db.exec("CREATE TRIGGER no_job BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  for (const [name, change] of Object.entries({
    hook: () => swapHook(db, id, 'Aapko bhi *jhoothi tip* mili?'),
    photo: () => addPhoto(db, id, { assetId, credit: 'Photo: X, CC0', use: 'cover' }),
    copy: () => duplicateSlide(db, id, { index: 1 }),
    'copy taken back': () => removeCopy(db, id, { index: 2 }),
    undo: () => undoLast(db, id, { specHash }),
    'whole post': () => saveDocument(db, id, { expectedHash: specHash, slides: [{ ...slides[0], hook: 'Naya *hook* yahan' }, ...slides.slice(1)], caption, hashtags, takeBackApproval: true }),
  })) {
    assert.throws(change, /the disk is full/, name);
    assert.deepEqual({ row: row(), audits: audits() }, before, name);
  }
  db.exec('DROP TRIGGER no_job');
  assert.equal(db.tx(() => duplicateSlide(db, id, { index: 1 })).post.state, 'generating', 'it also works inside a transaction of the caller');
  assert.equal(queuedRedraws(db, id).length, 1);
  db.close();
});

/** The real routes of the posts, called without a server: call(route, id, body) -> { status, data }. */
function apiOf(db) {
  const routes = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => routes.set(`${m} ${p}`, h)]));
  registerImagePosts(router, { db, getSettings: () => settingsFor(db), quickTunnel: null });
  return async (route, id, body) => {
    const out = {};
    const res = { writeHead: (status) => { out.status = status; }, end: (text) => { out.data = JSON.parse(text).data; }, setHeader() {} };
    await routes.get(route)(Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: {} }), res, { id }, new URL('http://127.0.0.1/x'));
    return out;
  };
}

test('a new post whose first job cannot be queued is not made either', async () => {
  const db = freshDb();
  const call = apiOf(db);
  const count = () => ({ posts: db.get('SELECT COUNT(*) AS n FROM image_posts').n, audits: db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'imagepost.create'").n });
  db.exec("CREATE TRIGGER no_job BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  await assert.rejects(call('post /api/image-posts', undefined, { kind: 'work' }), /the disk is full/);
  assert.deepEqual(count(), { posts: 0, audits: 0 });
  db.exec('DROP TRIGGER no_job');
  const made = await call('post /api/image-posts', undefined, { kind: 'work' });
  assert.equal(made.status, 202);
  assert.deepEqual(queuedRedraws(db, made.data.post.id), [{ postId: made.data.post.id, rewrite: true, instructions: null }]);
  db.close();
});

test('new slide text and an added picture, over the API: with no redraw nothing is saved, and the picture he added before stays his', async () => {
  const db = freshDb();
  const call = apiOf(db);
  const { id } = postWith(db, TEMPLATE_SAMPLES.breaking);
  const { slides } = getImagePost(db, id).spec;
  const assetId = photoAsset(db);
  const changes = {
    'put /api/image-posts/:id/slides': { slides: [{ ...slides[0], hook: 'Naya *hook* yahan' }, ...slides.slice(1)] },
    'post /api/image-posts/:id/shots': { assetId, credit: 'Photo: X, CC0', after: 0 },
  };
  const all = () => ({ post: db.get('SELECT * FROM image_posts WHERE id = ?', id), audits: db.get('SELECT COUNT(*) AS n FROM audit_log').n, asset: db.get('SELECT * FROM assets WHERE id = ?', assetId), files: fs.readdirSync(paths.uploads).sort() });
  const before = all();
  db.exec("CREATE TRIGGER no_job BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  for (const [route, body] of Object.entries(changes)) {
    await assert.rejects(call(route, id, body), /the disk is full/, route);
    assert.deepEqual(all(), before, route);
  }
  db.exec('DROP TRIGGER no_job');
  for (const [route, body] of Object.entries(changes)) {
    const done = await call(route, id, body);
    assert.equal(done.status, 202, route);
    assert.equal(done.data.post.state, 'generating', route);
    assert.deepEqual(queuedRedraws(db, id), [{ postId: id, rewrite: false }], route);
    db.run("UPDATE jobs SET status = 'succeeded'");
    db.run("UPDATE image_posts SET state = 'review' WHERE id = ?", id);
  }
  db.close();
});

test('a post set aside (rejected, failed) never comes back to review through these edits', () => {
  const db = freshDb();
  for (const state of ['rejected', 'failed']) {
    const post = postWith(db, { ...TEMPLATE_SAMPLES.breaking, hookOptions: ['Aapko bhi *jhoothi tip* mili?'] }, state);
    assert.throws(() => swapHook(db, post.id, 'Aapko bhi *jhoothi tip* mili?'), /cannot change here/);
    assert.throws(() => addPhoto(db, post.id, { assetId: photoAsset(db), credit: 'Photo: X, CC0', use: 'cover' }), /cannot change here/);
    assert.equal(getImagePost(db, post.id).state, state);
  }
  db.close();
});

test('a live post never changes; a post without slides cannot be edited', () => {
  const db = freshDb();
  const post = postWith(db, { ...TEMPLATE_SAMPLES.chat, hookOptions: ['Aap bhi ye *galti* karte ho?'] }, 'approved');
  markPosted(db, post.id, { platform: 'facebook', url: 'https://www.facebook.com/1/posts/2' });
  assert.throws(() => swapHook(db, post.id, 'Aap bhi ye *galti* karte ho?'), /already published/);
  assert.throws(() => addPhoto(db, post.id, { assetId: photoAsset(db), credit: 'Photo: X, CC0', use: 'slide' }), /already published/);
  const empty = createImagePost(db, { kind: 'daily', title: 'Khaali', origin: 'manual', template: 'chat' });
  assert.throws(() => swapHook(db, empty.id, 'x'), /no slides yet/);
  db.close();
});

test('a real photo goes on a Breaking News cover with its credit; a cover that has no place for one says so', () => {
  const db = freshDb();
  const news = postWith(db, TEMPLATE_SAMPLES.breaking);
  const assetId = photoAsset(db);
  const { post } = addPhoto(db, news.id, { assetId, credit: ' Photo: Smnt, CC BY-SA 4.0 · Wikimedia Commons ', use: 'cover' });
  assert.deepEqual(post.spec.slides[0].photo, { assetId, credit: 'Photo: Smnt, CC BY-SA 4.0 · Wikimedia Commons' });
  assert.equal(post.spec.slides.length, TEMPLATE_SAMPLES.breaking.slides.length, 'no slide added');

  const chat = postWith(db, TEMPLATE_SAMPLES.chat);
  assert.throws(() => addPhoto(db, chat.id, { assetId, credit: 'Photo: Smnt, CC BY-SA 4.0', use: 'cover' }), /chat cover has no place for a photo/);
  db.close();
});

test('a real photo as a slide goes after the slide he picks, never before the cover or after the end; only a photo, only with credit', () => {
  const db = freshDb();
  const chat = postWith(db, TEMPLATE_SAMPLES.chat);
  const assetId = photoAsset(db);
  const n = TEMPLATE_SAMPLES.chat.slides.length;
  const { post } = addPhoto(db, chat.id, { assetId, credit: 'Photo: Smnt, CC BY-SA 4.0', use: 'slide', after: 0, heading: 'Asli photo' });
  assert.equal(post.spec.slides.length, n + 1);
  assert.deepEqual(post.spec.slides[1], { type: 'shot', assetId, heading: 'Asli photo', caption: null, credit: 'Photo: Smnt, CC BY-SA 4.0', sourceIds: [] });

  const again = postWith(db, TEMPLATE_SAMPLES.chat);
  const { post: last } = addPhoto(db, again.id, { assetId, credit: 'Photo: Smnt, CC BY-SA 4.0', use: 'slide', after: 99 });
  assert.equal(last.spec.slides.at(-1).type, 'cta', 'the call to action stays last');
  assert.equal(last.spec.slides.at(-2).type, 'shot');

  const other = postWith(db, TEMPLATE_SAMPLES.chat);
  assert.throws(() => addPhoto(db, other.id, { assetId: photoAsset(db, 'screenshot'), credit: 'Photo: X', use: 'slide' }), /not a photo of this app/);
  assert.throws(() => addPhoto(db, other.id, { assetId, credit: '  ', use: 'slide' }), /needs its credit line/);
  assert.throws(() => addPhoto(db, other.id, { assetId, credit: 'Photo: X', use: 'background' }), /use must be cover or slide/);
  db.close();
});

test('a post without slides between which a photo can go says so', () => {
  const db = freshDb();
  const post = createImagePost(db, { kind: 'daily', title: 'Adhoora', origin: 'manual', template: 'chat' });
  db.run('UPDATE image_posts SET spec_json = ?, state = ? WHERE id = ?', JSON.stringify({ ...TEMPLATE_SAMPLES.chat, slides: [TEMPLATE_SAMPLES.chat.slides[0]] }), 'review', post.id);
  assert.throws(() => addPhoto(db, post.id, { assetId: photoAsset(db), credit: 'Photo: X, CC0', use: 'slide' }), /no slides to put a photo between/);
  db.close();
});

// ---- A5: every edit on a frozen import is refused and writes nothing ----
test('a frozen import (saved or legacy) refuses every edit before anything is written or downloaded', () => {
  const db = freshDb();
  const sample = TEMPLATE_SAMPLES.chat;
  for (const generation of [{ method: 'import', at: 'x', import: { opId: 'op_edit_0001', payloadDigest: 'd'.repeat(64), manifest: {}, checks: 'pending' } }, { method: 'import', at: 'x', note: 'old.json' }]) {
    const post = postWith(db, { ...sample, hookOptions: ['Aap bhi ye *galti* karte ho?'] }, 'review');
    db.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify(generation), post.id);
    const asset = photoAsset(db);
    const before = getImagePost(db, post.id);
    const jobs = db.get('SELECT COUNT(*) AS n FROM jobs').n;
    const audits = db.get('SELECT COUNT(*) AS n FROM audit_log').n;
    const refused = (e) => e.code === 'conflict' && /imported design/.test(e.message);
    assert.throws(() => swapHook(db, post.id, 'Aap bhi ye *galti* karte ho?'), refused);
    assert.throws(() => checkAddPhoto(db, post.id, 'slide'), refused);
    assert.throws(() => addPhoto(db, post.id, { assetId: asset, credit: 'Photo: Test, CC BY 2.0', use: 'slide' }), refused);
    assert.throws(() => moveSlide(db, post.id, { index: 1, to: 2 }), refused);
    assert.throws(() => duplicateSlide(db, post.id, { index: 1 }), refused);
    assert.throws(() => removeCopy(db, post.id, { index: 1 }), refused);
    assert.deepEqual(getImagePost(db, post.id), before);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, jobs, 'no redraw job');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM audit_log').n, audits);
  }
});

// ---- A6: his pick is recorded, and an edit that removes its answer flags it ----
test('A6: swapping the hook records his choice with its answer link; an edit that removes the answer flags payoff_deleted and keeps the hook', () => {
  const db = freshDb();
  const sample = TEMPLATE_SAMPLES.chat;
  const booking = 'Booking se pehle Muse aapse *poochta* hai?'; // hinglish-ok: test fixture
  const slides = sample.slides.map((s, i) => (i === 2 ? { type: 'prompt', label: 'BOOKING STEP', prompt: 'Muse booking se pehle aapse [3 cheezein] poochta hai', note: 'Apni baat [brackets] mein daalo.', teaser: 'Aage' } : s)); // hinglish-ok: test fixture
  const post = postWith(db, { ...sample, slides, hookOptions: [booking] });
  const { post: after } = swapHook(db, post.id, booking);
  const choice = after.spec.hookChoice;
  assert.equal(choice.chosenBy, 'owner');
  assert.equal(choice.text, booking);
  assert.equal(choice.format, 'image_post');
  assert.equal(choice.answerRef.slideId, 'slide-3');
  assert.equal(choice.flag ?? null, null);
  db.run("UPDATE image_posts SET state = 'review' WHERE id = ?", post.id);
  const edited = updateSpec(db, post.id, { ...after.spec, slides: after.spec.slides.map((s, i) => (i === 2 ? { ...s, prompt: 'Mere [dost] ko [message] ka polite reply likho', note: 'Apni baat [brackets] mein daalo.' } : s)) }); // hinglish-ok: test fixture
  assert.equal(edited.spec.hookChoice.flag, 'payoff_deleted');
  assert.equal(edited.spec.hookChoice.text, booking, 'the hook he chose is not changed for him');
  assert.equal(edited.spec.slides[0].hook, booking);
  db.close();
});

test('D-A6-4 an owner edit of the cover hook records his pick for the hook on screen (new text, new answer link), over his record, an app record or none', () => {
  const db = freshDb();
  const sample = TEMPLATE_SAMPLES.chat;
  const booking = 'Booking se pehle Muse aapse *poochta* hai?'; // hinglish-ok: test fixture
  const slides = sample.slides.map((s, i) => (i === 2 ? { type: 'prompt', label: 'BOOKING STEP', prompt: 'Muse booking se pehle aapse [3 cheezein] poochta hai', note: 'Apni baat [brackets] mein daalo.', teaser: 'Aage' } : s)); // hinglish-ok: test fixture
  const record = (chosenBy) => ({ offerId: 'hk_0123456789ab', chosenBy, text: sample.slides[0].hook, answerRef: null, contentRevision: 1, format: 'image_post', angle: 'result' });
  const edit = (post) => updateSpec(db, post.id, { ...post.spec, slides: [{ ...post.spec.slides[0], hook: booking }, ...post.spec.slides.slice(1)] });
  const mine = postWith(db, { ...sample, slides, hookChoice: record('owner') });
  db.run("UPDATE image_posts SET spec_hash = 'rev-1' WHERE id = ?", mine.id);
  const after = edit(getImagePost(db, mine.id)).spec;
  assert.deepEqual([after.hookChoice.chosenBy, after.hookChoice.text, after.hookChoice.format], ['owner', booking, 'image_post']);
  assert.equal(after.hookChoice.contentRevision, 'rev-1', 'the revision his edit started from');
  assert.equal(after.hookChoice.answerRef.slideId, 'slide-3');
  assert.equal(after.slides[0].hook, booking, 'the hook itself is only what he wrote');
  // updateSpec is only ever his edit: a cover hook he typed is his pick, whatever the record said before (A7 T6 finding)
  const app = postWith(db, { ...sample, slides, hookChoice: record('app') });
  assert.deepEqual([edit(app).spec.hookChoice?.chosenBy, getImagePost(db, app.id).spec.hookChoice?.text], ['owner', booking]);
  const none = postWith(db, { ...sample, slides });
  assert.deepEqual([edit(none).spec.hookChoice?.chosenBy, getImagePost(db, none.id).spec.hookChoice?.format], ['owner', 'image_post']);
  // an edit of another slide is not a pick: no record appears, and an app record of the hook on screen stays the app's
  const other = (post) => updateSpec(db, post.id, { ...post.spec, slides: post.spec.slides.map((s, i) => (i === 1 ? { ...s, heading: 'Naya heading' } : s)) }); // hinglish-ok: test fixture
  assert.equal(other(postWith(db, { ...sample, slides })).spec.hookChoice ?? null, null);
  assert.equal(other(postWith(db, { ...sample, slides, hookChoice: record('app') })).spec.hookChoice.chosenBy, 'app');
  db.close();
});
