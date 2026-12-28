// A face that nobody has measured: what the app knows (src/content/his-face.js), that it looks before a stamp or a print may stand near him, that he stays
// where he filmed himself meanwhile, and that the player says and shows what the finished video does.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { FACE_WHY, faceState } from '../src/content/his-face.js';
import { currentVersion } from '../src/content/store.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { facePython } from '../src/media/take-face.js';
import { faceCaptionZone } from '../src/media/face-caption-zone.js';
import { guessedChin, hisPlace, NOTHING_ABOVE, withStamp } from '../public/v5/features/edit/place.rule.js';
import { shownOver } from '../public/v5/features/edit/over.stage.model.js';
import { standsAs } from '../public/v5/features/edit/over.shape.js';
import { createFaceLook } from '../public/v5/features/edit/edit.face.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { defaultSettings } from './helpers.js';
import { addFile, overWorld } from './over-words-fixture.js';
import { PICTURE } from './v5-over-fixture.js';

const HEAD = { fps: 2, rows: Array.from({ length: 48 }, (_, i) => [i / 2, 0.05, 0, 0.3, 100, 0.5, 0.42, 0.16, 1]) };
const scanned = (w, scan) => w.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.takeFace', json(?)) WHERE kind = 'take_video'", JSON.stringify(scan));
const job = (w, status, at = '2099-01-01T00:00:00.000Z') => w.db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at) VALUES ('job_f', 'takes.face', ?, ?, ?, ?, ?)", JSON.stringify({ contentId: w.item.id }), status, at, at, at);
const state = (w, can = true) => faceState(w.db, w.item.id, currentVersion(w.db, w.item.id).package, { can });

test('what the app knows of his face: measured, not looked for yet, looking, not found, no tool', () => {
  const w = overWorld();
  assert.equal(state(w).state, 'can');
  assert.deepEqual(state(w, false), { state: 'no_tool', why: FACE_WHY.no_tool });
  job(w, 'running');
  assert.deepEqual(state(w), { state: 'looking', job: 'job_f', why: FACE_WHY.looking });
  w.db.run("UPDATE jobs SET status = 'succeeded'");
  assert.deepEqual(state(w), { state: 'not_found', why: FACE_WHY.not_found }, 'it looked and could not read a take');
  w.db.run("UPDATE jobs SET created_at = '2000-01-01T00:00:00.000Z'");
  assert.equal(state(w).state, 'can', 'a take that came after the last look');
  scanned(w, { fps: 2, rows: [] });
  assert.equal(state(w).state, 'not_found', 'every take was read and he is in none');
  scanned(w, HEAD);
  assert.deepEqual(state(w), { state: 'measured' });
});

test('a search that broke off or could read no take is made again by itself once a day, not at each opening', () => {
  const w = overWorld();
  const hours = (n) => new Date(Date.now() - n * 3_600_000).toISOString();
  job(w, 'failed', hours(1));
  const ended = (status, result, at) => w.db.run('UPDATE jobs SET status = ?, result_json = ?, created_at = ?', status, result && JSON.stringify(result), at);
  w.db.run("UPDATE assets SET created_at = ? WHERE kind = 'take_video'", hours(48));
  for (const [status, result] of [['failed', null], ['cancelled', null], ['succeeded', { scanned: 0, failed: 2 }], ['succeeded', { scanned: 1, failed: 1 }]]) {
    ended(status, result, hours(1));
    assert.deepEqual(state(w), { state: 'not_found', why: FACE_WHY.again }, `${status}: not again today`);
    assert.equal(state(w, false).state, 'no_tool');
    ended(status, result, hours(25));
    assert.deepEqual(state(w), { state: 'can', why: FACE_WHY.looking }, `${status}: once more the next day`);
  }
  ended('succeeded', { scanned: 2, failed: 0 }, hours(25));
  assert.deepEqual(state(w), { state: 'not_found', why: FACE_WHY.not_found }, 'every take was read: it looked');
  ended('failed', null, hours(1));
  w.db.run("UPDATE assets SET created_at = ? WHERE id = 'tk_b'", hours(0));
  assert.equal(state(w).state, 'can', 'a take that came since then is looked at now');
});

test('the page may ask for it: one job, and none where there is nothing to look for', async () => {
  const w = overWorld();
  const router = createRouter();
  registerTakes(router, { db: w.db, secrets: null });
  const ask = async () => {
    const u = new URL(`http://127.0.0.1/api/content/${w.item.id}/takes/face`);
    const { handler, params } = router.match('POST', u.pathname);
    const reply = {};
    const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
    try { await handler(Readable.from([]), res, params, u); } catch (err) { fail(res, err); }
    return reply;
  };
  job(w, 'queued');
  const going = await ask();
  assert.deepEqual([going.status, going.body.data.id], [200, 'job_f']);
  const count = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'takes.face'").n;
  if (facePython()) {
    w.db.run("UPDATE jobs SET status = 'failed'");
    assert.deepEqual([(await ask()).status, count()], [409, 1], 'one that failed just now: not again today');
    w.db.run("UPDATE jobs SET created_at = '2000-01-01T00:00:00.000Z'");
    assert.deepEqual([(await ask()).status, (await ask()).status, count()], [202, 200, 2], 'one that failed before: once more');
    w.db.run("DELETE FROM jobs WHERE id <> 'job_f'");
  }
  scanned(w, HEAD);
  assert.equal((await ask()).status, 409);
  assert.equal(count(), 1);
});

