// Move and duplicate a slide on an image post (wave 4, parity row 1). Both go through updateSpec like every other slide edit: an approved post goes back
// to his review (it is drawn again by a queued job), a live or busy post cannot change, the 4 to 9 slide rule and the template rules hold, the cover stays first
// and the call to action stays last, and every refusal is a plain sentence (never "slides.2: ..."). The routes take strict zod bodies. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createImagePost, getImagePost, markPosted } from '../src/imageposts/store.js';
import { moveSlide, duplicateSlide, removeCopy } from '../src/imageposts/edits.js';
import { TEMPLATE_SAMPLES, CLASSIC_SAMPLE } from '../src/imageposts/templates/samples.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';

const point = (n) => ({ type: 'point', heading: `Point ${n}`, body: `Body of point ${n}.`, sourceIds: [], icon: null, teaser: null });
const classic = (middle = 4) => ({ ...CLASSIC_SAMPLE, slides: [CLASSIC_SAMPLE.slides[0], ...Array.from({ length: middle }, (_, i) => point(i + 1)), CLASSIC_SAMPLE.slides.at(-1)] });
const titles = (post) => post.spec.slides.map((s) => s.heading ?? s.type);

function setup() {
  const db = freshDb();
  const settings = settingsFor(db);
  const routes = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => routes.set(`${m.toUpperCase()} ${p}`, h)]));
  registerImagePosts(router, { db, getSettings: () => settings, quickTunnel: null });
  const call = async (key, params = {}, body = null) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { headers: {} });
    const res = { writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); }, setHeader() {} };
    await routes.get(key)(req, res, params, new URL('http://127.0.0.1/x'));
    return res;
  };
  const post = (spec, state = 'review') => {
    const p = createImagePost(db, { kind: spec.kind, title: spec.title, origin: 'manual', template: spec.template });
    db.run('UPDATE image_posts SET spec_json = ?, state = ? WHERE id = ?', JSON.stringify(spec), state, p.id);
    return p.id;
  };
  const jobs = (id) => db.all("SELECT payload_json FROM jobs WHERE type = 'imagepost.make' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?", id);
  return { db, call, post, jobs };
}

test('moving a slide changes the order, sends an approved post back to review and queues one redraw', () => {
  const { db, post, jobs } = setup();
  const id = post(classic(), 'approved');
  const before = titles(getImagePost(db, id));
  assert.deepEqual(before, ['cover', 'Point 1', 'Point 2', 'Point 3', 'Point 4', 'cta']);
  const { post: after, job } = moveSlide(db, id, { index: 3, to: 2 });
  assert.deepEqual(titles(after), ['cover', 'Point 1', 'Point 3', 'Point 2', 'Point 4', 'cta']);
  assert.equal(after.state, 'generating', 'an approved post needs his eyes again');
  assert.equal(after.approvedHash, null);
  assert.ok(job.id);
  assert.equal(jobs(id).length, 1);
  assert.throws(() => moveSlide(db, id, { index: 2, to: 1 }), /still being made/, 'one change at a time');
  db.close();
});

test('a slide can jump more than one place; the other slides keep their order', () => {
  const { db, post } = setup();
  const id = post(classic(5));
  const { post: after } = moveSlide(db, id, { index: 1, to: 4 });
  assert.deepEqual(titles(after), ['cover', 'Point 2', 'Point 3', 'Point 4', 'Point 1', 'Point 5', 'cta']);
  db.close();
});

test('the cover stays first and the call to action stays last: neither moves and nothing moves onto their place', () => {
  const { db, post } = setup();
  const id = post(classic());
  for (const args of [{ index: 0, to: 2 }, { index: 5, to: 2 }, { index: 2, to: 0 }, { index: 2, to: 5 }]) {
    assert.throws(() => moveSlide(db, id, args), (err) => /cover stays first and the last slide stays last/.test(err.message), JSON.stringify(args));
  }
  assert.deepEqual(titles(getImagePost(db, id)), ['cover', 'Point 1', 'Point 2', 'Point 3', 'Point 4', 'cta'], 'nothing changed');
  db.close();
});

test('a move that goes nowhere or to a slide that does not exist is refused in plain words', () => {
  const { db, post } = setup();
  const id = post(classic());
  assert.throws(() => moveSlide(db, id, { index: 2, to: 2 }), /already there/);
  assert.throws(() => moveSlide(db, id, { index: 9, to: 2 }), /no slide 10/i);
  assert.throws(() => moveSlide(db, id, { index: 2, to: -1 }), /no slide 0/i);
  assert.throws(() => moveSlide(db, id, { index: 1.5, to: 2 }), /whole/i);
  db.close();
});

