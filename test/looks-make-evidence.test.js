// P01 A3: a continuous demo keeps its own proof. Three demo steps on one real page (T2 of the creation fixtures) all stay on Real
// screen through Mix, with their asset, page marks and offsets as they were; a step with no proof of its own says "Capture
// required" and no job, Mix or Next: Check makes up for it; a look he chose on such a step stays, with a source check.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { currentVersion } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerAiPicks } from '../src/web/api-ai-picks.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { applyLooksToVideo } from '../src/looks/apply-service.js';
import { lineEvidence } from '../src/looks/line-evidence.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { quiet } from './p1b-fixtures.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState, setupScript } from './looks-make-helpers.js';

async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.viaPhone = false;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

const STEPS = ['s2', 's3', 's4']; // open, locate, highlight
const FOCUS = { s2: 'overview of the settings page', s3: 'paragraph two of the page', s4: 'line three of the page' };
const OFFSETS = { s2: [0, 4], s3: [4, 9], s4: [9, 13] };

/** A page capture or a screen recording of this video, its file in the test data folder (`file: false` = the row only). */
function asset(db, contentId, { id, kind, file = true }) {
  const dir = path.join(paths.data, 'uploads', 'evidence');
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `${id}.${kind === 'page_still' ? 'png' : 'mp4'}`);
  if (file) fs.writeFileSync(p, Buffer.from('proof'));
  else fs.rmSync(p, { force: true });
  db.run(
    "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, ?, ?, 'proof', 'x', 'owned', 'owned', '[]', ?, ?, '{}')",
    id, kind, p, contentId, nowIso(),
  );
}

const pageOf = (lineId) => ({ kind: 'page', assetId: 'ast_pdf7', page: { marks: [{ text: FOCUS[lineId] }], stamps: [] } });
const recordingOf = (lineId) => ({ kind: 'recording', assetId: `ast_rec_${lineId}`, clipStart: OFFSETS[lineId][0], clipEnd: OFFSETS[lineId][1] });

/**
 * s1 hook, s2-s4 the demo, s5 (and any later line) takeaway. `proof` = 'page' | 'recording'; `middle` = 'same' | 'none' (s3 names
 * no proof) | 'gone' (its file was deleted, the row is there); `elsewhere` = a page on s5 that is not part of the demo.
 */
