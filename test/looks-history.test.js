// P1D D2: lookSamples(db, look) reads how long each look took in his own earlier runs (read only). The samples feed estimateLook.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { allSamples, lookSamples } from '../src/looks/history.js';
import { estimateLook } from '../src/looks/estimate.js';
import { HISTORY_KEEP } from '../src/looks/limits.js';
import { LOOK_KEYS } from '../src/looks/catalog.js';
import { insertEpisode, insertStep } from '../src/riso/steps-store.js';

const BASE = Date.UTC(2026, 11, 1);
const iso = (minutes) => new Date(BASE + minutes * 60_000).toISOString();

/** One job row; `ran` = [startMinute, finishMinute]. */
function job(db, n, { type = 'shot.render', status = 'succeeded', payload = {}, result = null, ran = [n, n + 1] }) {
  db.run(
    'INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at, started_at, finished_at, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    `job_h${n}`, type, JSON.stringify(payload), status, iso(0), iso(0), iso(0), ran[0] === null ? null : iso(ran[0]), ran[1] === null ? null : iso(ran[1]), result === null ? null : JSON.stringify(result),
  );
}
const shot = (look, seconds) => ({ payload: { contentId: 'cnt_1', lineId: 's1', look, textHash: 'h' }, result: { seconds } });

function clipRun(db, n, { status = 'done', tasks = [{ sceneId: 's1', seconds: 5 }], started = iso(n), finished = iso(n + 4) } = {}) {
  db.run(
    "INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at, started_at, finished_at) VALUES (?, 'cnt_1', 'ver_1', 'e', 'm', ?, ?, ?, ?, ?, ?)",
    `acr_h${n}`, status, JSON.stringify(tasks), iso(0), iso(0), started, finished,
  );
}

function stillsStep(db, episodeId, n, { status = 'done', kind = 'stills', result = { count: 4 }, minutes = 8 } = {}) {
  const step = insertStep(db, { episodeId, kind, status, inputKey: `k${n}` });
  db.run('UPDATE riso_steps SET result_json = ?, created_at = ?, updated_at = ? WHERE id = ?', result === null ? null : JSON.stringify(result), iso(n), iso(n + minutes), step.id);
}

const fresh = () => freshDb('looks-history');

test('an empty database gives no samples for any look, so every estimate says "no history yet"', () => {
  const db = fresh();
  for (const look of LOOK_KEYS) {
    const samples = lookSamples(db, look);
    assert.deepEqual(samples, [], look);
    if (look !== 'face' && look !== 'text') assert.equal(estimateLook({ look, shotSeconds: 6, samples }).label, 'no history yet', look);
  }
});

test('an unknown look gives nothing', () => {
  const db = fresh();
  for (const look of ['nope', '', null, undefined, '__proto__', 'constructor']) assert.deepEqual(lookSamples(db, look), []);
});

test('face and text are instant: no samples even when a job names them', () => {
  const db = fresh();
  job(db, 1, shot('face', 4));
  job(db, 2, shot('text', 4));
  assert.deepEqual(lookSamples(db, 'face'), []);
  assert.deepEqual(lookSamples(db, 'text'), []);
});

test('shot.render jobs: seconds from the result, ms from start to finish, only its own look, only succeeded ones', () => {
  const db = fresh();
  job(db, 1, { ...shot('screen', 6), ran: [10, 12] });
  job(db, 2, { ...shot('screen', 4), ran: [20, 21] });
  job(db, 3, { ...shot('3d', 5), ran: [30, 40] });
  job(db, 4, { ...shot('screen', 6), status: 'failed', ran: [50, 55] });
  job(db, 5, { ...shot('screen', 6), status: 'running', ran: [60, null] });
  job(db, 6, { ...shot('screen', 6), status: 'queued', ran: [null, null] });
  const samples = lookSamples(db, 'screen');
  assert.deepEqual(samples.map(({ look, seconds, ms }) => ({ look, seconds, ms })), [
    { look: 'screen', seconds: 6, ms: 120_000 },
    { look: 'screen', seconds: 4, ms: 60_000 },
  ]);
  assert.deepEqual(samples.map((s) => s.at), [iso(12), iso(21)], 'oldest first, `at` = when it finished');
  assert.equal(estimateLook({ look: 'screen', shotSeconds: 6, samples }).basis, 'history');
});

test('a shot job without a usable length or time is not a sample', () => {
  const db = fresh();
  job(db, 1, { ...shot('screen', 0) });
  job(db, 2, { payload: { look: 'screen' }, result: {} });
  job(db, 3, { payload: { look: 'screen' }, result: null });
  job(db, 4, { ...shot('screen', 5), ran: [null, 9] });
  job(db, 5, { ...shot('screen', 5), ran: [9, 9] });
  job(db, 6, { ...shot('screen', 5), ran: [9, 3] });
  assert.deepEqual(lookSamples(db, 'screen'), []);
});

test('3D: range previews of the reel engine count (seconds = the range), full renders and failed runs do not', () => {
  const db = fresh();
  job(db, 1, { type: 'engine.reels', payload: { mode: 'preview', range: { start: 2, end: 8 } }, ran: [0, 3] });
  job(db, 2, { type: 'engine.reels', payload: { mode: 'preview' }, ran: [10, 20] });
  job(db, 3, { type: 'engine.reels', payload: { mode: 'preview', range: { start: 0, end: 4 } }, status: 'failed', ran: [30, 31] });
  job(db, 4, { type: 'engine.reels', payload: { mode: 'preview', range: { start: 5, end: 5 } }, ran: [40, 41] });
  job(db, 5, { ...shot('3d', 7), ran: [50, 52] });
  const samples = lookSamples(db, '3d');
  assert.deepEqual(samples.map(({ seconds, ms }) => [seconds, ms]), [[6, 180_000], [7, 120_000]]);
});

