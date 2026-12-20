// Phase 09 step 5 (D5), the image release checks: every kind of image post is approved against the words and files he saw,
// a changed caption or a touched file takes the approval back, a half-saved import resumes whole, nothing is ever
// dispatched in this run, and an import that is only a picture stays frozen. Synthetic scratch data, throw-away database,
// no network: the fetch spy below fails the run if anything reaches out. Each test says RED (fails on 121a5f55 for the
// reason in its title) or "guard (green before and after)".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { sha256File } from '../src/core/util.js';
import { addVersion, approve, createContentItem, getVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { chooseCover, chosenCoverSha } from '../src/media/cover-choice.js';
import { svgToPng } from '../src/media/slides.js';
import { saveImport, runImportChecks } from '../src/imageposts/import-save.js';
import { absInMedia, approveImagePost, assertStillApproved, createImagePost, getImagePost, setRender, updateCaption, updateSpec } from '../src/imageposts/store.js';
import { slideText } from '../src/imageposts/spec.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';
import { NEWS, approvedSingle, parentPost, writeSlides } from './imageposts-single-helpers.js';
import { t4Post, writeArt } from './import-fixture.js';

const db = freshDb('imageposts-release');
const on = () => settingsFor(db, { imagePosts: { designTools: true } });

// Step 3 of the plan: the whole file runs with a fetch that records and refuses, so "zero dispatch" is measured, not assumed.
const fetchCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  fetchCalls.push(String(url));
  throw new Error('no network in this test');
};
test.after(() => { globalThis.fetch = realFetch; });

// The routes, in process (as imageposts-single does): no server, no port.
const table = new Map();
registerImagePosts(
  Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)])),
  { db, getSettings: () => settingsFor(db), quickTunnel: null },
);
async function http(method, route, params, body) {
  const handler = table.get(`${method} ${route}`);
  assert.ok(handler, `route ${method} ${route} exists`);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { headers: {} });
  const out = {};
  const res = { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} };
  try {
    await handler(req, res, params, new URL('http://127.0.0.1/x'));
  } catch (err) {
    fail(res, err);
  }
  return out;
}
const R = (suffix) => `/api/image-posts/:id${suffix}`;

const generationOf = (id) => JSON.parse(db.get('SELECT generation_json FROM image_posts WHERE id = ?', id).generation_json ?? 'null');
const rawOf = (id) => db.get('SELECT * FROM image_posts WHERE id = ?', id);
const count = (sql, ...p) => db.get(sql, ...p).n;
const scratch = () => fs.mkdtempSync(path.join(process.env.TEMP ?? os.tmpdir(), 'p09-release-'));
const lookup = async () => ({ s1: 'evd_test00000001' });
let n = 0;
const nextOp = () => `op_release_${String(++n).padStart(4, '0')}`;

/** An imported carousel as the checked import saves it, its checks run: `verified`. */
async function verifiedImport() {
  const dir = scratch();
  const saved = await saveImport({ db, opId: nextOp(), post: t4Post(), art: writeArt(dir, 10), lookup });
  const post = await runImportChecks({ db, postId: saved.post.id });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(post.importStatus, 'verified');
  return approveImagePost(db, post.id);
}

// ---- test 1: each kind, against the copy he approved ----

/**
 * What every kind of image post must do: the approval keeps the words he saw, a new caption takes the approval back (the old
 * words stay as a record, the next approval keeps the new ones), and a picture touched on disk is refused at publish time.
 */