function setup({ proof = 'page', middle = 'same', elsewhere = false, before = ['screen', 'text', 'screen'] } = {}) {
  const broll = proof === 'page' ? pageOf : recordingOf;
  const f = setupScript({
    mutate: (p) => ({
      ...p,
      scenes: p.scenes.map((s, i) => {
        const role = i === 0 ? 'hook' : i <= 3 ? 'demo' : 'takeaway';
        const { broll: _drop, ...rest } = s;
        const own = STEPS.includes(s.id) && !(s.id === 's3' && middle === 'none') ? { broll: broll(s.id) } : {};
        const other = elsewhere && s.id === 's5' ? { broll: { kind: 'page', assetId: 'ast_other', page: { marks: [{ text: 'another page' }], stamps: [] } } } : {};
        return { ...rest, role, ...own, ...other };
      }),
    }),
  });
  assert.ok(f.pkg.scenes.length >= 5, 'the fixture needs five lines');
  const id = f.item.id;
  if (proof === 'page') asset(f.db, id, { id: 'ast_pdf7', kind: 'page_still' });
  else for (const s of STEPS) asset(f.db, id, { id: `ast_rec_${s}`, kind: 'screen_recording', file: !(s === 's3' && middle === 'gone') });
  if (proof === 'page' && middle === 'gone') {
    // s3 names its own capture, whose file was deleted (the row is still there)
    const pkg = currentVersion(f.db, id).package;
    const scenes = pkg.scenes.map((s) => (s.id === 's3' ? { ...s, broll: { ...pageOf('s3'), assetId: 'ast_pdf7_s3' } } : s));
    f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes }), f.version.id);
    asset(f.db, id, { id: 'ast_pdf7_s3', kind: 'page_still', file: false });
  }
  if (elsewhere) asset(f.db, id, { id: 'ast_other', kind: 'page_still' });
  const pkg = currentVersion(f.db, id).package;
  const entries = STEPS.map((lineId, i) => ({ lineId, look: before[i] })).filter((e) => e.look).map((e) => {
    const s = pkg.scenes.find((x) => x.id === e.lineId);
    return { ...e, reason: '', textHash: lineHash(s.narration), words: wordsOf(s.narration), rev: 0 };
  });
  applyPlan(f.db, { contentId: id, versionId: f.version.id, entries, source: 'ai', actor: 'ai' });
  const router = createRouter();
  const ctx = { db: f.db, getSettings: () => f.settings, secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  registerAiPicks(router, ctx);
  registerShotsMake(router, ctx, registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS }));
  const read = async () => (await call(router, 'GET', `/api/content/${id}/make`)).body.data;
  const seen = async () => {
    const d = await read();
    return { versionId: d.versionId, revs: Object.fromEntries(d.lines.map((l) => [l.lineId, l.rev])) };
  };
  return {
    ...f, id, router, read, seen,
    mix: async (extra = {}) => call(router, 'POST', `/api/content/${id}/looks/mix`, { mode: 'mix', ...(await seen()), ...extra }),
    one: async (look) => call(router, 'POST', `/api/content/${id}/looks/mix`, { mode: 'one', look, ...(await seen()) }),
    remake: async (lineId, look) => call(router, 'POST', `/api/content/${id}/shots/${lineId}/remake`, { versionId: (await seen()).versionId, ...(look ? { look } : {}) }),
    apply: async () => call(router, 'POST', `/api/content/${id}/looks/apply`, { ...(await seen()), confirm: true }),
    undo: (pickId) => call(router, 'POST', `/api/ai-picks/${pickId}/undo?content=${id}`, {}),
    pick: async (lineId, look) => {
      const line = (await read()).lines.find((l) => l.lineId === lineId);
      return call(router, 'PUT', `/api/content/${id}/looks/${lineId}`, { look, rev: line.rev });
    },
    looks: () => Object.fromEntries(listRows(f.db, id).map((r) => [r.line_id, r.look])),
    row: (lineId) => JSON.stringify(listRows(f.db, id).find((r) => r.line_id === lineId) ?? null),
    broll: () => JSON.stringify(currentVersion(f.db, id).package.scenes.map((s) => [s.id, s.broll ?? null])),
    shotJobs: () => f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'shot.render'").n,
    state: () => approvalState(f.db, id),
  };
}

const stepLooks = (f) => STEPS.map((s) => f.looks()[s]);
const evidenceOf = async (f, lineId) => (await f.read()).lines.find((l) => l.lineId === lineId).evidence;

for (const before of [['screen', 'text', 'screen'], ['screen', 'clip', 'text']]) {
  test(`T2: three demo steps on one page stay Real screen after Mix (before ${before.join(', ')}), each with its own marks`, async () => {
    const f = setup({ before });
    const broll = f.broll();
    const versions = f.state();
    const r = await f.mix();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(stepLooks(f), ['screen', 'screen', 'screen']);
    assert.equal(f.broll(), broll, 'asset id, page and focus of every step are as they were');
    assert.equal(f.state(), versions, 'no version, job or approval change');
    for (const s of STEPS) assert.deepEqual(await evidenceOf(f, s), { kind: 'page', status: 'ok' });
  });
}

test('T2 variant 4: the hook and the takeaway still get variety next to the kept demo', async () => {
  const f = setup();
  assert.equal((await f.mix()).status, 201);
  const looks = f.looks();
  assert.ok(looks.s1 && looks.s1 !== 'screen', `hook: ${looks.s1}`);
  assert.ok(looks.s5 && looks.s5 !== 'screen', `takeaway: ${looks.s5}`);
  assert.equal(await evidenceOf(f, 's1'), null, 'a line outside the demo needs no proof');
});

test('T2 variant 1: recordings, offline: kept with their offsets, Remake makes no capture of a recorded step', async () => {
  const f = setup({ proof: 'recording', before: ['text', 'text', 'text'] });
  const broll = f.broll();
  assert.equal((await f.mix()).status, 201);
  assert.deepEqual(stepLooks(f), ['screen', 'screen', 'screen'], 'a recorded step may keep Real screen');
  assert.equal(f.broll(), broll, 'asset ids, offsets and order are as they were');
  const r = await f.remake('s3', 'screen');
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error.code, 'plays_recording');
  assert.equal(f.shotJobs(), 0, 'no web capture is queued when a recording is there');
});