test('it is asked of the draft, which is what the page shows: a take that only the draft uses is looked at', async () => {
  const w = overWorld();
  scanned(w, HEAD);
  const router = createRouter();
  registerTakes(router, { db: w.db, secrets: null });
  getEditorDraft(w.db, w.item.id);
  addFile(w.db, w.item.id, 'tk_new', 'take_video', { meta: { takeLook: { seconds: 24 } } });
  const row = w.db.get('SELECT project_json FROM edit_drafts WHERE content_id = ?', w.item.id);
  w.db.run('UPDATE edit_drafts SET project_json = ? WHERE content_id = ?', row.project_json.replaceAll('"takeId":"tk_a"', '"takeId":"tk_new"').replaceAll('"takeId":"tk_b"', '"takeId":"tk_new"'), w.item.id);
  assert.equal(faceState(w.db, w.item.id, getEditorDraft(w.db, w.item.id).project.package, { can: true }).state, 'can');
  job(w, 'queued');
  const u = new URL(`http://127.0.0.1/api/content/${w.item.id}/takes/face`);
  const { handler, params } = router.match('POST', u.pathname);
  const reply = {};
  await handler(Readable.from([]), { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } }, params, u);
  assert.deepEqual([reply.status, reply.body.data.id], [200, 'job_f']);
});

test('a stamp or a print over a head that nobody measured: he stays as he filmed himself', () => {
  for (const above of [withStamp(NOTHING_ABOVE), { ...NOTHING_ABOVE, hair: 590 }]) {
    const place = hisPlace({ iw: 1080, ih: 1920, focusY: 0.4, above });
    assert.deepEqual([place.shift, place.cropY, place.measured], [0, 0, false]);
  }
});

test('while nobody measured it, captions keep clear of where his mouth can be: at the usual height nothing changes, where he stands low they go under his chin', () => {
  const settings = defaultSettings();
  const bottom = (above) => faceCaptionZone(settings, { face: true, faceMeasured: true, chin: guessedChin(hisPlace({ iw: 1080, ih: 1920, focusY: 0.4, above })) }).safeBottom;
  assert.equal(bottom(NOTHING_ABOVE), settings.production.safeArea.bottom);
  assert.ok(1920 - bottom({ ...NOTHING_ABOVE, cards: true }) > 1650, 'cards bring him down');
});

test('a print from before stands above him in the player and in the video, until his head is measured', () => {
  assert.deepEqual([standsAs('print', false), standsAs('print', true), standsAs('full', false)], ['above', 'print', 'full']);
  const words = Array.from({ length: 12 }, (_, i) => ({ text: `w${i}`, start: i / 2, end: i / 2 + 0.4 }));
  const pkg = {
    takePlan: { engine: 'lines', lines: [{ id: 'l1', sceneId: 's1', takeId: 'tk1', status: 'kept', text: words.map((w) => w.text).join(' '), start: 0, end: 5.9 }] },
    scenes: [{ id: 's1', role: 'context' }],
    editSettings: { inserts: [{ takeId: 'tk1', by: 'owner', look: 'file', fromWord: 2, toWord: 6, from: 1, to: 3.4, file: { assetId: PICTURE.id, start: 0, place: 'print' } }] },
  };
  const doc = buildDoc({ pkg, take: { id: 'tk1', words }, rules: pauseRules(1.4) });
  const clock = outputClock(doc, { rules: pauseRules(1.4) });
  const known = new Map([[PICTURE.id, PICTURE]]);
  const places = (measured) => shownOver(doc, clock, known, {}, measured).map((x) => x.place);
  assert.deepEqual([places(true), places(false)], [['print'], ['above']]);
});

test('the page looks once when it opens, waits for the job, and reads the draft again when it is done', async () => {
  const said = [];
  let left = 2;
  const calls = { lookForFace: async (id) => { said.push(`ask ${id}`); return { id: 'job_1' }; }, job: async (id) => { said.push(id); left -= 1; return { status: left > 0 ? 'running' : 'succeeded' }; } };
  const timers = { setTimeout: (go) => { go(); return 1; }, clearTimeout() {} };
  const made = (face) => createFaceLook({ calls, id: 'cnt_1', face: () => face, again: () => said.push('again'), signal: new AbortController().signal, timers });
  const look = made({ state: 'can' });
  await look.check();
  await look.check();
  assert.deepEqual(said, ['ask cnt_1', 'job_1', 'job_1', 'again']);
  said.length = 0;
  await made({ state: 'looking', job: 'job_2' }).check();
  assert.deepEqual(said, ['job_2', 'again'], 'one that runs already is only waited for');
  said.length = 0;
  for (const s of ['measured', 'not_found', 'no_tool']) await made({ state: s }).check();
  await made(undefined).check();
  assert.deepEqual(said, []);
});

test('a search that fails is not started again while the page is open: the next opening does', async () => {
  let asked = 0;
  const calls = { lookForFace: async () => { asked += 1; return { id: 'job_1' }; }, job: async () => ({ status: 'failed' }) };
  const open = () => {
    const look = createFaceLook({ calls, id: 'cnt_1', face: () => ({ state: 'can' }), again: () => look.check(), signal: new AbortController().signal });
    return look;
  };
  const page = open();
  await page.check();
  for (let n = 0; n < 5; n += 1) await page.check();
  assert.equal(asked, 1);
  await open().check();
  assert.equal(asked, 2);
});
