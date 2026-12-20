// A5 step 2-4: the one replayable save of an imported carousel, on a throw-away database. "Committed" here means test
// data only. Synthetic pictures; the source lookup is a stand-in (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths } from '../src/config.js';
import { AppError } from '../src/core/errors.js';
import { saveImport, runImportChecks, existingEvidence } from '../src/imageposts/import-save.js';
import { buildImportManifest } from '../src/imageposts/import-manifest.js';
import { copyToTemplate } from '../src/imageposts/import-convert.js';
import { sha256 } from '../src/core/util.js';
import { approveImagePost, getImagePost } from '../src/imageposts/store.js';
import { makeImagePost } from '../src/imageposts/jobs.js';
import { flatPng, t4Post, t4WithPhoto, writeArt } from './import-fixture.js';

const db = freshDb('import-save');
const lookup = async () => ({ s1: 'evd_test00000001' });
const scratch = () => fs.mkdtempSync(path.join(process.env.TEMP ?? os.tmpdir(), 'a5-save-'));
let n = 0;
const nextOp = () => `op_test_${String(++n).padStart(4, '0')}`;

const postWithPhoto = (dir) => t4WithPhoto(dir);

const count = (sql, ...p) => db.get(sql, ...p).n;
const rows = (opId) => ({
  posts: count("SELECT COUNT(*) AS n FROM image_posts WHERE json_extract(generation_json, '$.import.opId') = ?", opId),
  assets: count("SELECT COUNT(*) AS n FROM assets WHERE origin = 'user_upload' AND meta_json LIKE ?", `%${opId}%`),
  jobs: count("SELECT COUNT(*) AS n FROM jobs WHERE idempotency_key = ?", `imagepost-import-check:${opId}`),
});
const staged = (opId) => {
  const root = path.join(paths.media, 'image-posts', opId);
  return fs.existsSync(root) ? fs.readdirSync(root) : [];
};
const failing = (code, status) => (e) => e instanceof AppError && e.code === code && (status === undefined || e.status === status);