for (const middle of ['none', 'gone']) {
  test(`T2 variant 2 (${middle === 'none' ? 'no proof of its own' : 'file deleted, row kept'}): Capture required on the middle step, nothing borrowed or made`, async () => {
    const f = setup({ middle, elsewhere: true, before: ['screen', null, 'screen'] });
    const broll = f.broll();
    const r = await f.mix();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(f.looks().s3, undefined, 'Mix gives the step no other look in place of its proof');
    assert.ok(r.body.data.notes.some((n) => /capture/i.test(n)), JSON.stringify(r.body.data.notes));
    assert.equal(f.broll(), broll, 'no page is borrowed from another line');
    assert.deepEqual(await evidenceOf(f, 's3'), { kind: middle === 'none' ? null : 'page', status: 'capture_required' });
    const s = f.state();
    for (const look of [undefined, 'screen', 'text']) {
      const remake = await f.remake('s3', look);
      assert.equal(remake.status, 409, `${look}: ${JSON.stringify(remake.body)}`);
      assert.equal(remake.body.error.code, look === undefined ? 'no_look' : 'capture_required');
    }
    assert.equal(f.shotJobs(), 0, 'no job for the step, in any look');
    assert.equal(f.state(), s, 'nothing written');
  });
}

test('T2 variant 2 (no look yet): an AI Text card on a step with no proof of its own is Capture required; Remake with no look says so', async () => {
  const f = setup({ middle: 'none', before: ['screen', 'text', 'screen'] });
  assert.deepEqual(await evidenceOf(f, 's3'), { kind: null, status: 'capture_required' });
  const s = f.state();
  const r = await f.remake('s3');
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error.code, 'capture_required');
  assert.equal(f.shotJobs(), 0, 'no job for the step');
  assert.equal(f.state(), s, 'nothing written');
});

test('T2 through Next: Check: Mix, a Text card on every other line, then Next: Check keeps the three demo pages, one new version, one render', async () => {
  const f = setup();
  assert.equal((await f.mix()).status, 201);
  for (const l of (await f.read()).lines) if (!STEPS.includes(l.lineId)) assert.equal((await f.pick(l.lineId, 'text')).status, 200);
  const before = currentVersion(f.db, f.id).id;
  const versions = () => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.id).n;
  const count = versions();
  const r = await f.apply();
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const after = currentVersion(f.db, f.id);
  assert.notEqual(after.id, before, 'a new script version is current');
  assert.equal(versions(), count + 1, 'exactly one new version');
  for (const s of STEPS) {
    const scene = after.package.scenes.find((x) => x.id === s);
    assert.equal(scene.broll?.kind, 'page', `${s} keeps its page`);
    assert.equal(scene.broll.assetId, 'ast_pdf7');
    assert.deepEqual(scene.broll.page.marks, [{ text: FOCUS[s] }], `${s} keeps its own marks`);
  }
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1, 'exactly one render job');
});

test('Capture required blocks Next: Check with zero writes; the step named in the answer', async () => {
  const f = setup({ middle: 'gone' });
  const s = f.state();
  const r = await f.apply();
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error.code, 'capture_required');
  assert.deepEqual(r.body.error.details.shots, [3]);
  assert.equal(f.state(), s, 'no version, job or approval change');
});

test('T2 variant 3: his Text card on the middle step stays, with a source check; Undo puts back only the rows Mix changed', async () => {
  const f = setup({ before: ['text', 'screen', 'text'] });
  assert.equal((await f.pick('s3', 'text')).status, 200);
  const his = f.row('s3');
  const rows = JSON.stringify(listRows(f.db, f.id));
  const r = await f.mix();
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(stepLooks(f), ['screen', 'text', 'screen']);
  assert.equal(f.row('s3'), his, 'his pick is not touched');
  assert.deepEqual(await evidenceOf(f, 's3'), { kind: 'page', status: 'source_check' });
  assert.ok(r.body.data.notes.some((n) => /source check/i.test(n)), JSON.stringify(r.body.data.notes));
  const undo = await f.undo(r.body.data.pickId);
  assert.equal(undo.status, 200, JSON.stringify(undo.body));
  assert.equal(f.row('s3'), his);
  assert.equal(JSON.stringify(listRows(f.db, f.id).map(({ line_id, look, source }) => ({ line_id, look, source }))),
    JSON.stringify(JSON.parse(rows).map(({ line_id, look, source }) => ({ line_id, look, source }))), 'every row back as it was');
});

