// R3-PORT-4: the parts of the reel engine routes that touch the engine or files: the estimate (a dry run of the engine on a
// snapshot), the preview video (served only from the reel's own cache folder, chosen by the server, never by the browser),
// and the guard in front of every route (session, CSRF token, Origin, phone). The engine runner is a fake.
// No real render, no browser, no server. Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/api-engine-reels-io.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { world, FILES, GOOD } from './engine-reels-world.js';
import { AppError } from '../src/core/errors.js';
import { createGuard } from '../src/web/http.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { SNAPSHOT_FOLDER } from '../src/jobs/engine-reels.js';
import { phoneBlocked } from '../src/web/phone.js';
import { enqueue } from '../src/jobs/queue.js';

const API = '/api/engine-reels';
const NO_PATH = /[A-Za-z]:[\\/]/;
const err = (r) => r.json.error;
const press = (w, kind, extra = {}) => w.call('POST', `${API}/${kind}`, { ...w.body, ...extra });
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(2000, 7)]);
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const snapshots = (w) => (fs.existsSync(path.join(w.scratch, SNAPSHOT_FOLDER)) ? fs.readdirSync(path.join(w.scratch, SNAPSHOT_FOLDER)) : []);

// ---- estimate ----

test('estimate: a dry run of the engine on a snapshot; answers windows and minutes; makes no job; the snapshot is gone after', async (t) => {
  const w = world(t);
  const r = await press(w, 'estimate');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.data, { mode: 'full', windows: { total: 3, cached: 1, toRender: 2 }, minutes: 4.5 });
  assert.equal(w.runs.length, 1);
  const run = w.runs[0];
  assert.equal(run.tool, 'render');
  assert.deepEqual(Object.keys(run.options).sort(), ['dryRun', 'preview']);
  assert.equal(run.options.dryRun, true);
  assert.equal(run.options.preview, false);
  assert.equal(run.reelId, w.reelId, 'the stable reel id, so the cache of the real run is the one measured');
  assert.equal(run.timeoutMs, 60_000, 'the same limit as the dry run inside a job (round 2 L5)');
  assert.equal(run.snapExists, true);
  assert.notEqual(path.dirname(run.specFile), w.realProject, 'the engine reads the snapshot, never the reel folder');
  assert.ok(path.dirname(run.specFile).startsWith(path.join(w.scratch, SNAPSHOT_FOLDER)));
  assert.equal(run.spec.scratch, undefined, 'the sanitised spec');
  assert.equal(w.jobs().length, 0);
  assert.deepEqual(snapshots(w), []);
  assert.doesNotMatch(JSON.stringify(r.json), NO_PATH);
});

test('estimate: the preview size when asked; "full" otherwise; any other mode is refused', async (t) => {
  const w = world(t);
  const p = await press(w, 'estimate', { mode: 'preview' });
  assert.equal(p.status, 200);
  assert.equal(p.json.data.mode, 'preview');
  assert.equal(w.runs[0].options.preview, true);
  assert.equal((await press(w, 'estimate', { mode: 'dry' })).status, 422);
  assert.equal((await press(w, 'estimate', { mode: 'full' })).status, 200);
});

test('estimate: nothing to render means 0 minutes; a reel without a mouth file plans every window', async (t) => {
  const w = world(t);
  w.behave.dry = async () => ({ result: { ...GOOD, windows: { total: 3, cached: 3, rendered: 0 } }, exitCode: 0, progress: {}, tail: [] });
  assert.deepEqual((await press(w, 'estimate')).json.data, { mode: 'full', windows: { total: 3, cached: 3, toRender: 0 }, minutes: 0 });
  const { 'audio/mouth-sched.json': _gone, ...withoutSchedule } = FILES;
  const bare = world(t, { files: withoutSchedule, project: 'bare' });
  const r = await bare.call('POST', `${API}/estimate`, bare.body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.data.windows, { total: 3, cached: 0, toRender: 3 }, 'the mouth file is made first, so every window is made again');
});

