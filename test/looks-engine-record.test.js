// What made the shot a line uses (the engine and its version identity), read from the records the app keeps: Paper = the pack of the
// stills step, 3D = the identity of the kit the engine job ran, AI clip = the model, a page = the day it was captured, a file he chose
// = not recorded. Nothing known is said as null, never guessed. Additive: the script package does not change.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-engine-record.test.js
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { kitId } from '../src/reels/kit-id.js';
import { withEngineRecords } from '../src/looks/engine-record.js';
import { makeRiso } from '../src/looks/adapters/riso.js';
import { makeState } from '../src/looks/make-state.js';
import { currentVersion } from '../src/content/store.js';
import { updateStep } from '../src/riso/steps-store.js';
import { OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { finishMaster, plantSaved, queueShotJob, real, routesOf, callRoute } from './looks-master-helpers.js';
import { callPick, fixtureFile, reuseWorld } from './looks-reuse-helpers.js';
import { SHA, risoWorld } from './looks-riso-helpers.js';
import { lineHash } from '../src/looks/text-hash.js';
import { paths } from '../src/config.js';
import { withClipStates } from '../src/looks/clip-rows.js';

const before = process.env.ASM_REELS_PROJECTS_ROOT;
after(() => {
  if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
  else process.env.ASM_REELS_PROJECTS_ROOT = before;
});

const DAY = '2026-12-24T10:00:00.000Z';
const OTHER = 'ffffffffffff';

/** One asset row of the video, as far as the record reads it. */
function asset(db, contentId, { id, kind = 'ai_video', meta = {}, attribution = '' }) {
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, ?, ?, 'x', 'x', 'generated', 'CC0-1.0', ?, 'owned', '', '[]', 0, 1, 0, ?, ?, ?)`,
    id, kind, `${id}.bin`, attribution, contentId, DAY, JSON.stringify(meta),
  );
  return id;
}

const one = (w, shot, over = {}) => withEngineRecords(w.db, [shot], { contentId: w.video.contentId, versionId: w.video.versionId, lines: [], pkg: null, packNow: () => SHA, kitNow: () => OTHER, ...over })[0];
const clipUrl = (w, id) => `/api/content/${w.video.contentId}/clips/${id}`;

test('a Paper shot the app drew: the pack of its stills step; newer only when another pack is active; no identity = not recorded', () => {
  const w = risoWorld('engine-record-paper');
  const run = makeRiso({ activePack: () => ({ sha12: SHA }), root: () => w.root }).start({ db: w.db }, { contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1', look: 'riso', textHash: 'h' });
  const shot = Object.freeze({ lineId: 's1', look: 'riso', state: 'ready' });
  updateStep(w.db, run.runRef, { status: 'done', resultJson: { count: 4, engineSha: SHA } });
  const made = one(w, shot).madeWith;
  assert.deepEqual({ ...made, date: typeof made.date }, { engine: 'Paper', id: SHA, date: 'string', newer: false });
  assert.equal(one(w, shot, { packNow: () => OTHER }).madeWith.newer, true);
  assert.equal(one(w, shot, { packNow: () => null }).madeWith.newer, false, 'no active pack: nothing to compare with');
  updateStep(w.db, run.runRef, { status: 'done', resultJson: { count: 4, engineSha: 'fake' } });
  w.db.run('UPDATE riso_steps SET engine_sha = NULL WHERE id = ?', run.runRef);
  const none = one(w, shot, { packNow: () => OTHER }).madeWith;
  assert.deepEqual([none.id, none.newer], [null, false]);
  assert.equal(shot.madeWith, undefined, 'the shot given in is not changed');
});

test('a file he chose: Paper drawing or Stage clip, the version is not recorded, the day it was added is', () => {
  const w = risoWorld('engine-record-pick');
  const id = asset(w.db, w.video.contentId, { id: 'ast_pick1' });
  for (const [look, route, engine] of [['riso', 'riso-still', 'Paper'], ['riso', 'riso-segment', 'Paper'], ['3d', 'stage-range', 'Stage']]) {
    const out = one(w, { lineId: 's1', look, state: 'none', pick: { route, url: clipUrl(w, id) } });
    assert.deepEqual(out.madeWith, { engine, id: null, date: DAY, newer: false }, route);
  }
});

test('an AI clip: the model that made it (the free engines and Google Cloud), else not recorded', () => {
  const w = risoWorld('engine-record-clip');
  const ltx = asset(w.db, w.video.contentId, { id: 'ast_ltx', meta: { model: 'ltx2_25_22B_distilled', engine: 'ltx' } });
  const veo = asset(w.db, w.video.contentId, { id: 'ast_veo', meta: { veo: { attemptId: 'a' } }, attribution: 'Google Cloud veo-3.1-fast' });
  const bare = asset(w.db, w.video.contentId, { id: 'ast_bare', meta: {}, attribution: 'Made somewhere' });
  const clip = (id) => one(w, { lineId: 's1', look: 'clip', state: 'ready', previewUrl: clipUrl(w, id) }).madeWith;
  assert.deepEqual(clip(ltx), { engine: 'AI clip', id: 'ltx2_25_22B_distilled', date: DAY, newer: false });
  assert.equal(clip(veo).id, 'veo-3.1-fast');
  assert.equal(clip(bare).id, null);
});

test('a page shot: the day the page was captured; a page with no date says so; a line with no page has no record', () => {
  const w = risoWorld('engine-record-page');
  const dated = asset(w.db, w.video.contentId, { id: 'ast_page1', kind: 'image', meta: { capturedAt: '2026-12-20T08:00:00.000Z' } });
  const undated = asset(w.db, w.video.contentId, { id: 'ast_page2', kind: 'image', meta: {} });
  const pkg = (broll) => ({ scenes: [{ id: 's1', ...(broll ? { broll } : {}) }] });
  const shot = { lineId: 's1', look: 'screen', state: 'ready' };
  assert.deepEqual(one(w, shot, { pkg: pkg({ kind: 'page', assetId: dated }) }).madeWith, { engine: 'Page', id: null, date: '2026-12-20T08:00:00.000Z', newer: false });
  assert.equal(one(w, shot, { pkg: pkg({ kind: 'page', assetId: undated }) }).madeWith.date, null);
  assert.equal('madeWith' in one(w, shot, { pkg: pkg(null) }), false);
  for (const look of ['text', 'face', null]) assert.equal('madeWith' in one(w, { lineId: 's1', look, state: 'ready' }), false, String(look));
});

test('the identity of the 3D kit is the digest of its own file list (VENDOR.md); a list that cannot be read is not recorded', () => {
  const md = fs.readFileSync(new URL('../src/reels/engine/VENDOR.md', import.meta.url), 'utf8');
  const block = /<!-- manifest:engine -->\r?\n([\s\S]*?)<!-- \/manifest:engine -->/.exec(md)[1];
  const lines = block.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.endsWith('.md')); // its documents do not change what it draws
  assert.equal(kitId(), crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 12));
  assert.match(kitId(), /^[0-9a-f]{12}$/);
  const empty = path.join(process.env.ASM_TEST_RUN_DIR, 'no-list.md');
  fs.writeFileSync(empty, '# no list here\n');
  assert.equal(kitId(empty), null);
  const list = (doc) => { const file = path.join(process.env.ASM_TEST_RUN_DIR, `list-${doc}.md`); fs.writeFileSync(file, `<!-- manifest:engine -->\n${doc}  BAR.md\naaaa  engine/draw.js\n<!-- /manifest:engine -->\n`); return kitId(file); };
  assert.equal(list('11'), list('22'), 'a change of a document only is not another kit');
  assert.equal(kitId(path.join(process.env.ASM_TEST_RUN_DIR, 'missing.md')), null);
});

const state = (w) => makeState(w.ctx, w.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
const shotOfLine = async (w, lineId) => (await state(w)).shots.find((s) => s.lineId === lineId);

test('a saved 3D shot keeps the identity its engine job ran with; the Make screen says newer only when the kit differs', real, async (t) => {
  for (const [kit, want] of [[OTHER, { id: OTHER, newer: true }], [kitId(), { id: kitId(), newer: false }], [undefined, { id: null, newer: false }]]) {
    const w = reuseWorld(t);
    const entry = queueShotJob(w, { mode: 'master' });
    const done = await finishMaster(w, entry);
    const { file: _file, ...result } = done;
    w.db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify({ ...result, ...(kit ? { kit } : {}) }), entry.job.id);
    const reply = await callRoute(routesOf(w), 'POST', `/api/content/${w.item.id}/shots/s1/promote`, { versionId: w.version.id, jobId: entry.job.id });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const saved = JSON.parse(w.db.get('SELECT meta_json FROM assets WHERE id = ?', reply.body.data.assetId).meta_json).shot;
    assert.equal(saved.origin.kit, kit, 'kept in the manifest only when the job recorded it');
    const made = (await shotOfLine(w, 's1')).madeWith;
    assert.deepEqual({ engine: made.engine, id: made.id, newer: made.newer }, { engine: '3D', ...want });
  }
});

test('a saved shot of an older build (kit commit only) reads as not recorded', real, async (t) => {
  const w = reuseWorld(t);
  await plantSaved(t, w, { lineId: 's1', textHash: lineHash(w.narration('s1')) });
  const made = (await shotOfLine(w, 's1')).madeWith;
  assert.deepEqual([made.engine, made.id, made.newer], ['3D', null, false]);
});

test('a drawing picked on the screen is on its line with its record, and the script package is not changed', real, async (t) => {
  const w = reuseWorld(t);
  const before_ = JSON.stringify(currentVersion(w.db, w.item.id).package);
  const picked = await callPick(routesOf(w), w, 's2', { kind: 'drawing', file: await fixtureFile('png') });
  assert.equal(picked.status, 200, JSON.stringify(picked.body));
  const made = (await shotOfLine(w, 's2')).madeWith;
  assert.deepEqual([made.engine, made.id, made.newer, typeof made.date], ['Paper', null, false, 'string']);
  assert.equal(JSON.stringify(currentVersion(w.db, w.item.id).package), before_);
});

test('an AI clip that went into the video: the new version has no run of it, and it is still its own picture with its model', async () => {
  const w = risoWorld('engine-record-clip-in');
  const id = asset(w.db, w.video.contentId, { id: 'ast_in', meta: { model: 'ltx2_25_22B_distilled' } });
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'mp4');
  w.db.run('UPDATE assets SET path = ? WHERE id = ?', file, id);
  const after = (broll) => withClipStates(w.db, { contentId: w.video.contentId, versionId: 'ver_after_check', shots: [{ lineId: 's1', look: 'clip', state: 'none', previewUrl: null }], pkg: { scenes: [{ id: 's1', narration: 'x', broll }] } })[0];
  const shot = after({ kind: 'ai', assetId: id });
  assert.equal(shot.state, 'none', 'no run of this version');
  assert.equal(shot.previewUrl, clipUrl(w, id));
  assert.equal(one(w, shot).madeWith.id, 'ltx2_25_22B_distilled');
  assert.equal(after({ kind: 'ai', assetId: 'ast_missing' }).previewUrl, null);
  assert.equal(after(null).previewUrl, null);
});

// ---- the record is of the shot the line uses ----
const savedAsset = (w, id, shot) => asset(w.db, w.video.contentId, { id, meta: { shot } });
const threeDShot = (w, textHash, over = {}) => ({ line: { contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1', textHash }, origin: { route: '3d-kit', mode: 'master', template: 'word3d', kit: OTHER, ...over } });
const linesNow = [{ lineId: 's1', look: '3d', textHash: 'now' }];

test('a saved 3D shot of other words is not the record of the line', () => {
  const w = risoWorld('engine-record-old-words');
  savedAsset(w, 'ast_old', threeDShot(w, 'before'));
  assert.equal(one(w, { lineId: 's1', look: '3d', state: 'none' }, { lines: linesNow }).madeWith, undefined);
});

test('a 3D preview with no saved full-size shot: the kit its preview job ran with, else not recorded', () => {
  const w = risoWorld('engine-record-preview');
  const job = (id, result) => w.db.run(
    "INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, result_json, created_at, updated_at) VALUES (?, 'engine.reels', '{}', 'succeeded', 0, 1, 1, ?, ?, ?, ?)",
    id, DAY, JSON.stringify(result), DAY, DAY,
  );
  job('job_withkit', { kit: OTHER });
  job('job_oldbuild', {});
  const made = (id) => one(w, { lineId: 's1', look: '3d', state: 'ready', previewUrl: `/api/engine-reels/preview/${id}` }, { lines: linesNow, kitNow: () => SHA }).madeWith;
  assert.deepEqual(made('job_withkit'), { engine: '3D', id: OTHER, date: DAY, newer: true });
  assert.deepEqual(made('job_oldbuild'), { engine: '3D', id: null, date: DAY, newer: false });
});

test('a drawing chosen for other words does not stand for the drawing made after it', () => {
  const w = risoWorld('engine-record-stale-pick');
  const run = makeRiso({ activePack: () => ({ sha12: SHA }), root: () => w.root }).start({ db: w.db }, { contentId: w.video.contentId, versionId: w.video.versionId, lineId: 's1', look: 'riso', textHash: 'h' });
  updateStep(w.db, run.runRef, { status: 'done', resultJson: { count: 4, engineSha: SHA } });
  const id = asset(w.db, w.video.contentId, { id: 'ast_pick' });
  const shot = { lineId: 's1', look: 'riso', state: 'ready', previewUrl: '/api/content/x/shots/s1/preview?look=riso', pick: { route: 'riso-still', url: clipUrl(w, id) }, saved: { verdict: 'stale', reason: 'words_changed' } };
  assert.equal(one(w, shot).madeWith.id, SHA);
  assert.equal(one(w, { ...shot, state: 'none', previewUrl: null }).madeWith.id, null, 'nothing made after it: the chosen file is still the shot');
});

test('a saved 3D shot that a clip line shows is not called an AI clip', () => {
  const w = risoWorld('engine-record-3d-on-clip');
  savedAsset(w, 'ast_3d', threeDShot(w, 'now'));
  const made = one(w, { lineId: 's1', look: 'clip', state: 'none', previewUrl: clipUrl(w, 'ast_3d') }, { kitNow: () => SHA }).madeWith;
  assert.deepEqual([made.engine, made.id, made.newer], ['3D', OTHER, false]);
});
