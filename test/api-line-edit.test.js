// UI3 step 4, part A: PUT /api/content/:id/lines/:lineId (src/web/api-line-edit.js, src/content/line-edit.js): the owner changes
// the words of ONE script line by hand. Rules: laptop only; every refusal comes before any write (a refusal leaves the versions,
// the OK, the posts and the jobs exactly as they were); an OK or a scheduled post is taken back only with `confirm: true`;
// only the edited line differs in the new version; pop-ups on a word that is no longer said are dropped so the package still
// validates; a hand edit never approves, schedules or publishes anything.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { currentVersion, getItem } from '../src/content/store.js';
import { validatePackage } from '../src/content/package-schema.js';
import { RECORDING_PROVIDER } from '../src/content/recording-origin.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerLineEdit } from '../src/web/api-line-edit.js';
import { registerLooks } from '../src/web/api-looks.js';
import { phoneBlocked } from '../src/web/phone.js';
import { quiet } from './p1b-fixtures.js';
import { approvalState, approveAndSchedule, setupScript } from './looks-make-helpers.js';

async function call(router, method, url, body, { phone = false } = {}) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.viaPhone = phone;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

const WORDS = 'Example: an agent decides each step by itself, and a workflow does not.';
const withScene = (id, extra) => (p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === id ? { ...s, ...extra } : s)) });

function setup(opts) {
  const f = setupScript(opts);
  const router = createRouter();
  registerLooks(router, { db: f.db, getSettings: () => f.settings });
  registerLineEdit(router, { db: f.db, getSettings: () => f.settings, secrets: { has: () => false }, log: quiet });
  const put = (lineId, body, o) => call(router, 'PUT', `/api/content/${f.item.id}/lines/${lineId}`, body, o);
  const edit = (lineId, words, extra = {}, o) => put(lineId, { words, versionId: currentVersion(f.db, f.item.id).id, ...extra }, o);
  const renders = () => f.db.all("SELECT * FROM jobs WHERE type = 'content.render'").length;
  return { ...f, router, put, edit, renders, versions: () => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.item.id).n };
}

test('one line changes: only that scene differs, the old version row is intact, the render is queued', async () => {
  const f = setup();
  const before = currentVersion(f.db, f.item.id);
  const rowBefore = f.db.get('SELECT * FROM content_versions WHERE id = ?', before.id);
  const r = await f.edit('s3', `  ${WORDS}  `);
  assert.equal(r.status, 200);
  const d = r.body.data;
  assert.equal(d.versionNo, before.version_no + 1);
  assert.equal(d.queued, true);
  assert.equal(d.approvalTakenBack, false);
  assert.equal(d.postsStopped, 0);
  assert.deepEqual(d.dropped, []);
  const after = currentVersion(f.db, f.item.id);
  assert.equal(d.versionId, after.id);
  assert.equal(after.package.scenes.find((s) => s.id === 's3').narration, WORDS);
  for (const s of before.package.scenes.filter((x) => x.id !== 's3')) assert.deepEqual(after.package.scenes.find((x) => x.id === s.id), s);
  assert.deepEqual({ ...after.package, scenes: [] }, { ...before.package, scenes: [] });
  assert.deepEqual(f.db.get('SELECT * FROM content_versions WHERE id = ?', before.id), rowBefore);
  assert.equal(f.renders(), 1);
  assert.equal(f.db.get('SELECT change_note FROM content_versions WHERE id = ?', after.id).change_note, 'One line changed by hand');
  assert.equal(validatePackage(after.package).ok, true);
});

test('the delivery cue of the line is written again for the new words; the other lines keep theirs', async () => {
  const f = setup();
  const before = currentVersion(f.db, f.item.id).package;
  await f.edit('s2', 'Agents choose their own steps. Workflows do not.');
  const after = currentVersion(f.db, f.item.id).package;
  assert.ok(!after.scenes[1].delivery.cue.includes('useful'));
  assert.equal(after.scenes[1].delivery.cue.replace(/[*/]/g, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ''), 'agents choose their own steps workflows do not');
  assert.equal(after.scenes[2].delivery.cue, before.scenes[2].delivery.cue);
});