test('estimate: an engine failure is a plain message with the right status; the snapshot is removed; a stray Error is not shown', async (t) => {
  const w = world(t);
  w.behave.dry = async () => { throw new AppError('engine_low_disk', 'Not enough free space on C: (100 MB free, needs 600 MB). The app will try again later.', { status: 507, retryable: true }); };
  const low = await press(w, 'estimate');
  assert.equal(low.status, 507);
  assert.equal(err(low).code, 'engine_low_disk');
  assert.match(err(low).message, /Not enough free space/);
  assert.ok(err(low).hint);
  w.behave.dry = async () => { throw new Error('spawn EPERM C:\\Users\\someone\\secret\\node.exe'); };
  const odd = await press(w, 'estimate');
  assert.equal(odd.status, 500);
  assert.doesNotMatch(JSON.stringify(odd.json), /EPERM|secret|node\.exe/);
  w.behave.dry = async () => ({ result: { ...GOOD }, exitCode: 0, progress: {}, tail: [] });
  const none = await press(w, 'estimate');
  assert.equal(none.status, 502, 'a dry run that does not say how many windows there are');
  assert.equal(err(none).code, 'engine_bad_result');
  assert.deepEqual(snapshots(w), []);
});

test('estimate: one at a time (a second press while one runs is refused, then works again)', async (t) => {
  const w = world(t);
  let release;
  w.behave.dry = () => new Promise((resolve) => { release = () => resolve({ result: { ...GOOD, windows: { total: 2, cached: 0, rendered: 0 } }, exitCode: 0, progress: {}, tail: [] }); });
  const first = press(w, 'estimate');
  for (let i = 0; i < 500 && !release; i += 1) await new Promise((r) => setImmediate(r)); // bounded: the handler reaches the fake run within a few ticks
  assert.ok(release, 'the first estimate reached the engine');
  const second = await press(w, 'estimate');
  assert.equal(second.status, 409);
  assert.equal(err(second).code, 'engine_estimate_busy');
  release();
  assert.equal((await first).status, 200);
  w.behave.dry = null;
  assert.equal((await press(w, 'estimate')).status, 200);
});

test('estimate (round 2 L5): the free space is checked BEFORE the copy; a drive that is too full is a plain refusal, nothing is copied and nothing runs', async (t) => {
  const w = world(t, { extraOpts: { _freeMB: () => 300 } });
  const r = await press(w, 'estimate');
  assert.equal(r.status, 507, JSON.stringify(r.json));
  assert.equal(err(r).code, 'engine_low_disk');
  assert.match(err(r).message, /Not enough free space/);
  assert.doesNotMatch(err(r).message, NO_PATH);
  assert.equal(w.runs.length, 0, 'the engine was not started');
  assert.deepEqual(snapshots(w), [], 'no copy of the reel was made');
  const fine = world(t, { extraOpts: { _freeMB: () => 5000 } });
  assert.equal((await press(fine, 'estimate')).status, 200);
});

// ---- the preview video ----

// Strictly later finished_at per job: two jobs made in the same millisecond tied, and the random id then decided
// which one was "newest" (the route orders by finished_at, id), so the M5 sha256-null case failed about half the time.
let lastJobMs = 0;
function previewJob(w, { result = {}, status = 'succeeded' } = {}) {
  const id = `job_prev${Math.random().toString(36).slice(2, 12)}`;
  lastJobMs = Math.max(Date.now(), lastJobMs + 1);
  const now = new Date(lastJobMs).toISOString();
  w.db.run(
    "INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, result_json, created_at, updated_at, finished_at) VALUES (?, 'engine.reels', ?, ?, 1, 1, 6, ?, ?, ?, ?, ?)",
    id, JSON.stringify({ projectDir: w.realProject, specFile: w.realSpec, mode: 'preview' }), status, now,
    JSON.stringify({ mode: 'preview', reelId: w.reelId, previewFile: 'make/preview.mp4', bytes: MP4.length, sha256: sha256(MP4), windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1, gpu: null, ...result }), now, now, now,
  );
  return id;
}
const writePreview = (w, bytes = MP4, reelId = w.reelId) => {
  const dir = path.join(w.scratch, reelId, 'make');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'preview.mp4'), bytes);
};
const get = (w, id, headers = {}, query = '') => w.call('GET', `${API}/preview/${id}${query}`, undefined, { headers });

test('preview video: streamed from the reel cache folder, with the right type; Range works', async (t) => {
  const w = world(t);
  writePreview(w);
  const id = previewJob(w);
  const r = await get(w, id);
  assert.equal(r.status, 200);
  assert.equal(r.headers['Content-Type'], 'video/mp4');
  assert.deepEqual(r.buffer, MP4);
  assert.equal(r.headers['X-Content-Type-Options'], 'nosniff');
  const part = await get(w, id, { range: 'bytes=0-9' });
  assert.equal(part.status, 206);
  assert.deepEqual(part.buffer, MP4.subarray(0, 10));
});

