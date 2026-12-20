// P1D D6: "Make it again" on a Paper drawing line goes through the same remake rules as every shot and starts the ONE Paper run of the video.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-riso-remake.test.js
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { remakeShot } from '../src/looks/remake-service.js';
import { currentVersion } from '../src/content/store.js';
import { slugFor } from '../src/riso/from-content/folder.js';
import { REMAKES_PER_VIDEO } from '../src/looks/limits.js';
import { insertEpisode, insertStep, updateStep } from '../src/riso/steps-store.js';
import { OK_CHECKS, SIGNAL_DEPS, shotJob } from './looks-make-helpers.js';
import { SHA, putStills, risoWorld } from './looks-riso-helpers.js';

const ACTIVE = path.join(paths.data, 'riso-engine', 'active.json');
const setPack = (on) => {
  fs.mkdirSync(path.dirname(ACTIVE), { recursive: true });
  if (on) fs.writeFileSync(ACTIVE, JSON.stringify({ sha12: SHA }));
  else fs.rmSync(ACTIVE, { force: true });
};
const rootBefore = process.env.ASM_REELS_PROJECTS_ROOT;
after(() => {
  setPack(false);
  if (rootBefore === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
  else process.env.ASM_REELS_PROJECTS_ROOT = rootBefore;
});

function world({ enabled = true, pack = true } = {}) {
  const w = risoWorld('riso-remake');
  process.env.ASM_REELS_PROJECTS_ROOT = w.root; // the folder the Paper adapter reads
  setPack(pack);
  const settings = settingsFor(w.db);
  const ctx = { db: w.db, settings: { ...settings, risoReels: { ...settings.risoReels, enabled } }, dataDir: paths.data, secrets: { has: () => false } };
  const deps = { ...SIGNAL_DEPS, risoPack: () => (pack ? { sha12: SHA } : null) };
  // The page sends the version it showed; here the "page" has just loaded the current one.
  const remakeAs = (lineId, look) => remakeShot(ctx, w.video.contentId, lineId, { look, versionId: currentVersion(w.db, w.video.contentId).id }, { checks: OK_CHECKS, deps });
  const remake = (lineId) => remakeAs(lineId, 'riso');
  const runs = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'riso.from_content'").n;
  return { ...w, remake, remakeAs, runs, reelRel: slugFor(w.video.contentId, 1) };
}

test('remake on a Paper line: 202, one riso run queued, and no shot.render job', async () => {
  const w = world();
  const done = await w.remake('s1');
  assert.equal(done.status, 202);
  assert.deepEqual([done.data.shot.lineId, done.data.shot.look, done.data.shot.state], ['s1', 'riso', 'queued']);
  assert.equal(done.data.job.status, 'queued');
  assert.equal(w.runs(), 1);
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'shot.render'").n, 0);
});

test('remake on a second line of the same video finds the same run (one run, not two)', async () => {
  const w = world();
  const first = await w.remake('s1');
  const second = await w.remake('s3');
  assert.equal(second.status, 202);
  assert.equal(second.data.job.id, first.data.job.id);
  assert.equal(w.runs(), 1);
});

test('make it again after a finished run: a new run (new step, new job), the old step superseded', async () => {
  for (const pictures of [true, false]) {
    const w = world();
    const first = await w.remake('s1');
    const stepId = w.db.get("SELECT id FROM riso_steps WHERE kind = 'stills'").id;
    if (pictures) putStills(w.root, { reelRel: w.reelRel, stepId, names: ['l01e_1.2.jpg'] });
    updateStep(w.db, stepId, { status: 'done', resultJson: { count: 1 } });
    const again = await w.remake('s1');
    assert.equal(again.status, 202, `pictures ${pictures}`);
    assert.notEqual(again.data.job.id, first.data.job.id, `pictures ${pictures}`);
    assert.equal(again.data.shot.state, 'queued');
    assert.equal(w.db.get("SELECT status FROM riso_steps WHERE id = ?", stepId).status, 'superseded');
    assert.equal(w.db.get("SELECT COUNT(*) AS n FROM riso_steps WHERE kind = 'stills'").n, 2);
    assert.equal(w.runs(), 2);
  }
});

const seedRuns = (w, n, status = 'failed') => {
  const episode = insertEpisode(w.db, { reelRel: w.reelRel, series: 'From your scripts', number: 1, title: 'Meri video', manifestSha: 'from-content' });
  for (let i = 0; i < n; i += 1) insertStep(w.db, { episodeId: episode.id, kind: 'stills', status, inputKey: `content:${w.video.versionId}` });
};
const steps = (w) => w.db.get("SELECT COUNT(*) AS n FROM riso_steps WHERE kind = 'stills'").n;

test('the cap of remakes per video counts Paper runs too: at the cap, the same refusal and no new step', async () => {
  const w = world();
  seedRuns(w, REMAKES_PER_VIDEO);
  await assert.rejects(() => w.remake('s1'), (err) => err.code === 'remake_cap' && err.status === 409 && err.message.includes(String(REMAKES_PER_VIDEO)));
  assert.equal(steps(w), REMAKES_PER_VIDEO);
  assert.equal(w.runs(), 0);
});

test('one Paper run less than the cap still goes through; the runs of another script version are not counted', async () => {
  const w = world();
  seedRuns(w, REMAKES_PER_VIDEO - 1);
  assert.equal((await w.remake('s1')).status, 202);
  const other = world();
  const episode = insertEpisode(other.db, { reelRel: 'riso-elsewhere-v1', series: 'From your scripts', number: 2, title: 'x', manifestSha: 'from-content' });
  for (let i = 0; i < REMAKES_PER_VIDEO; i += 1) insertStep(other.db, { episodeId: episode.id, kind: 'stills', status: 'failed', inputKey: 'content:some_other_version' });
  assert.equal((await other.remake('s1')).status, 202);
});

test('a Paper line that only joins the run already going is not refused by the caps (the run counts as waiting, and the video is full)', async () => {
  const w = world();
  const first = await w.remake('s1');
  for (const lineId of ['s2', 's3']) shotJob(w.db, { contentId: w.video.contentId, lineId, look: 'screen', textHash: 'h', status: 'queued' });
  const joined = await w.remake('s2');
  assert.equal(joined.status, 202);
  assert.equal(joined.data.job.id, first.data.job.id, 'the same run, nothing new');
  assert.equal(steps(w), 1);
  assert.equal(w.runs(), 1);
});

test('a shot of the Make screen being made (Real screen, a 3D preview) does not stop a Paper run: shots never change the video', async () => {
  const w = world();
  shotJob(w.db, { contentId: w.video.contentId, lineId: 's2', look: 'screen', textHash: 'h', status: 'running' });
  w.db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at) VALUES ('job_3dpreview1', 'engine.reels', ?, 'queued', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    JSON.stringify({ contentId: w.video.contentId, mode: 'preview', projectDir: 'x', specName: 'y.spec.json' }));
  const done = await w.remake('s1');
  assert.equal(done.status, 202);
  assert.equal(w.runs(), 1);
});