async function assertReleaseRules(label, makeApproved) {
  const post = await makeApproved();
  assert.equal(post.state, 'approved', `${label}: approved`);
  const snap = generationOf(post.id)?.approval;
  assert.ok(snap, `${label}: the approval keeps a copy of what he saw`);
  assert.equal(snap.specHash, post.specHash);
  assert.deepEqual(snap.copy, {
    caption: post.spec.caption, hashtags: post.spec.hashtags,
    slideText: Object.fromEntries(post.spec.slides.map((s, i) => [s.id ?? `legacy-${i + 1}`, slideText(s)])),
    coverHook: post.spec.slides[0].type === 'cover' ? post.spec.slides[0].hook : null,
  }, `${label}: the copy is the caption, the tags and every slide's words`);

  const newCaption = `${post.spec.caption} Updated words.`;
  const edited = updateCaption(db, post.id, { caption: newCaption, hashtags: post.spec.hashtags });
  assert.equal(edited.state, 'review', `${label}: a changed caption takes the approval back`);
  assert.equal(edited.approvedHash, null);
  assert.equal(generationOf(post.id).approval.copy.caption, post.spec.caption, `${label}: the record of what was approved is not rewritten`);
  await assert.rejects(assertStillApproved(db, post.id), (e) => e.status === 409, `${label}: not publishable until approved again`);
  const again = await approveImagePost(db, post.id);
  assert.equal(generationOf(post.id).approval.copy.caption, newCaption, `${label}: the next approval keeps the new words`);
  assert.equal(again.state, 'approved');

  const other = await makeApproved();
  const file = absInMedia(other.slides[0].jpg);
  fs.appendFileSync(file, 'touched');
  await assert.rejects(assertStillApproved(db, other.id), (e) => e.status === 409, `${label}: a touched picture is refused at publish time`);
  return other;
}

test('test 1a, native carousel: approval keeps its copy; a changed caption or a touched file takes the approval back', async () => {
  on();
  let k = 0;
  await assertReleaseRules('carousel', async () => approveImagePost(db, (await parentPost(db, NEWS, `rel-native-${++k}`)).id));
});

test('test 1b, imported carousel (verified): approval keeps its copy; a changed caption or a touched file takes the approval back', async () => {
  on();
  await assertReleaseRules('imported', verifiedImport);
});

test('test 1c, single still: approval keeps its copy; a changed caption or a touched file takes the approval back', async () => {
  on();
  let k = 0;
  await assertReleaseRules('single', async () => (await approvedSingle(db, { stamp: `rel-single-${++k}` })).single);
});

// Lead decision 20 Dec (was GAP 1): a touched or missing picture file is refused at publish time, every time, but the post
// KEEPS its approval. A file can be missing only for a moment (the D: drive dropped for about 3 s on 20 Dec), and taking his
// approval away on such a blip would be wrong; the publish refusal is the safety. Telling him on the page is a later item.
test('test 1 decision: a touched picture is refused at publish, and the post keeps its approval (not demoted)', async () => {
  on();
  let k = 0;
  const kinds = [
    ['carousel', async () => approveImagePost(db, (await parentPost(db, NEWS, `rel-gap-${++k}`)).id)],
    ['imported', verifiedImport],
    ['single', async () => (await approvedSingle(db, { stamp: `rel-gap-single-${++k}` })).single],
  ];
  for (const [label, make] of kinds) {
    const post = await make();
    fs.appendFileSync(absInMedia(post.slides[0].jpg), 'touched');
    await assert.rejects(assertStillApproved(db, post.id), (e) => e.status === 409, label);
    await assert.rejects(assertStillApproved(db, post.id), (e) => e.status === 409, `${label}: refused again, every time`);
    assert.equal(getImagePost(db, post.id).state, 'approved', label);
  }
});

// The video cover: the approval keeps the cover's sha256 (src/content/store.js), the words are the approved package's cover.text.
const RUN = '20261220T020000Z';
async function approvedVideoWithCover() {
  const item = createContentItem(db, { title: 'Release cover', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settingsFor(db)), { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  const dir = path.join(db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir, 'covers', RUN);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'cover-1A-pro.png');
  fs.writeFileSync(file, svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="#d33"/></svg>'));
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: 'AI *fix*', take: 'take.mp4', candidates: [{ id: '1A', look: 'pro', file: 'cover-1A-pro.png', t: 5, issues: [] }] }));
  chooseCover(db, renderId, { run: RUN, id: '1A' });
  const approval = await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { item, version: v, renderId, file, approval };
}