test('preview video: the browser cannot choose the file (a query, a header or a path in the id changes nothing)', async (t) => {
  const w = world(t);
  writePreview(w);
  fs.writeFileSync(path.join(w.base, 'secret.mp4'), Buffer.concat([MP4, Buffer.from('SECRET')]));
  const id = previewJob(w);
  const viaQuery = await get(w, id, {}, `?file=${encodeURIComponent(path.join(w.base, 'secret.mp4'))}&previewFile=../../secret.mp4`);
  assert.equal(viaQuery.status, 200);
  assert.deepEqual(viaQuery.buffer, MP4);
  for (const bad of ['..', '../x', 'job_a/../b', 'job_a%2fb', 'C:\\Windows\\win.ini']) {
    const r = await w.call('GET', `${API}/preview/${encodeURIComponent(bad)}`);
    assert.equal(r.status, 404, bad);
  }
});

test('preview video: a stored result that names another file, another folder or a bad reel id is refused (nothing outside the cache is read)', async (t) => {
  const w = world(t);
  const SECRET = Buffer.concat([MP4, Buffer.from('SECRET')]);
  fs.writeFileSync(path.join(w.base, 'secret.mp4'), SECRET);
  fs.mkdirSync(path.join(w.scratch, 'evil', 'make'), { recursive: true });
  fs.writeFileSync(path.join(w.scratch, 'evil', 'make', 'preview.mp4'), SECRET);
  writePreview(w);
  const hostile = [
    { previewFile: '../../secret.mp4' }, { previewFile: path.join(w.base, 'secret.mp4') }, { previewFile: 'make/../../../secret.mp4' }, { previewFile: 'make\\preview.mp4' },
    { previewFile: 'make/preview.mp4/../../x' }, { previewFile: 'make/other.mp4' }, { previewFile: undefined },
    { reelId: '..' }, { reelId: '..\\..\\x' }, { reelId: 'a/b' }, { reelId: 'evil/../evil' }, { reelId: `${w.reelId}\\..\\evil` }, { reelId: 'C:\\Windows' }, { reelId: 5 }, { reelId: 'con' },
  ];
  for (const result of hostile) {
    const r = await get(w, previewJob(w, { result }));
    assert.ok(!r.buffer.includes('SECRET'), JSON.stringify(result));
    assert.equal(r.status, 404, JSON.stringify(result));
  }
});

test('preview video: not finished, not a preview, not an engine job, no file, a file that is not a video: all refused', async (t) => {
  const w = world(t);
  const running = previewJob(w, { status: 'running' });
  assert.equal((await get(w, running)).status, 404);
  w.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", running); // a running preview of this reel would (rightly) make every older preview 410 (round 2 L9)
  writePreview(w);
  assert.equal((await get(w, previewJob(w, { status: 'failed' }))).status, 404);
  assert.equal((await get(w, previewJob(w, { result: { mode: 'full' } }))).status, 404);
  const other = previewJob(w);
  w.db.run("UPDATE jobs SET type = 'ops.backup' WHERE id = ?", other);
  assert.equal((await get(w, other)).status, 404);
  fs.rmSync(path.join(w.scratch, w.reelId), { recursive: true, force: true });
  const gone = await get(w, previewJob(w));
  assert.equal(gone.status, 404);
  assert.match(err(gone).message, /preview/i);
  writePreview(w, Buffer.from('this is a text file, not a video'));
  assert.equal((await get(w, previewJob(w))).status, 404);
});

test('preview video: a junction in place of the make folder cannot lead outside the cache', async (t) => {
  const w = world(t);
  const outside = path.join(w.base, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'preview.mp4'), Buffer.concat([MP4, Buffer.from('SECRET')]));
  fs.mkdirSync(path.join(w.scratch, w.reelId), { recursive: true });
  fs.symlinkSync(outside, path.join(w.scratch, w.reelId, 'make'), 'junction');
  const r = await get(w, previewJob(w));
  assert.equal(r.status, 404);
  assert.ok(!r.buffer.includes('SECRET'));
});