test('a job that does change the video (a render of it) still stops a Paper run, in plain words', async () => {
  const w = world();
  w.db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at) VALUES ('job_render0001', 'content.render', ?, 'queued', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    JSON.stringify({ contentId: w.video.contentId }));
  await assert.rejects(() => w.remake('s1'), (err) => err.status === 409 && /already working on this video/.test(err.message) && !/Riso/.test(err.message));
  assert.equal(w.runs(), 0);
});

test('a Paper press that would start a new run counts the waiting shot jobs: 3 waiting -> refused, no new step', async () => {
  const w = world();
  for (const lineId of ['s2', 's3', 's4']) shotJob(w.db, { contentId: w.video.contentId, lineId, look: 'screen', textHash: 'h', status: 'queued' });
  await assert.rejects(() => w.remake('s1'), (err) => err.code === 'shot_queue_full' && err.status === 409);
  assert.equal(steps(w), 0);
});

test('a Paper step left waiting after its job died is not a run to join: with the video full the caps still refuse', async () => {
  const w = world();
  w.db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at) VALUES ('job_deadpaper1', 'riso.from_content', ?, 'failed', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    JSON.stringify({ contentId: w.video.contentId }));
  const episode = insertEpisode(w.db, { reelRel: w.reelRel, series: 'From your scripts', number: 1, title: 'Meri video', manifestSha: 'from-content' });
  insertStep(w.db, { episodeId: episode.id, kind: 'stills', status: 'queued', inputKey: `content:${w.video.versionId}`, jobId: 'job_deadpaper1' });
  for (const lineId of ['s2', 's3', 's4']) shotJob(w.db, { contentId: w.video.contentId, lineId, look: 'screen', textHash: 'h', status: 'queued' });
  await assert.rejects(() => w.remake('s1'), (err) => err.code === 'shot_queue_full' && err.status === 409);
  assert.equal(w.runs(), 1, 'only the dead one');
});

test('a live Paper run counts toward the waiting cap for the other queued looks: a run and 2 shot jobs -> a Real screen remake is refused', async () => {
  // (a Text card is made at once, with no job, so it never meets the caps)
  const w = world();
  await w.remake('s1');
  shotJob(w.db, { contentId: w.video.contentId, lineId: 's2', look: 'screen', textHash: 'h', status: 'queued' });
  shotJob(w.db, { contentId: w.video.contentId, lineId: 's3', look: 'face', textHash: 'h', status: 'queued' });
  const before = w.db.get('SELECT COUNT(*) AS n FROM jobs').n;
  await assert.rejects(() => w.remakeAs('s3', 'screen'), (err) => err.code === 'shot_queue_full' && err.status === 409);
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM jobs').n, before);
});

test('remake is refused with the reason and the Fix when Paper drawing is off or no pack is active, and nothing is queued', async () => {
  for (const over of [{ enabled: false }, { pack: false }]) {
    const w = world(over);
    await assert.rejects(() => w.remake('s1'), (err) => err.code === 'look_unavailable' && err.status === 409 && err.details.reason.length > 0 && err.details.fix.length > 0);
    assert.equal(w.runs(), 0);
  }
});