test('a template that needs an order keeps it: the quiz answer stays second, the rank slides count down, the wrong example stays first', () => {
  const { db, post } = setup();
  const top3 = post(TEMPLATE_SAMPLES.top3);
  assert.throws(() => moveSlide(db, top3, { index: 4, to: 3 }), /Top 3.*rank slides stay in order/);
  assert.throws(() => moveSlide(db, top3, { index: 2, to: 1 }), /Top 3.*rank slides stay in order/);
  const quiz = post(TEMPLATE_SAMPLES.quiz);
  assert.throws(() => moveSlide(db, quiz, { index: 2, to: 1 }), /Quiz.*answer slide stays second/);
  const mistake = post(TEMPLATE_SAMPLES.mistake);
  assert.throws(() => moveSlide(db, mistake, { index: 2, to: 1 }), /Mistake vs right.*wrong example/);
  assert.equal(moveSlide(db, mistake, { index: 3, to: 2 }).post.spec.slides[2].type, 'prompt', 'the prompt can move up');
  for (const id of [top3, quiz]) assert.equal(getImagePost(db, id).state, 'review', 'a refused move changes nothing');
  db.close();
});

test('duplicating puts a copy right after the slide, up to 9 slides, never the cover or the call to action', () => {
  const { db, post, jobs } = setup();
  const id = post(classic(), 'approved');
  const { post: after, job } = duplicateSlide(db, id, { index: 2 });
  assert.deepEqual(titles(after), ['cover', 'Point 1', 'Point 2', 'Point 2', 'Point 3', 'Point 4', 'cta']);
  assert.notEqual(after.spec.slides[2], after.spec.slides[3]);
  assert.equal(after.state, 'generating');
  assert.equal(after.approvedHash, null);
  assert.ok(job.id);
  assert.equal(jobs(id).length, 1);
  const full = post(classic(7));
  assert.equal(getImagePost(db, full).spec.slides.length, 9);
  assert.throws(() => duplicateSlide(db, full, { index: 2 }), /at most 9 slides/);
  const small = post(classic());
  for (const index of [0, 5]) assert.throws(() => duplicateSlide(db, small, { index }), /cover and the last slide cannot be copied/);
  assert.throws(() => duplicateSlide(db, small, { index: 8 }), /no slide 9/i);
  db.close();
});

test('a slide the look needs exactly one of cannot be copied, and the refusal says so', () => {
  const { db, post } = setup();
  assert.throws(() => duplicateSlide(db, post(TEMPLATE_SAMPLES.quiz), { index: 1 }), /Quiz.*one answer slide/);
  assert.throws(() => duplicateSlide(db, post(TEMPLATE_SAMPLES.top3), { index: 2 }), /Top 3.*rank slides/);
  assert.throws(() => duplicateSlide(db, post(TEMPLATE_SAMPLES.mistake), { index: 1 }), /Mistake vs right.*one wrong and one right/);
  assert.equal(duplicateSlide(db, post(TEMPLATE_SAMPLES.mistake), { index: 3 }).post.spec.slides.length, 6, 'the prompt can be copied');
  db.close();
});

test('a post that is published, being published, still being made, set aside or without slides cannot change', () => {
  const { db, post } = setup();
  for (const [state, words] of [['published', /already published/], ['publishing', /being published/], ['generating', /still being made/], ['rejected', /set aside/], ['failed', /did not finish/]]) {
    const id = post(classic(), state);
    assert.throws(() => moveSlide(db, id, { index: 2, to: 1 }), words, state);
    assert.throws(() => duplicateSlide(db, id, { index: 2 }), words, state);
  }
  const empty = createImagePost(db, { kind: 'work', title: 'x', origin: 'manual', template: 'classic' });
  assert.throws(() => moveSlide(db, empty.id, { index: 1, to: 2 }), /no slides yet/);
  const live = post(classic(), 'approved');
  markPosted(db, live, { platform: 'instagram', url: null });
  assert.throws(() => duplicateSlide(db, live, { index: 2 }), /already published/);
  db.close();
});