test('One look on a demo: his explicit choice is written, every step needs a source check, the proof is kept', async () => {
  const f = setup();
  const broll = f.broll();
  const r = await f.one('text');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(stepLooks(f), ['text', 'text', 'text']);
  assert.equal(f.broll(), broll);
  for (const s of STEPS) assert.deepEqual(await evidenceOf(f, s), { kind: 'page', status: 'source_check' });
  assert.ok(r.body.data.notes.some((n) => /source check/i.test(n)), JSON.stringify(r.body.data.notes));
});

test('lineEvidence: a demo role alone needs no proof; a page he kept in the storyboard does', () => {
  const f = setupScript({ mutate: (p) => ({ ...p, scenes: p.scenes.map((s, i) => ({ ...s, role: i === 0 ? 'hook' : i === 1 || i === 2 ? 'demo' : 'explanation' })) }) });
  const lines = f.pkg.scenes.map((s) => ({ lineId: s.id, role: s.role, look: null, source: null }));
  assert.equal(lineEvidence(f.db, { contentId: f.item.id, pkg: f.pkg, lines }).size, 0, 'role-only examples keep variety');
  const storyboard = { scenes: [{ sceneId: 's2', kind: 'page', by: 'owner', sourceId: 's1' }] };
  const kept = lineEvidence(f.db, { contentId: f.item.id, pkg: { ...f.pkg, storyboard }, lines });
  assert.deepEqual({ ...kept.get('s2') }, { kind: 'page', onDisk: false, required: true, status: 'capture_required' });
  assert.deepEqual({ ...kept.get('s3') }, { kind: null, onDisk: false, required: true, status: 'capture_required' });
  const quote = { scenes: [{ sceneId: 's2', kind: 'page', by: 'owner' }, { sceneId: 's3', kind: 'quote', by: 'owner' }] };
  assert.equal(lineEvidence(f.db, { contentId: f.item.id, pkg: { ...f.pkg, storyboard: quote }, lines }).get('s3').status, 'source_check', 'his kept storyboard card counts as his choice');
});

test('G8: a page whose file was deleted is not "in the video" any more, outside a demo too', async () => {
  const f = setup({ elsewhere: true });
  assert.equal((await f.pick('s5', 'screen')).status, 200);
  const line = async () => (await f.read()).lines.find((l) => l.lineId === 's5');
  assert.equal((await line()).inVideo, true, 'its page file is there');
  fs.rmSync(path.join(paths.data, 'uploads', 'evidence', 'ast_other.png'));
  assert.equal((await line()).inVideo, false, 'the board does not show it ready');
  assert.deepEqual((await line()).evidence, { kind: 'page', status: null }, 'not part of the demo: its proof is named, no Capture required');
});

test('Next: Check rechecks the proof in its last write: a step page removed while the checks ran = 409, nothing written', async () => {
  const f = setup();
  assert.equal((await f.mix()).status, 201);
  for (const l of (await f.read()).lines) if (!STEPS.includes(l.lineId)) assert.equal((await f.pick(l.lineId, 'text')).status, 200);
  const { versionId, revs } = await f.seen();
  const before = f.state();
  let removed = false;
  const beforeWrite = () => { f.db.run("DELETE FROM assets WHERE id = 'ast_pdf7'"); removed = true; };
  await assert.rejects(
    applyLooksToVideo({ db: f.db, settings: f.settings, dataDir: paths.data, secrets: { has: () => false }, log: quiet }, f.id,
      { revs: new Map(Object.entries(revs)), versionId, confirm: true }, { checks: OK_CHECKS, deps: SIGNAL_DEPS, beforeWrite }),
    (err) => err.code === 'capture_required' && err.status === 409 && JSON.stringify(err.details?.shots) === '[2,3,4]',
  );
  assert.ok(removed, 'every outer check passed first');
  assert.equal(f.state(), before, 'no version, job or approval change');
});

/** s5 (outside the demo) plays a recording of its own; `file: false` = its file is gone, the row is there. */
function withRecordingOnS5(f, { file }) {
  const pkg = currentVersion(f.db, f.id).package;
  const scenes = pkg.scenes.map((s) => (s.id === 's5' ? { ...s, broll: { kind: 'recording', assetId: 'ast_rec_s5', clipStart: 0, clipEnd: 3 } } : s));
  f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes }), f.version.id);
  asset(f.db, f.id, { id: 'ast_rec_s5', kind: 'screen_recording', file });
}