test('preview video: when a newer preview of the same reel is finished, the older job\'s video is gone (410), not the newer video under the old id', async (t) => {
  const w = world(t);
  writePreview(w);
  const oldId = previewJob(w);
  await new Promise((r) => setTimeout(r, 15));
  const newId = previewJob(w);
  const old = await get(w, oldId);
  assert.equal(old.status, 410);
  assert.match(err(old).message, /newer preview/i);
  assert.equal((await get(w, newId)).status, 200);
});

test('preview video (M5): the file must still be the one THIS job made: another size or other bytes under the same name is 410, never served', async (t) => {
  const w = world(t);
  const mine = previewJob(w); // its result says: MP4.length bytes with the sha256 of MP4
  writePreview(w, Buffer.concat([MP4, Buffer.from('LATER RENDER')])); // a later render of the same reel wrote this file
  const bigger = await get(w, mine);
  assert.equal(bigger.status, 410);
  assert.ok(!bigger.buffer.includes('LATER RENDER'));
  writePreview(w, Buffer.concat([MP4.subarray(0, MP4.length - 6), Buffer.from('OTHER!')])); // the same size, other bytes
  const same = await get(w, mine);
  assert.equal(same.status, 410);
  assert.ok(!same.buffer.includes('OTHER!'));
  assert.match(err(same).message, /replaced|changed|new/i);
  writePreview(w); // the real file is back
  assert.equal((await get(w, mine)).status, 200);
});

test('preview video (M5): a size and a sha256 are checked on every request, so a file replaced after the first one is caught', async (t) => {
  const w = world(t);
  writePreview(w);
  const id = previewJob(w);
  assert.equal((await get(w, id)).status, 200);
  assert.equal((await get(w, id, { range: 'bytes=0-9' })).status, 206);
  writePreview(w, Buffer.concat([MP4.subarray(0, MP4.length - 6), Buffer.from('OTHER!')]));
  assert.equal((await get(w, id)).status, 410);
  assert.equal((await get(w, id, { range: 'bytes=0-9' })).status, 410);
});

test('preview video (M5): a result without a size, or with a bad one, or with a sha256 that is not 64 hex digits offers no video; the engine giving no sha256 (null) still checks the size', async (t) => {
  const w = world(t);
  writePreview(w);
  for (const result of [{ bytes: undefined }, { bytes: -1 }, { bytes: 1.5 }, { bytes: '2008' }, { sha256: undefined }, { sha256: 'zz' }, { sha256: 'A'.repeat(64) }]) {
    const id = previewJob(w, { result });
    const r = await get(w, id);
    assert.equal(r.status, 404, JSON.stringify(result));
    const view = (await w.call('GET', `${API}/jobs/${id}`)).json.data.job;
    assert.equal(view.result.previewUrl ?? null, null, JSON.stringify(result));
  }
  assert.equal((await get(w, previewJob(w, { result: { sha256: null } }))).status, 200, 'no sha256 from the engine: the size still has to match');
  writePreview(w, Buffer.concat([MP4, Buffer.from('x')]));
  assert.equal((await get(w, previewJob(w, { result: { sha256: null } }))).status, 410);
});

test('preview video (round 2 L9): while a newer preview job of the same reel is waiting, running or paused, the older preview is 410 (its file is about to be replaced)', async (t) => {
  const w = world(t);
  writePreview(w);
  const id = previewJob(w);
  assert.equal((await get(w, id)).status, 200);
  const newer = enqueue(w.db, { type: 'engine.reels', payload: { projectDir: w.realProject, specFile: w.realSpec, mode: 'preview' }, maxAttempts: 6 });
  for (const status of ['queued', 'running', 'paused']) {
    w.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, newer.id);
    const r = await get(w, id);
    assert.equal(r.status, 410, status);
    assert.match(err(r).message, /newer preview/i);
    assert.ok(!r.buffer.includes(MP4), 'the video is not sent');
  }
  // what does not replace this file does not block it: a full render, a preview of another reel, a job that ended
  w.db.run("UPDATE jobs SET status = 'queued', payload_json = ? WHERE id = ?", JSON.stringify({ projectDir: w.realProject, specFile: w.realSpec, mode: 'full' }), newer.id);
  assert.equal((await get(w, id)).status, 200, 'a full render writes into its own copy');
  w.db.run('UPDATE jobs SET payload_json = ? WHERE id = ?', JSON.stringify({ projectDir: path.join(w.reelsRoot, 'second'), specFile: path.join(w.reelsRoot, 'second', 'reel.spec.json'), mode: 'preview' }), newer.id);
  assert.equal((await get(w, id)).status, 200, 'a preview of another reel has another file');
  w.db.run('UPDATE jobs SET payload_json = ? WHERE id = ?', JSON.stringify({ projectDir: w.realProject, specFile: w.realSpec, mode: 'preview' }), newer.id);
  for (const status of ['failed', 'cancelled', 'succeeded']) {
    w.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, newer.id);
    assert.equal((await get(w, id)).status, 200, `a ${status} job does not block (the check of the file itself decides)`);
  }
});