test('no refusal shows a schema path such as "slides.2:"', () => {
  const { db, post } = setup();
  const errors = [];
  const tryIt = (fn) => { try { fn(); } catch (err) { errors.push(err.message); } };
  const id = post(TEMPLATE_SAMPLES.top3);
  tryIt(() => moveSlide(db, id, { index: 4, to: 3 }));
  tryIt(() => moveSlide(db, id, { index: 0, to: 2 }));
  tryIt(() => duplicateSlide(db, id, { index: 2 }));
  tryIt(() => duplicateSlide(db, id, { index: 40 }));
  assert.equal(errors.length, 4);
  for (const message of errors) assert.doesNotMatch(message, /slides\.\d|top3:|\bcta\b|undefined/, message);
  db.close();
});

test('routes: POST .../slides/move and .../slides/duplicate answer 202 with the post and the redraw job, and take strict bodies', async () => {
  const { db, call, post } = setup();
  const id = post(classic(), 'approved');
  const moved = await call('POST /api/image-posts/:id/slides/move', { id }, { index: 3, to: 2 });
  assert.equal(moved.status, 202);
  assert.equal(moved.body.data.post.state, 'generating');
  assert.ok(moved.body.data.job.id);
  const other = post(classic());
  const dup = await call('POST /api/image-posts/:id/slides/duplicate', { id: other }, { index: 2 });
  assert.equal(dup.status, 202);
  assert.equal(dup.body.data.post.slides, 0, 'the old pictures are gone until the redraw');
  assert.equal(getImagePost(db, other).spec.slides.length, 7);
  const third = post(classic());
  await assert.rejects(call('POST /api/image-posts/:id/slides/move', { id: third }, { index: 2, to: 1, extra: true }), /extra|Unrecognized/i);
  await assert.rejects(call('POST /api/image-posts/:id/slides/move', { id: third }, { index: '2', to: 1 }), /index/);
  await assert.rejects(call('POST /api/image-posts/:id/slides/move', { id: third }, { index: 2 }), /to/);
  await assert.rejects(call('POST /api/image-posts/:id/slides/duplicate', { id: third }, { index: 2, to: 3 }), /Unrecognized|to/i);
  await assert.rejects(call('POST /api/image-posts/:id/slides/duplicate', { id: third }, { index: 99999 }), /index/);
  await assert.rejects(call('POST /api/image-posts/:id/slides/move', { id: 'nope' }, { index: 2, to: 1 }), /not found/i);
  assert.deepEqual(titles(getImagePost(db, third)), ['cover', 'Point 1', 'Point 2', 'Point 3', 'Point 4', 'cta'], 'a bad body changes nothing');
  db.close();
});

test('routes: a post with a live job cannot change, and the refusal tells him to wait', async () => {
  const { db, call, post } = setup();
  const id = post(classic());
  await call('POST /api/image-posts/:id/slides/move', { id }, { index: 3, to: 2 });
  await assert.rejects(call('POST /api/image-posts/:id/slides/duplicate', { id }, { index: 2 }), /still being made/);
  db.close();
});

// ---------- taking a copy back (wave 4 review): Undo of "Duplicate slide N" ----------
// Remove only ever worked for his own photos, so a duplicated text slide stayed for good. The server takes a copy back only when the slide still has an
// identical twin right next to it: the copy that was just made, or any unchanged duplicate. An original slide, or a copy he has since edited, stays.
const settled = (db, id, state = 'review') => { // the redraw after a change has finished: one change at a time
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'imagepost.make' AND json_extract(payload_json, '$.postId') = ?", id);
  db.run('UPDATE image_posts SET state = ? WHERE id = ?', state, id);
};

test('removeCopy: the copy of a text slide that was just made can be taken back; the post is the same as before, back in review, with an audit row and one redraw', () => {
  const { db, post, jobs } = setup();
  const id = post(classic(), 'approved');
  const before = titles(getImagePost(db, id));
  duplicateSlide(db, id, { index: 2 });
  settled(db, id, 'approved');
  const { post: after, job } = removeCopy(db, id, { index: 3 });
  assert.deepEqual(titles(after), before, 'exactly the slides he had');
  assert.equal(after.state, 'generating', 'it is drawn again, like every slide edit');
  assert.ok(job.id);
  assert.equal(jobs(id).filter((j) => JSON.parse(j.payload_json).postId === id).length >= 1, true);
  const row = db.get("SELECT actor, action, target, details_json FROM audit_log WHERE action = 'imagepost.uncopy'");
  assert.deepEqual([row.actor, row.target, JSON.parse(row.details_json)], ['owner', id, { index: 3 }]);
  db.close();
});