test('AI clip: finished runs only; seconds = every clip of the run, ms = the run', () => {
  const db = fresh();
  clipRun(db, 1, { tasks: [{ sceneId: 's1', seconds: 5 }, { sceneId: 's2', seconds: 3 }] });
  clipRun(db, 10, { status: 'failed' });
  clipRun(db, 20, { status: 'running', finished: null });
  clipRun(db, 30, { tasks: [] });
  clipRun(db, 40, { started: null });
  const samples = lookSamples(db, 'clip');
  assert.equal(samples.length, 1);
  assert.deepEqual([samples[0].seconds, samples[0].ms, samples[0].look], [8, 240_000, 'clip']);
});

test('Paper drawing: a finished stills run gives its time for each line; other steps and empty runs do not', () => {
  const db = fresh();
  const ep = insertEpisode(db, { reelRel: 'r1', series: 's', number: 1, title: 't', manifestSha: 'm' });
  stillsStep(db, ep.id, 1, { minutes: 8, result: { count: 4 } });
  stillsStep(db, ep.id, 20, { status: 'accepted', minutes: 6, result: { count: 3 } });
  stillsStep(db, ep.id, 30, { status: 'failed' });
  stillsStep(db, ep.id, 40, { kind: 'voice' });
  stillsStep(db, ep.id, 50, { result: { count: 0 } });
  stillsStep(db, ep.id, 60, { result: null });
  const samples = lookSamples(db, 'riso');
  assert.deepEqual(samples.map((s) => [s.look, s.ms]), [['riso', 120_000], ['riso', 120_000]]);
  assert.equal(samples.every((s) => s.seconds === undefined), true, 'Paper is timed per line, not per second');
  assert.equal(estimateLook({ look: 'riso', shotSeconds: 6, samples }).minutes, 2);
});

test('only the last HISTORY_KEEP runs come back, oldest first', () => {
  const db = fresh();
  for (let i = 1; i <= HISTORY_KEEP + 5; i += 1) job(db, i, { ...shot('screen', 6), ran: [i * 10, i * 10 + 1] });
  const samples = lookSamples(db, 'screen');
  assert.equal(samples.length, HISTORY_KEEP);
  assert.equal(samples[0].at, iso(61), 'run 6 (finished at minute 61) is the oldest kept');
  assert.equal(samples.at(-1).at, iso((HISTORY_KEEP + 5) * 10 + 1));
  assert.deepEqual(samples.map((s) => s.at), [...samples.map((s) => s.at)].sort());
});

test('damaged JSON in a row is skipped, never thrown', () => {
  const db = fresh();
  db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at, started_at, finished_at, result_json) VALUES ('job_bad', 'shot.render', '{not json', 'succeeded', ?, ?, ?, ?, ?, '{also bad')", iso(0), iso(0), iso(0), iso(1), iso(2));
  db.run("INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at, started_at, finished_at) VALUES ('acr_bad', 'c', 'v', 'e', 'm', 'done', 'nope', ?, ?, ?, ?)", iso(0), iso(0), iso(1), iso(2));
  for (const look of LOOK_KEYS) assert.deepEqual(lookSamples(db, look), []);
});

test('allSamples reads every table once: shot.render is one query for every look, and the answer equals lookSamples', () => {
  const db = fresh();
  job(db, 1, { ...shot('screen', 6), ran: [10, 12] });
  job(db, 2, { ...shot('3d', 5), ran: [30, 40] });
  job(db, 3, { ...shot('clip', 4), ran: [50, 52] });
  clipRun(db, 4);
  const sqls = [];
  const spy = { ...db, all: (sql, ...p) => { sqls.push(sql); return db.all(sql, ...p); } };
  const all = allSamples(spy);
  assert.equal(sqls.filter((s) => s.includes("type = ?")).length, 2, 'one read of shot.render and one of engine.reels');
  assert.equal(sqls.length, 4, 'shot.render, engine.reels, ai_clip_runs, riso_steps');
  assert.deepEqual(Object.keys(all).sort(), [...LOOK_KEYS].sort());
  for (const look of LOOK_KEYS) assert.deepEqual(all[look], lookSamples(db, look), look);
  assert.equal(all.screen.length, 1);
  assert.equal(all['3d'].length, 1);
  assert.equal(all.clip.length, 2, 'a clip shot and a finished clip run');
});

test('reading changes nothing and the answer is frozen', () => {
  const db = fresh();
  job(db, 1, shot('screen', 6));
  clipRun(db, 2);
  const before = JSON.stringify([db.all('SELECT * FROM jobs'), db.all('SELECT * FROM ai_clip_runs')]);
  for (const look of LOOK_KEYS) {
    const samples = lookSamples(db, look);
    assert.ok(Object.isFrozen(samples));
    assert.ok(samples.every((s) => Object.isFrozen(s)));
  }
  assert.equal(JSON.stringify([db.all('SELECT * FROM jobs'), db.all('SELECT * FROM ai_clip_runs')]), before);
});