test('a recording outside a demo whose file is gone: Make it again and Next: Check both say so, nothing written (no dead end)', async () => {
  const f = setup();
  withRecordingOnS5(f, { file: false });
  assert.equal((await f.mix()).status, 201);
  for (const l of (await f.read()).lines) if (!STEPS.includes(l.lineId)) assert.equal((await f.pick(l.lineId, l.lineId === 's5' ? 'screen' : 'text')).status, 200);
  const s = f.state();
  const remake = await f.remake('s5', 'screen');
  assert.equal(remake.status, 409, JSON.stringify(remake.body));
  assert.equal(remake.body.error.code, 'recording_missing');
  assert.match(remake.body.error.message, /Shot 5/);
  const apply = await f.apply();
  assert.equal(apply.status, 409, JSON.stringify(apply.body));
  assert.equal(apply.body.error.code, 'recording_missing');
  assert.deepEqual(apply.body.error.details.shots, [5]);
  assert.equal(f.shotJobs(), 0);
  assert.equal(f.state(), s, 'no version, job or approval change');
});

test('Next: Check rechecks a played recording in its last write: its file removed while the checks ran = 409, nothing written', async () => {
  const f = setup();
  withRecordingOnS5(f, { file: true });
  assert.equal((await f.mix()).status, 201);
  for (const l of (await f.read()).lines) if (!STEPS.includes(l.lineId)) assert.equal((await f.pick(l.lineId, l.lineId === 's5' ? 'screen' : 'text')).status, 200);
  const { versionId, revs } = await f.seen();
  const before = f.state();
  let removed = false;
  const versions = () => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.id).n;
  const versionsBefore = versions();
  const beforeWrite = () => { fs.rmSync(path.join(paths.data, 'uploads', 'evidence', 'ast_rec_s5.mp4')); removed = true; };
  await assert.rejects(
    applyLooksToVideo({ db: f.db, settings: f.settings, dataDir: paths.data, secrets: { has: () => false }, log: quiet }, f.id,
      { revs: new Map(Object.entries(revs)), versionId, confirm: true }, { checks: OK_CHECKS, deps: SIGNAL_DEPS, beforeWrite }),
    (err) => err.code === 'recording_missing' && err.status === 409 && JSON.stringify(err.details?.shots) === '[5]',
  );
  assert.ok(removed, 'every outer check passed first');
  assert.equal(versions(), versionsBefore, 'no new version');
  assert.equal(f.state(), before, 'no version, job or approval change');
});

/** s3 shows his own media (the Studio editor's "insert media scene": `visual` media, no `broll`). */
function withMediaOnS3(f, label) {
  const pkg = currentVersion(f.db, f.id).package;
  const scenes = pkg.scenes.map((s) => {
    if (s.id !== 's3') return s;
    const { broll: _drop, ...rest } = s;
    return { ...rest, visual: { type: 'media', assetId: 'ast_media_s3', label } };
  });
  f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes }), f.version.id);
  asset(f.db, f.id, { id: 'ast_media_s3', kind: 'screen_recording' });
}

for (const label of ['Real screen recording', 'Illustration']) {
  test(`a demo step that plays his own media (${label}) is its own proof: no Capture required, Next: Check goes through`, async () => {
    const f = setup();
    withMediaOnS3(f, label);
    assert.deepEqual(await evidenceOf(f, 's3'), { kind: 'media', status: 'ok' });
    const r = await f.mix();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(!r.body.data.notes.some((n) => /capture/i.test(n)), JSON.stringify(r.body.data.notes));
    assert.equal(f.looks().s2, 'screen');
    assert.equal(f.looks().s4, 'screen');
    for (const l of (await f.read()).lines) if (!['s2', 's4'].includes(l.lineId)) assert.equal((await f.pick(l.lineId, 'text')).status, 200);
    const apply = await f.apply();
    assert.equal(apply.status, 202, JSON.stringify(apply.body));
  });
}

test('a demo run whose only "proof" is an illustration needs no capture on its other steps', async () => {
  const f = setup({ middle: 'none' });
  for (const id of ['s2', 's4']) {
    const pkg = currentVersion(f.db, f.id).package;
    const scenes = pkg.scenes.map((s) => (s.id === id ? (({ broll: _b, ...rest }) => rest)(s) : s));
    f.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes }), f.version.id);
  }
  withMediaOnS3(f, 'Illustration');
  for (const id of ['s2', 's4']) assert.equal(await evidenceOf(f, id), null, id);
});