test('removeCopy: the original slide cannot be removed (it has no twin), nor can the cover or the last slide, nor a copy he has edited since', () => {
  const { db, post } = setup();
  const id = post(classic());
  for (const index of [1, 2, 3, 4]) assert.throws(() => removeCopy(db, id, { index }), /Only an unchanged copy/i, `slide ${index + 1}`);
  for (const index of [0, 5]) assert.throws(() => removeCopy(db, id, { index }), /cover and the last slide cannot be removed/);
  assert.throws(() => removeCopy(db, id, { index: 9 }), /no slide 10/i);
  assert.throws(() => removeCopy(db, id, { index: 1.5 }), /whole/i);
  duplicateSlide(db, id, { index: 2 });
  settled(db, id);
  const edited = getImagePost(db, id).spec;
  const slides = edited.slides.map((s, i) => (i === 3 ? { ...s, heading: 'Edited after the copy' } : s));
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify({ ...edited, slides }), id);
  assert.throws(() => removeCopy(db, id, { index: 3 }), /Only an unchanged copy/i, 'the copy was edited: it stays');
  assert.throws(() => removeCopy(db, id, { index: 2 }), /Only an unchanged copy/i, 'and its original has no twin any more');
  assert.equal(getImagePost(db, id).spec.slides.length, 7, 'nothing was removed');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'imagepost.uncopy'").n, 0, 'a refusal leaves no audit row');
  db.close();
});

test('removeCopy: a post that is published, being published, still being made, set aside or without slides refuses, as every slide edit does', () => {
  const { db, post } = setup();
  for (const [state, words] of [['published', /already published/], ['publishing', /being published/], ['generating', /still being made/], ['rejected', /set aside/], ['failed', /did not finish/]]) {
    const spec = classic();
    spec.slides = [spec.slides[0], spec.slides[1], structuredClone(spec.slides[1]), ...spec.slides.slice(2)];
    const id = post(spec, state);
    assert.throws(() => removeCopy(db, id, { index: 2 }), words, state);
  }
  const live = post(classic(), 'approved');
  markPosted(db, live, { platform: 'instagram', url: null });
  assert.throws(() => removeCopy(db, live, { index: 2 }), /already published/);
  const empty = createImagePost(db, { kind: 'work', title: 'x', origin: 'manual', template: 'classic' });
  assert.throws(() => removeCopy(db, empty.id, { index: 2 }), /no slides yet/);
  db.close();
});

test('removeCopy never goes under 4 slides and keeps the look\'s rules (a refusal is a plain sentence)', () => {
  const { db, post } = setup();
  const spec = classic(2); // cover, point 1, point 2, cta
  spec.slides = [spec.slides[0], spec.slides[1], structuredClone(spec.slides[1]), spec.slides[3]]; // 4 slides: the twin is real, but 3 would be too few
  const id = post(spec);
  for (const index of [1, 2]) { // either of the two identical slides: the same plain sentence, not the generic "would break the post"
    assert.throws(() => removeCopy(db, id, { index }), (err) => err.message === 'A post needs at least 4 slides.' && !/slides\.\d|break the post/.test(err.message), `slide ${index + 1}`);
  }
  assert.equal(getImagePost(db, id).spec.slides.length, 4);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'imagepost.uncopy'").n, 0, 'a refusal leaves no audit row');
  db.close();
});

test('removeCopy: the twin may be on either side: the second of two identical slides (twin on its left) and the first (twin on its right) both go', () => {
  const { db, post } = setup();
  const twins = () => { // cover, Point 1, Point 2, Point 2 (copy), Point 3, cta
    const spec = classic(3);
    return { ...spec, slides: [spec.slides[0], spec.slides[1], spec.slides[2], structuredClone(spec.slides[2]), spec.slides[3], spec.slides[4]] };
  };
  const expected = ['cover', 'Point 1', 'Point 2', 'Point 3', 'cta'];
  const left = post(twins());
  assert.deepEqual(titles(getImagePost(db, left)), ['cover', 'Point 1', 'Point 2', 'Point 2', 'Point 3', 'cta']);
  assert.deepEqual(titles(removeCopy(db, left, { index: 3 }).post), expected, 'index 3: its identical twin is the slide before it (index 2)');
  const right = post(twins());
  assert.deepEqual(titles(removeCopy(db, right, { index: 2 }).post), expected, 'index 2: its identical twin is the slide after it (index 3)');
  const rows = db.all("SELECT target, details_json FROM audit_log WHERE action = 'imagepost.uncopy' ORDER BY id").map((r) => [r.target, JSON.parse(r.details_json)]);
  assert.deepEqual(rows, [[left, { index: 3 }], [right, { index: 2 }]]);
  db.close();
});