test('test 1d, video cover: approval keeps the chosen cover and the package words; a new cover text or a touched cover file takes it back', async () => {
  const { item, version, renderId, file, approval } = await approvedVideoWithCover();
  assert.equal(approval.cover_sha256, await sha256File(file), 'the approval holds the cover file it saw');
  assert.equal(approval.content_hash, version.content_hash, 'and the package words (cover.text) it saw');
  const choice = JSON.parse(db.get('SELECT cover_choice_json FROM renders WHERE id = ?', renderId).cover_choice_json);
  assert.equal(choice.line, 'AI *fix*', 'the chosen cover line is recorded beside it');

  fs.appendFileSync(file, 'touched');
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  assert.notEqual(await chosenCoverSha(render), approval.cover_sha256, 'a touched cover file no longer matches what was approved');

  const pkg = getVersion(db, version.id).package;
  addVersion(db, item.id, { ...pkg, cover: { ...pkg.cover, text: 'A brand new cover line' } }, { createdBy: 'test' });
  const row = db.get('SELECT revoked_reason, revoked_at FROM approvals WHERE id = ?', approval.id);
  assert.ok(row.revoked_at, 'a new cover text takes the approval back');
  assert.match(row.revoked_reason, /^superseded by v2/);
  assert.equal(db.get('SELECT approved_version_id FROM content_items WHERE id = ?', item.id).approved_version_id, null);
});

// ---- test 2: a half-saved import is picked up where it stopped ----