test('a save files one post straight in review, with its staged files, hashes and proof; nothing is visible before', async () => {
  const dir = scratch();
  const opId = nextOp();
  const art = writeArt(dir, 10);
  let seen = null;
  const hooks = { afterStage: () => { seen = count('SELECT COUNT(*) AS n FROM image_posts'); } };
  const before = count('SELECT COUNT(*) AS n FROM image_posts');
  const r = await saveImport({ db, opId, post: t4Post(), art, lookup, hooks });
  assert.equal(seen, before, 'no row (no "generating" draft) exists while the files are being staged');
  assert.equal(r.replayed, false);
  const p = getImagePost(db, r.post.id);
  assert.equal(p.state, 'review');
  assert.equal(p.slides.length, 10);
  assert.equal(p.generation.method, 'import');
  assert.equal(p.generation.import.opId, opId);
  assert.equal(p.generation.import.checks, 'pending');
  assert.equal(p.generation.import.payloadDigest, p.generation.import.manifest.payloadDigest);
  assert.equal(p.importStatus, 'saved_unchecked');
  assert.deepEqual(p.evidenceIds, ['evd_test00000001']);
  assert.equal(p.spec.sources[0].evidenceId, 'evd_test00000001');
  assert.equal(staged(opId).length, 1);
  assert.match(p.renderDir, new RegExp(`^image-posts/${opId}/staged-[0-9a-f]{16}$`));
  assert.equal(p.slides[0].jpg, `${p.renderDir}/01.jpg`);
  assert.equal(p.slides[9].jpg, `${p.renderDir}/10.jpg`);
  const m = p.generation.import.manifest;
  assert.deepEqual(p.slides.map((s) => s.sha256), m.slides.map((s) => s.jpgSha));
  assert.deepEqual(p.slides.map((s) => s.pngSha256), m.slides.map((s) => s.pngSha));
  assert.equal(r.job.type, 'imagepost.import_check');
  await assert.rejects(approveImagePost(db, p.id), failing('conflict', 409), 'not before the checks have passed');
  await runImportChecks({ db, postId: p.id });
  const approved = await approveImagePost(db, p.id);
  assert.equal(approved.state, 'approved', 'the saved files are the ones he can approve');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('two retries at once: one post, one asset set, one job', async () => {
  const dir = scratch();
  const opId = nextOp();
  const input = { db, opId, post: postWithPhoto(dir), art: writeArt(dir, 10), lookup };
  const [a, b] = await Promise.all([saveImport(input), saveImport(input)]);
  assert.equal(a.post.id, b.post.id);
  assert.deepEqual([a.replayed, b.replayed].sort(), [false, true]);
  assert.deepEqual(rows(opId), { posts: 1, assets: 1, jobs: 1 });
  assert.equal(staged(opId).length, 1);
  const p = getImagePost(db, a.post.id);
  const asset = db.get('SELECT * FROM assets WHERE id = ?', p.spec.slides[6].assetId);
  assert.equal(asset.kind, 'image');
  assert.equal(asset.usage_rights, 'cc');
  assert.ok(fs.existsSync(asset.path) && asset.path.startsWith(paths.uploads));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the same operation id with another payload is a 409 operation_payload_mismatch and adds nothing', async () => {
  const dir = scratch();
  const opId = nextOp();
  const art = writeArt(dir, 10);
  await saveImport({ db, opId, post: t4Post(), art, lookup });
  fs.writeFileSync(art[2].png, flatPng([1, 1, 1]));
  await assert.rejects(saveImport({ db, opId, post: t4Post(), art, lookup }), failing('operation_payload_mismatch', 409));
  assert.deepEqual(rows(opId), { posts: 1, assets: 0, jobs: 1 });
  assert.equal(staged(opId).length, 1, 'no staged files of the refused payload');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a failure after staging, before the commit: no rows, and its own staged files are gone', async () => {
  const dir = scratch();
  const opId = nextOp();
  const input = { db, opId, post: postWithPhoto(dir), art: writeArt(dir, 10), lookup };
  const uploadsBefore = fs.readdirSync(paths.uploads);
  const boom = new Error('disk went away');
  await assert.rejects(saveImport({ ...input, hooks: { afterStage: () => { throw boom; } } }), (e) => e === boom);
  assert.deepEqual(rows(opId), { posts: 0, assets: 0, jobs: 0 });
  assert.deepEqual(staged(opId), []);
  assert.deepEqual(fs.readdirSync(paths.uploads), uploadsBefore, 'no asset file of this import is left');
  const r = await saveImport(input); // and the retry works
  assert.equal(r.replayed, false);
  assert.deepEqual(rows(opId), { posts: 1, assets: 1, jobs: 1 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a failure inside the transaction rolls every row back and cleans the staged files', async () => {
  const dir = scratch();
  const opId = nextOp();
  const input = { db, opId, post: postWithPhoto(dir), art: writeArt(dir, 10), lookup };
  await assert.rejects(saveImport({ ...input, hooks: { inTransaction: () => { throw new Error('boom in the transaction'); } } }), /boom in the transaction/);
  assert.deepEqual(rows(opId), { posts: 0, assets: 0, jobs: 0 });
  assert.deepEqual(staged(opId), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a staged file changed before the commit is source_changed: nothing saved, nothing left', async () => {
  const dir = scratch();
  const opId = nextOp();
  const hooks = { afterStage: ({ stagedDir }) => fs.appendFileSync(path.join(stagedDir, '03.jpg'), 'x') };
  await assert.rejects(saveImport({ db, opId, post: t4Post(), art: writeArt(dir, 10), lookup, hooks }), failing('source_changed'));
  assert.deepEqual(rows(opId), { posts: 0, assets: 0, jobs: 0 });
  assert.deepEqual(staged(opId), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('saved, then the checks fail to run, then a resume: same post, same version, no second row, asset or job', async () => {
  const dir = scratch();
  const opId = nextOp();
  const input = { db, opId, post: postWithPhoto(dir), art: writeArt(dir, 10), lookup };
  const first = await saveImport(input);
  const saved = getImagePost(db, first.post.id);
  await assert.rejects(runImportChecks({ db, postId: saved.id, hooks: { beforeCheck: () => { throw new Error('checks crashed'); } } }), /checks crashed/);
  const reopened = getImagePost(db, saved.id);
  assert.equal(reopened.importStatus, 'saved_unchecked', 'it reopens as saved, checks still to run');
  const resumed = await saveImport(input);
  assert.equal(resumed.replayed, true);
  assert.equal(resumed.post.id, saved.id);
  assert.equal(resumed.post.specHash, saved.specHash);
  assert.equal(resumed.post.updatedAt, saved.updatedAt);
  assert.deepEqual(resumed.post.slides, saved.slides);
  assert.equal(resumed.job.id, first.job.id);
  assert.deepEqual(rows(opId), { posts: 1, assets: 1, jobs: 1 });
  const done = await runImportChecks({ db, postId: saved.id });
  assert.equal(done.importStatus, 'verified');
  assert.equal(done.specHash, saved.specHash);
  assert.deepEqual(done.slides, saved.slides);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a replay puts back staged files that went missing, from the same unchanged sources', async () => {
  const dir = scratch();
  const opId = nextOp();
  const input = { db, opId, post: t4Post(), art: writeArt(dir, 10), lookup };
  const first = await saveImport(input);
  fs.rmSync(path.join(paths.media, 'image-posts', opId), { recursive: true, force: true });
  const again = await saveImport(input);
  assert.equal(again.replayed, true);
  assert.equal(again.post.id, first.post.id);
  assert.equal((await runImportChecks({ db, postId: first.post.id })).importStatus, 'verified');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checks that find a changed saved picture send an approved post back to review', async () => {
  const dir = scratch();
  const opId = nextOp();
  const { post } = await saveImport({ db, opId, post: t4Post(), art: writeArt(dir, 10), lookup });
  await runImportChecks({ db, postId: post.id });
  await approveImagePost(db, post.id);
  const file = path.join(paths.media, ...getImagePost(db, post.id).slides[4].jpg.split('/'));
  fs.appendFileSync(file, 'x');
  const after = await runImportChecks({ db, postId: post.id });
  assert.equal(after.importStatus, 'saved_unchecked');
  assert.equal(after.generation.import.checks, 'failed');
  assert.equal(after.state, 'review');
  assert.equal(after.approvedHash, null);
  assert.match(after.lastError, /Slide 5/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a source that cannot be looked up writes nothing, not even staged files', async () => {
  const dir = scratch();
  const opId = nextOp();
  const down = async () => { throw new Error('lookup down'); };
  await assert.rejects(saveImport({ db, opId, post: postWithPhoto(dir), art: writeArt(dir, 10), lookup: down }), failing('source_lookup_failed'));
  assert.deepEqual(rows(opId), { posts: 0, assets: 0, jobs: 0 });
  assert.deepEqual(staged(opId), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the default lookup only reads the evidence list: a source that is not there stops the save, offline', async () => {
  const dir = scratch();
  const opId = nextOp();
  await assert.rejects(saveImport({ db, opId, post: t4Post(), art: writeArt(dir, 10), lookup: existingEvidence }), failing('source_lookup_failed'));
  assert.deepEqual(rows(opId), { posts: 0, assets: 0, jobs: 0 });
  db.run("INSERT INTO evidence (id, url, publisher, title, retrieved_at) VALUES ('evd_default0001', 'https://example.com/synthetic', 'Example Wire', 'A synthetic note', ?)", new Date().toISOString());
  const r = await saveImport({ db, opId, post: t4Post(), art: writeArt(dir, 10), lookup: existingEvidence });
  assert.deepEqual(getImagePost(db, r.post.id).evidenceIds, ['evd_default0001']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a bad last PNG or a changed file stops the save before anything is written', async () => {
  const dir = scratch();
  const opId = nextOp();
  const art = writeArt(dir, 10);
  const checked = buildImportManifest({ post: t4Post(), art });
  const whole = fs.readFileSync(art[9].png);
  fs.writeFileSync(art[9].png, whole.subarray(0, whole.length - 20));
  await assert.rejects(saveImport({ db, opId, post: t4Post(), art, lookup }), failing('bad_png', 422));
  fs.writeFileSync(art[9].png, whole);
  fs.writeFileSync(art[1].png, flatPng([8, 8, 8]));
  await assert.rejects(saveImport({ db, opId, post: t4Post(), art, expected: checked.manifest, lookup }), failing('source_changed'));
  assert.deepEqual(rows(opId), { posts: 0, assets: 0, jobs: 0 });
  assert.deepEqual(staged(opId), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an operation id must be a plain token', async () => {
  const dir = scratch();
  for (const bad of ['', 'x', '../escape', 'a b c d e f g h']) {
    await assert.rejects(saveImport({ db, opId: bad, post: t4Post(), art: writeArt(dir, 10), lookup }), failing('validation_failed', 422));
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an imported post cannot be drawn again by the make job', async () => {
  const dir = scratch();
  const { post } = await saveImport({ db, opId: nextOp(), post: t4Post(), art: writeArt(dir, 10), lookup });
  const before = getImagePost(db, post.id);
  await assert.rejects(makeImagePost({ db, postId: post.id, settings: {}, rewrite: false }), failing('conflict', 409));
  assert.deepEqual(getImagePost(db, post.id), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('copy to a template makes a new editable draft and leaves the import as it was', async () => {
  const dir = scratch();
  const { post } = await saveImport({ db, opId: nextOp(), post: t4Post(), art: writeArt(dir, 10), lookup });
  const before = getImagePost(db, post.id);
  const { post: copy, job } = copyToTemplate(db, post.id, { template: 'classic' });
  assert.notEqual(copy.id, post.id);
  assert.equal(copy.state, 'generating');
  assert.equal(copy.importStatus, null, 'the copy is a normal post');
  assert.deepEqual(copy.spec.slides, before.spec.slides);
  assert.equal(copy.generation.copiedFrom, post.id);
  assert.deepEqual(copy.slides, []);
  assert.equal(job.type, 'imagepost.make');
  assert.deepEqual(JSON.parse(db.get('SELECT payload_json FROM jobs WHERE id = ?', job.id).payload_json), { postId: copy.id, rewrite: false });
  assert.deepEqual(getImagePost(db, post.id), before);
  assert.throws(() => copyToTemplate(db, copy.id, { template: 'classic' }), /not an imported design/);
  assert.throws(() => copyToTemplate(db, post.id, { template: 'quiz' }), (e) => e.code === 'validation_failed');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- fix pass: asset race, op id case, replay safety, honest checks, no local paths stored ----
const sameBytes = (file, bytes) => fs.existsSync(file) && sha256(fs.readFileSync(file)) === sha256(bytes);
const assetRows = (opId) => db.all("SELECT * FROM assets WHERE meta_json LIKE ?", `%${opId}%`);

test('a save that loses the race with another payload cannot overwrite the winner\'s photo or staged files', async () => {
  const [dirA, dirB] = [scratch(), scratch()];
  const opId = nextOp();
  const [bytesA, bytesB] = [flatPng([1, 2, 3]), flatPng([4, 5, 6])];
  const uploadsBefore = fs.readdirSync(paths.uploads);
  // the loser has passed its first check (no post yet) when the winner saves; it then stages over the winner's files
  const lookupThenWinnerSaves = async () => {
    await saveImport({ db, opId, post: t4WithPhoto(dirB, bytesB), art: writeArt(dirB, 10), lookup });
    return lookup();
  };
  const loser = saveImport({ db, opId, post: t4WithPhoto(dirA, bytesA), art: writeArt(dirA, 10), lookup: lookupThenWinnerSaves });
  await assert.rejects(loser, failing('operation_payload_mismatch', 409));
  assert.deepEqual(rows(opId), { posts: 1, assets: 1, jobs: 1 });
  const [asset] = assetRows(opId);
  assert.ok(sameBytes(asset.path, bytesB), 'the winner\'s photo is intact');
  assert.equal(fs.readdirSync(paths.uploads).length, uploadsBefore.length + 1, 'the loser left no photo file');
  assert.equal(staged(opId).length, 1, 'the loser left no staged folder');
  for (const d of [dirA, dirB]) fs.rmSync(d, { recursive: true, force: true });
});

test('two saves at once with the same operation id and different payloads: one wins, one is refused, nothing is mixed', async () => {
  const [dirA, dirB] = [scratch(), scratch()];
  const opId = nextOp();
  const [bytesA, bytesB] = [flatPng([1, 2, 3]), flatPng([4, 5, 6])];
  const results = await Promise.allSettled([
    saveImport({ db, opId, post: t4WithPhoto(dirA, bytesA), art: writeArt(dirA, 10), lookup }),
    saveImport({ db, opId, post: t4WithPhoto(dirB, bytesB), art: writeArt(dirB, 10), lookup }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.ok(failing('operation_payload_mismatch', 409)(results.find((r) => r.status === 'rejected').reason));
  assert.deepEqual(rows(opId), { posts: 1, assets: 1, jobs: 1 });
  const winner = results.find((r) => r.status === 'fulfilled').value;
  const [asset] = assetRows(opId);
  assert.ok(sameBytes(asset.path, winner.post.generation.import.manifest.assets[0].sha === sha256(bytesA) ? bytesA : bytesB));
  assert.equal(staged(opId).length, 1);
  assert.equal((await runImportChecks({ db, postId: winner.post.id })).importStatus, 'verified');
  for (const d of [dirA, dirB]) fs.rmSync(d, { recursive: true, force: true });
});

test('an operation id differing only in letter case is the same operation (one folder on Windows)', async () => {
  const dir = scratch();
  const input = { db, post: t4Post(), art: writeArt(dir, 10), lookup };
  const first = await saveImport({ ...input, opId: 'Op_Case_0001' });
  const again = await saveImport({ ...input, opId: 'OP_CASE_0001' });
  assert.equal(again.replayed, true);
  assert.equal(again.post.id, first.post.id);
  assert.equal(first.post.generation.import.opId, 'op_case_0001');
  assert.deepEqual(rows('op_case_0001'), { posts: 1, assets: 0, jobs: 1 });
  assert.deepEqual(fs.readdirSync(path.join(paths.media, 'image-posts')).filter((n) => n.toLowerCase() === 'op_case_0001'), ['op_case_0001']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a replay repairs a damaged staged file in place: the committed folder is never removed', async () => {
  const dir = scratch();
  const input = { db, opId: nextOp(), post: t4Post(), art: writeArt(dir, 10), lookup };
  const { post } = await saveImport(input);
  const folder = path.join(paths.media, ...post.renderDir.split('/'));
  fs.writeFileSync(path.join(folder, 'keep.txt'), 'marker');
  fs.appendFileSync(path.join(folder, '03.jpg'), 'x');
  const again = await saveImport(input);
  assert.equal(again.replayed, true);
  assert.equal(fs.readFileSync(path.join(folder, 'keep.txt'), 'utf8'), 'marker', 'the folder was not replaced');
  assert.equal((await runImportChecks({ db, postId: post.id })).importStatus, 'verified');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a failure on a replay leaves the committed post, its staged folder and its photo alone', async () => {
  const dir = scratch();
  const input = { db, opId: nextOp(), post: postWithPhoto(dir), art: writeArt(dir, 10), lookup };
  const { post } = await saveImport(input);
  const [asset] = assetRows(input.opId);
  const folder = path.join(paths.media, ...post.renderDir.split('/'));
  fs.rmSync(asset.path); // the replay puts the photo back, then fails
  fs.appendFileSync(path.join(folder, '02.png'), 'x');
  await assert.rejects(saveImport({ ...input, hooks: { afterStage: () => { throw new Error('replay boom'); } } }), /replay boom/);
  assert.deepEqual(rows(input.opId), { posts: 1, assets: 1, jobs: 1 });
  assert.ok(fs.existsSync(asset.path), 'the photo a row uses stays');
  assert.ok(fs.existsSync(folder), 'the folder a post uses stays');
  assert.equal((await saveImport(input)).replayed, true);
  assert.equal((await runImportChecks({ db, postId: post.id })).importStatus, 'verified');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checks: a file that cannot be read is an error to retry, not "missing"; an empty slide list fails', async () => {
  const dir = scratch();
  const { post } = await saveImport({ db, opId: nextOp(), post: t4Post(), art: writeArt(dir, 10), lookup });
  const file = path.join(paths.media, ...post.slides[1].jpg.split('/'));
  const bytes = fs.readFileSync(file);
  fs.rmSync(file);
  fs.mkdirSync(file); // reading a folder as a file: EISDIR, not ENOENT
  await assert.rejects(runImportChecks({ db, postId: post.id }), (e) => e.code === 'EISDIR' || e.code === 'EPERM');
  assert.equal(getImagePost(db, post.id).generation.import.checks, 'pending', 'nothing was decided');
  fs.rmdirSync(file);
  fs.writeFileSync(file, bytes);
  db.run("UPDATE image_posts SET slides_json = '[]' WHERE id = ?", post.id);
  const empty = await runImportChecks({ db, postId: post.id });
  assert.equal(empty.generation.import.checks, 'failed');
  assert.match(empty.generation.import.problems[0], /slides/i);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checks: last_error is set only when an approval is taken back, and cleared when a later check passes', async () => {
  const dir = scratch();
  const { post } = await saveImport({ db, opId: nextOp(), post: t4Post(), art: writeArt(dir, 10), lookup });
  const file = path.join(paths.media, ...post.slides[4].jpg.split('/'));
  const bytes = fs.readFileSync(file);
  fs.appendFileSync(file, 'x');
  const inReview = await runImportChecks({ db, postId: post.id });
  assert.equal(inReview.generation.import.checks, 'failed');
  assert.equal(inReview.lastError, null, 'nothing was taken back, so no error text');
  fs.writeFileSync(file, bytes);
  await runImportChecks({ db, postId: post.id });
  await approveImagePost(db, post.id);
  fs.appendFileSync(file, 'x');
  const sent = await runImportChecks({ db, postId: post.id });
  assert.equal(sent.state, 'review');
  assert.match(sent.lastError, /Slide 5/);
  fs.writeFileSync(file, bytes);
  const fixed = await runImportChecks({ db, postId: post.id });
  assert.equal(fixed.importStatus, 'verified');
  assert.equal(fixed.lastError, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('checks: a changed or missing photo is found too', async () => {
  const dir = scratch();
  const opId = nextOp();
  const { post } = await saveImport({ db, opId, post: postWithPhoto(dir), art: writeArt(dir, 10), lookup });
  const [asset] = assetRows(opId);
  fs.appendFileSync(asset.path, 'x');
  const r = await runImportChecks({ db, postId: post.id });
  assert.equal(r.generation.import.checks, 'failed');
  assert.match(r.generation.import.problems.join(' '), /Picture @photo/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('what is stored holds hashes and captions only: no local path, no copy of the post', async () => {
  const dir = scratch();
  const { post } = await saveImport({ db, opId: nextOp(), post: postWithPhoto(dir), art: writeArt(dir, 10), lookup });
  const text = JSON.stringify(getImagePost(db, post.id).generation);
  assert.ok(!text.includes(dir) && !text.includes(dir.replace(/\\/g, '/')) && !text.includes(dir.replace(/\\/g, '\\\\')), 'no scratch path');
  const m = getImagePost(db, post.id).generation.import.manifest;
  assert.equal(m.post, undefined);
  assert.equal(m.slides.length, 10);
  assert.equal(m.assets[0].name, 'photo');
  assert.equal(m.assets[0].file, undefined);
  assert.match(m.slides[0].pngSha, /^[0-9a-f]{64}$/);
  fs.rmSync(dir, { recursive: true, force: true });
});