test('routes: POST .../slides/remove-copy answers 202 with the post and the redraw job, takes a strict body, and refuses a slide with no twin', async () => {
  const { db, call, post } = setup();
  const id = post(classic());
  const dup = await call('POST /api/image-posts/:id/slides/duplicate', { id }, { index: 2 });
  assert.equal(dup.status, 202);
  await assert.rejects(call('POST /api/image-posts/:id/slides/remove-copy', { id }, { index: 3 }), /still being made/, 'one change at a time: wait for the redraw');
  settled(db, id);
  const back = await call('POST /api/image-posts/:id/slides/remove-copy', { id }, { index: 3 });
  assert.equal(back.status, 202);
  assert.equal(back.body.data.post.state, 'generating');
  assert.ok(back.body.data.job.id);
  assert.deepEqual(titles(getImagePost(db, id)), ['cover', 'Point 1', 'Point 2', 'Point 3', 'Point 4', 'cta']);
  settled(db, id);
  await assert.rejects(call('POST /api/image-posts/:id/slides/remove-copy', { id }, { index: 2 }), /Only an unchanged copy/i);
  await assert.rejects(call('POST /api/image-posts/:id/slides/remove-copy', { id }, { index: 2, extra: true }), /Unrecognized|extra/i);
  await assert.rejects(call('POST /api/image-posts/:id/slides/remove-copy', { id }, { index: '2' }), /index/);
  await assert.rejects(call('POST /api/image-posts/:id/slides/remove-copy', { id }, { index: 0 }), /index/, 'the cover is not even a valid number');
  await assert.rejects(call('POST /api/image-posts/:id/slides/remove-copy', { id: 'nope' }, { index: 2 }), /not found/i);
  db.close();
});

// ---- Phase 09 step 2a (D1 test 8): a copy is its own slide; ids are not part of "the same slide" ----
const withSlideIds = (spec) => ({ ...spec, slides: spec.slides.map((s, i) => ({ ...s, id: `sl_slide${String(i + 1).padStart(2, '0')}` })) });
const SLIDE_ID = /^sl_[0-9a-z]{6,40}$/;

test('RED test 8 (design tools on): Duplicate gives the copy a new id, the other slides keep theirs, and removeCopy compares slides without their ids', () => {
  const { db, post } = setup();
  settingsFor(db, { imagePosts: { designTools: true } });
  const id = post(withSlideIds(classic()));
  const before = getImagePost(db, id).spec.slides.map((s) => s.id);
  const { post: after } = duplicateSlide(db, id, { index: 2 });
  const ids = after.spec.slides.map((s) => s.id);
  assert.equal(ids.length, before.length + 1);
  assert.deepEqual([ids[0], ids[1], ids[2], ids[4], ids[5], ids[6]], before, 'every other slide keeps its id');
  assert.match(ids[3], SLIDE_ID);
  assert.ok(!before.includes(ids[3]), 'the copy has an id of its own');
  settled(db, id);
  const back = removeCopy(db, id, { index: 3 });
  assert.deepEqual(back.post.spec.slides.map((s) => s.id), before, 'the copy goes (its id differs from its twin\'s) and the original keeps its id');
  db.close();
});

test('RED test 8 (design tools off): the copy of a slide that has an id gets none; the others keep theirs', () => {
  const { db, post } = setup();
  settingsFor(db, { imagePosts: { designTools: false } });
  const id = post(withSlideIds(classic()));
  const before = getImagePost(db, id).spec.slides.map((s) => s.id);
  const ids = duplicateSlide(db, id, { index: 2 }).post.spec.slides.map((s) => s.id);
  assert.deepEqual([ids[0], ids[1], ids[2], ids[4], ids[5], ids[6]], before);
  assert.equal(ids[3], undefined, 'none is minted while the switch is off');
  settled(db, id);
  assert.deepEqual(removeCopy(db, id, { index: 3 }).post.spec.slides.map((s) => s.id), before);
  db.close();
});