test('the same words after trimming write nothing: no version, no job, nothing to confirm', async () => {
  const f = setup();
  approveAndSchedule(f);
  const words = currentVersion(f.db, f.item.id).package.scenes[2].narration;
  const state = approvalState(f.db, f.item.id);
  const r = await f.edit('s3', `\n ${words}  `);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.unchanged, true);
  assert.equal(r.body.data.versionId, currentVersion(f.db, f.item.id).id);
  assert.equal(approvalState(f.db, f.item.id), state);
});

test('a refusal writes nothing', async () => {
  const f = setup();
  const state = approvalState(f.db, f.item.id);
  const vid = currentVersion(f.db, f.item.id).id;
  const cases = [
    ['phone', () => f.edit('s3', WORDS, {}, { phone: true }), 403, 'laptop_only'],
    ['unknown line', () => f.edit('s9', WORDS), 404, 'not_found'],
    ['bad line id', () => f.edit('S 3', WORDS), 404, 'not_found'],
    ['stale version', () => f.put('s3', { words: WORDS, versionId: 'ver_old' }), 409, 'version_stale'],
    ['no version sent', () => f.put('s3', { words: WORDS }), 409, 'version_stale'],
    ['the hook line', () => f.edit('s1', WORDS), 409, 'hook_locked'],
    ['too short', () => f.edit('s3', ' a '), 422, 'validation_failed'],
    ['too long', () => f.edit('s3', 'x'.repeat(401)), 422, 'validation_failed'],
    ['words not a string', () => f.edit('s3', 42), 422, 'validation_failed'],
    ['no words', () => f.put('s3', { versionId: vid }), 422, 'validation_failed'],
  ];
  for (const [name, run, status, code] of cases) {
    const r = await run();
    assert.equal(r.status, status, name);
    assert.equal(r.body.error.code, code, name);
    assert.equal(approvalState(f.db, f.item.id), state, `${name}: nothing written`);
  }
  assert.equal(f.renders(), 0);
});

test('the limits are 2 and 400 letters after trimming', async () => {
  const f = setup();
  const short = await f.edit('s3', ' a ');
  assert.equal(short.body.error.message, 'Write a few words.');
  assert.equal((await f.edit('s3', ' ok ')).status, 200);
  assert.equal((await f.edit('s3', 'y'.repeat(400))).status, 200);
});

test('a video that starts from his recording is refused', async () => {
  const f = setup({ mutate: (p) => ({ ...p, generation: { method: 'manual', provider: RECORDING_PROVIDER, model: null, at: p.generation.at } }) });
  const state = approvalState(f.db, f.item.id);
  const r = await f.edit('s3', WORDS);
  assert.equal(r.status, 409);
  assert.match(r.body.error.message, /recording/i);
  assert.equal(approvalState(f.db, f.item.id), state);
});

test('a post that is being sent or is already on a platform refuses before the question to confirm', async () => {
  for (const state of ['uploading', 'scheduled_remote']) {
    const f = setup();
    approveAndSchedule(f);
    f.db.run('UPDATE posts SET state = ? WHERE content_id = ?', state, f.item.id);
    const before = approvalState(f.db, f.item.id);
    const r = await f.edit('s3', WORDS);
    assert.equal(r.status, 409, state);
    assert.ok(['ended', 'post_in_flight'].includes(r.body.error.code), r.body.error.code);
    assert.equal(approvalState(f.db, f.item.id), before);
  }
});