// ---- the guard in front of every route ----

const ROUTES = [
  ['GET', `${API}/status`], ['GET', `${API}/projects`], ['GET', `${API}/jobs/job_abc123456789`], ['GET', `${API}/preview/job_abc123456789`],
  ['POST', `${API}/estimate`], ['POST', `${API}/preview`], ['POST', `${API}/render`], ['POST', `${API}/jobs/job_abc123456789/cancel`],
];
const PORT = 9100;
const phone = { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) };
const guard = createGuard({ port: PORT, csrfToken: 'csrf-token', sessionKey: 'sk', phone });
const laptop = (method, extra = {}) => ({ method, headers: { host: `127.0.0.1:${PORT}`, cookie: `${SESSION_COOKIE}=sk`, origin: `http://127.0.0.1:${PORT}`, 'x-csrf-token': 'csrf-token', ...extra } });

test('guard: every route is behind the session; every write needs the CSRF token and a same-site Origin; none is open to the phone', () => {
  for (const [method, url] of ROUTES) {
    assert.throws(() => guard({ method, headers: { host: `127.0.0.1:${PORT}` } }, url), (e) => e.code === 'unauthenticated', `${method} ${url} without the session`);
    assert.doesNotThrow(() => guard(laptop(method), url), `${method} ${url} signed in`);
    assert.throws(() => guard({ method, headers: { host: 'evil.example' } }, url), (e) => e.code === 'bad_host');
    assert.ok(phoneBlocked(method, url), `${method} ${url} is blocked for the phone`);
    assert.throws(() => guard({ method, headers: { host: 'laptop.tail.ts.net', origin: 'https://laptop.tail.ts.net' } }, url), (e) => e instanceof AppError && e.code === 'laptop_only', `${method} ${url} from the phone`);
    if (method === 'POST') {
      assert.throws(() => guard(laptop(method, { 'x-csrf-token': undefined }), url), (e) => e.code === 'csrf', `${url} without a token`);
      assert.throws(() => guard(laptop(method, { 'x-csrf-token': 'wrong' }), url), (e) => e.code === 'csrf', `${url} with a wrong token`);
      assert.throws(() => guard(laptop(method, { origin: 'http://evil.example' }), url), (e) => e.code === 'bad_origin', `${url} from another site`);
    }
  }
});

test('every route above is really registered (so the guard test is about the real paths)', (t) => {
  const w = world(t);
  for (const [method, url] of ROUTES) assert.ok(w.router.match(method, url), `${method} ${url}`);
  assert.equal(w.router.match('GET', `${API}/render`), null, 'a write route is not reachable by GET');
  assert.equal(w.router.match('POST', `${API}/status`), null);
});

test('server.js registers the routes with a tagged line', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'server.js'), 'utf8');
  assert.match(src, /import \{ registerEngineReels \} from '\.\/web\/api-engine-reels\.js'; \/\/ R3-PORT/);
  assert.match(src, /registerEngineReels\(router, ctx\); \/\/ R3-PORT/);
});

test('preview video (M5): two writes inside one clock tick share a size and a time, and the right bytes are still judged', async (t) => {
  const w = world(t);
  const mine = previewJob(w);
  const file = path.join(w.scratch, w.reelId, 'make', 'preview.mp4');
  const tick = new Date(); // both writes get exactly this time, as two writes a millisecond apart can
  const write = (bytes) => { writePreview(w, bytes); fs.utimesSync(file, tick, tick); };
  const other = Buffer.concat([MP4.subarray(0, MP4.length - 6), Buffer.from('OTHER!')]);
  write(other);
  assert.equal((await get(w, mine)).status, 410);
  write(MP4);
  assert.equal((await get(w, mine)).status, 200, 'the real file is not judged by the bytes that were there before');
  write(other);
  const replaced = await get(w, mine);
  assert.equal(replaced.status, 410, 'other bytes are never served on the strength of an earlier good check');
  assert.ok(!replaced.buffer.includes('OTHER!'));
});