test('test 2, failed import recovery: one post, one asset set, one job; approve is refused while unchecked and allowed after', async () => {
  on();
  const dir = scratch();
  const opId = nextOp();
  const input = { db, opId, post: t4Post(), art: writeArt(dir, 10), lookup };
  const first = await saveImport(input); // the save is committed; the caller is gone before the checks ever ran
  const saved = getImagePost(db, first.post.id);
  assert.equal(saved.importStatus, 'saved_unchecked');
  await assert.rejects(runImportChecks({ db, postId: saved.id, hooks: { beforeCheck: () => { throw new Error('checks crashed'); } } }), /checks crashed/);

  const resumed = await saveImport(input);
  assert.equal(resumed.replayed, true);
  assert.equal(resumed.post.id, saved.id);
  assert.equal(resumed.job.id, first.job.id, 'no second job');
  assert.equal(count("SELECT COUNT(*) AS n FROM image_posts WHERE json_extract(generation_json, '$.import.opId') = ?", opId), 1, 'one post');
  assert.equal(count("SELECT COUNT(*) AS n FROM jobs WHERE json_extract(payload_json, '$.postId') = ?", saved.id), 1, 'one job for it');
  assert.equal(count("SELECT COUNT(*) AS n FROM jobs WHERE idempotency_key = ?", `imagepost-import-check:${opId}`), 1);
  assert.deepEqual(getImagePost(db, saved.id).slides, saved.slides, 'the same pictures');

  await assert.rejects(approveImagePost(db, saved.id), (e) => e.status === 409 && /checks of this imported design/.test(e.message), 'refused while unchecked');
  const refused = await http('POST', R('/approve'), { id: saved.id }, {});
  assert.equal(refused.status, 409);
  assert.equal(getImagePost(db, saved.id).state, 'review');

  assert.equal((await runImportChecks({ db, postId: saved.id })).importStatus, 'verified');
  assert.equal((await approveImagePost(db, saved.id)).state, 'approved', 'allowed once the checks passed');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- test 4: an import that is only a picture stays frozen ----

/** A legacy import with pictures and no text the app can edit: no spec at all. */
async function pngOnlyImport() {
  const post = createImagePost(db, { kind: 'daily', title: 'Old artwork', origin: 'manual', template: 'classic' });
  await setRender(db, post.id, { spec: NEWS, files: writeSlides(post.id, 'png-only', 2) });
  db.run('UPDATE image_posts SET spec_json = NULL, generation_json = ? WHERE id = ?', JSON.stringify({ method: 'import', at: '2026-12-01T00:00:00.000Z', note: 'old.json' }), post.id);
  return getImagePost(db, post.id);
}

test('test 4, PNG-only art stays frozen: every slide edit is refused and writes nothing', async () => {
  on();
  const post = await pngOnlyImport();
  assert.equal(post.importStatus, 'legacy_unverified');
  assert.equal(post.spec, null);
  const before = rawOf(post.id);
  const jobs = count('SELECT COUNT(*) AS n FROM jobs');
  assert.throws(() => updateSpec(db, post.id, NEWS), (e) => e.status === 409 && /imported design/.test(e.message));
  const attempts = [
    ['PUT', '/slides', { slides: NEWS.slides }], ['POST', '/hook', { hook: 'Another *hook* here' }],
    ['POST', '/slides/move', { index: 1, to: 2 }], ['POST', '/slides/duplicate', { index: 1 }], ['POST', '/slides/remove-copy', { index: 1 }],
    ['POST', '/rewrite', {}], ['POST', '/undo', { specHash: 'x' }],
  ];
  for (const [method, suffix, body] of attempts) {
    const r = await http(method, R(suffix), { id: post.id }, body);
    assert.ok(r.status >= 400 && r.status < 500, `${method} ${suffix} is refused (got ${r.status})`);
  }
  assert.deepEqual(rawOf(post.id), before, 'nothing about the post changed');
  assert.equal(count('SELECT COUNT(*) AS n FROM jobs'), jobs, 'and no job was queued');
});

test('test 4, PNG-only art: nothing on the page edits it, and it does not offer a caption it cannot save', async () => {
  const H2 = await import('./posts-design-helpers.js');
  const A2 = await import('../public/v2/features/posts/posts.api.js');
  const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
  const png = { importStatus: 'verified', importChecks: 'passed', spec: null, slideFiles: [], slideText: [] };
  const out = String(detailHtml(A2.buildDetail(H2.detail('review', png, { on: true }), { options: H2.OPTIONS }), {}));
  const actions = [...out.matchAll(/data-action="([a-z-]+)"([^>]*)>/g)].map(([, a, rest]) => [a, /aria-disabled="true"/.test(rest)]);
  const live = actions.filter(([, off]) => !off).map(([a]) => a);
  assert.ok(!live.includes('caption-save'), 'no caption form: a post with no spec cannot keep a new caption (409), so none is offered');
  assert.ok(!out.includes('You can still change the caption.'), 'and no promise of one');
  assert.deepEqual(live.filter((a) => /^(edit|slide-|hook|undo|photo|shot|rewrite)/.test(a)), [], 'no live control edits a slide');
  assert.doesNotMatch(out, /data-action="(edit|slide-edit)[a-z-]*"/, 'no Edit button, live or off');
});

// GAP 2 (product decision, not built; lead 20 Dec: the false promise was removed from the page and the copy-to-template refusal):
// a post with no spec has nowhere to keep a caption, so updateCaption answers 409 "This post has no slides yet".
test('test 4 gap: PNG-only art could take a new caption (known gap, held as todo until decided)', { todo: 'decision: where does the caption of a post with no spec live?' }, async () => {
  const post = await pngOnlyImport();
  const r = await http('PUT', R('/caption'), { id: post.id }, { caption: 'A new caption for old art.', hashtags: ['#art'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

// ---- test 3: nothing was dispatched, in the whole run ----

test('test 3, zero dispatch for the whole run: no publish job, no network call, no touch of the live port', () => {
  assert.equal(count("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE 'imagepost.publish%' OR type = 'publish.post'"), 0, 'no publish job was ever queued');
  assert.equal(count("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'imagepost.publish%' OR action = 'imagepost.posted'"), 0, 'no publish or posted record');
  assert.equal(count("SELECT COUNT(*) AS n FROM image_posts WHERE state = 'published' OR ig_posted_at IS NOT NULL OR fb_posted_at IS NOT NULL OR ig_state_json IS NOT NULL OR fb_state_json IS NOT NULL"), 0, 'no post carries a publish mark or progress');
  assert.deepEqual(fetchCalls, [], 'fetch was never called');
  assert.ok(!fetchCalls.some((u) => u.includes(':8787')) && !String(paths.data).includes('8787'), 'port 8787 untouched');
});