test('an approved and scheduled video needs confirm: without it the OK and the post stay; with it they are taken back', async () => {
  const f = setup();
  approveAndSchedule(f);
  const state = approvalState(f.db, f.item.id);
  for (const confirm of [undefined, false, 'true', 1, null]) {
    const r = await f.edit('s3', WORDS, confirm === undefined ? {} : { confirm });
    assert.equal(r.status, 409, String(confirm));
    assert.equal(r.body.error.code, 'needs_confirm');
    assert.deepEqual(r.body.error.details, { approved: true, scheduled: true });
    assert.equal(approvalState(f.db, f.item.id), state);
  }
  assert.equal(f.renders(), 0);
  const r = await f.edit('s3', WORDS, { confirm: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.approvalTakenBack, true);
  assert.equal(r.body.data.postsStopped, 1);
  assert.equal(r.body.data.queued, true);
  const item = getItem(f.db, f.item.id);
  assert.equal(item.approved_version_id, null);
  assert.equal(item.state, 'scripted');
  assert.equal(f.db.get("SELECT state FROM posts WHERE id = 'pst_d2'").state, 'cancelled');
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND revoked_at IS NULL", f.item.id).n, 0);
  assert.equal(f.renders(), 1);
});

test('an approved video that is not scheduled also needs confirm, and says so', async () => {
  const f = setup();
  approveAndSchedule(f);
  f.db.run("UPDATE posts SET state = 'draft' WHERE content_id = ?", f.item.id);
  const r = await f.edit('s3', WORDS);
  assert.equal(r.status, 409);
  assert.deepEqual(r.body.error.details, { approved: true, scheduled: false });
  const ok = await f.edit('s3', WORDS, { confirm: true });
  assert.equal(ok.body.data.approvalTakenBack, true);
  assert.equal(ok.body.data.postsStopped, 0);
});

test('a video with no OK needs no confirm, and a hand edit never approves or schedules anything', async () => {
  const f = setup();
  const r = await f.edit('s3', WORDS);
  assert.equal(r.status, 200);
  assert.equal(getItem(f.db, f.item.id).approved_version_id, null);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', f.item.id).n, 0);
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM posts WHERE content_id = ?', f.item.id).n, 0);
});

test('a pop-up on a word that is no longer said is dropped, one on a word still said stays, and the package validates', async () => {
  const f = setup({
    mutate: withScene('s3', { beats: [{ word: 'workflow', text: 'Workflow', kind: 'keyword' }, { word: 'agent', text: 'Agent', kind: 'keyword' }] }),
  });
  const r = await f.edit('s3', 'An agent decides each step by itself.');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.dropped, ['Workflow']);
  const after = currentVersion(f.db, f.item.id).package;
  assert.deepEqual(after.scenes[2].beats.map((b) => b.text), ['Agent']);
  assert.equal(validatePackage(after).ok, true);
});

test('all pop-ups gone leaves no empty beats list', async () => {
  const f = setup({ mutate: withScene('s3', { beats: [{ word: 'workflow', text: 'Workflow', kind: 'keyword' }] }) });
  const r = await f.edit('s3', 'An agent decides each step by itself.');
  assert.equal(r.status, 200);
  assert.equal('beats' in currentVersion(f.db, f.item.id).package.scenes[2], false);
});

test('a motion card keeps its picture but loses the timing word that is no longer said', async () => {
  const f = setup({ mutate: withScene('s2', { broll: { kind: 'motion', motion: { type: 'big', value: 'A useful line', word: 'useful' } } }) });
  const r = await f.edit('s2', 'Agents choose their own steps. Workflows do not.');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.dropped, ['useful']);
  const scene = currentVersion(f.db, f.item.id).package.scenes[1];
  assert.deepEqual(scene.broll.motion, { type: 'big', value: 'A useful line' });
});

test('a replay after the version moved is version_stale and writes nothing', async () => {
  const f = setup();
  const old = currentVersion(f.db, f.item.id).id;
  assert.equal((await f.put('s3', { words: WORDS, versionId: old })).status, 200);
  const state = approvalState(f.db, f.item.id);
  const again = await f.put('s3', { words: `${WORDS} Again.`, versionId: old });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'version_stale');
  assert.equal(approvalState(f.db, f.item.id), state);
});

test('a video that waits for his recording keeps the new words and says what it waits for, with no render queued', async () => {
  const f = setup({ presenter: { mode: 'camera', assetId: null } });
  const r = await f.edit('s3', WORDS);
  assert.equal(r.status, 200);
  assert.match(r.body.data.waitingFor, /camera/);
  assert.equal(r.body.data.queued, undefined);
  assert.equal(f.renders(), 0);
});

test('the phone guard blocks the write and not a read', () => {
  assert.equal(phoneBlocked('PUT', '/api/content/cnt_1/lines/s3'), true);
  assert.equal(phoneBlocked('GET', '/api/content/cnt_1/lines/s3'), false);
});

test('the Script screen reads the version it shows from the looks answer, so it can send it back', async () => {
  const f = setup();
  const read = async () => (await call(f.router, 'GET', `/api/content/${f.item.id}/looks`)).body.data;
  assert.equal((await read()).versionId, currentVersion(f.db, f.item.id).id);
  await f.edit('s3', WORDS);
  const d = await read();
  assert.equal(d.versionId, currentVersion(f.db, f.item.id).id);
  assert.equal(d.lines.find((l) => l.lineId === 's3').narration, WORDS);
});
