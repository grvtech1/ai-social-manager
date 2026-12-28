// A quality check takes a while (it measures the finished video). What happens to the video meanwhile wins: a late check never
// moves an approved, scheduled or sent video back to review, and the report of an older version or video is never filed as
// the current one. runQc reads what it checks before its first wait, so a change made right after the call comes "during
// the check". Made-up words, a one-second made-up clip.
import { freshDb, settingsFor } from './helpers.js';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { newId } from '../src/core/util.js';
import { addVersion, createContentItem, getItem, latestQc } from '../src/content/store.js';
import { transition } from '../src/content/states.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { runQc } from '../src/qc/run.js';
import { recordingPackage } from './said-facts-seed.mjs';

const TALK = ['Aaj main batata hoon ki maine apna hafta ek hi page par kaise rakha.', 'Phir maine teen cheezein chuni aur likh di.', 'Bas yahi mera tareeka hai.'];
const { pkg } = recordingPackage(TALK);
let video;

before(async () => {
  const dir = path.join(paths.media, 'qc-current-render');
  fs.mkdirSync(dir, { recursive: true });
  video = path.join(dir, 'final.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=180x320:r=10', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000', '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', video], { timeoutMs: 60_000 });
});
after(() => { if (video) fs.rmSync(path.dirname(video), { recursive: true, force: true }); });

function world(name) {
  const db = freshDb(name);
  const item = createContentItem(db, { title: pkg.topic.title, series: 'ai-news', pillar: pkg.topic.pillar, language: 'hinglish' });
  const version = addVersion(db, item.id, pkg, { createdBy: 'import' });
  const addRender = (versionId, at) => {
    const id = newId('rnd');
    db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
       VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha', 1, 'upload', '{"scenes":[]}', ?, ?)`, id, item.id, versionId, path.dirname(video), video, at, at);
    return id;
  };
  const first = addRender(version.id, '2026-12-01T10:00:00.000Z');
  transition(db, item.id, 'rendered');
  return {
    db, id: item.id, version, first, addRender,
    qc: () => runQc({ db, settings: settingsFor(db), contentId: item.id, recheck: false }),
    state: () => getItem(db, item.id).state,
    reports: () => db.all('SELECT render_id FROM qc_reports WHERE content_id = ? ORDER BY rowid', item.id).map((r) => r.render_id),
    moves: () => db.get('SELECT COUNT(*) AS n FROM state_transitions WHERE content_id = ?', item.id).n,
  };
}

test('a check of the current video files one report and moves it to review once', async () => {
  const w = world('qc-now');
  const before = w.moves();
  const r = await w.qc();
  assert.equal(w.state(), 'review_required');
  assert.deepEqual(w.reports(), [w.first]);
  assert.equal(latestQc(w.db, w.version.id).id, r.qcId);
  assert.equal(w.moves(), before + 1);
  w.db.close();
});

for (const steps of [['approved'], ['approved', 'scheduled'], ['approved', 'uploading'], ['rejected']]) {
  test(`${steps.at(-1)} while the check ran: it stays ${steps.at(-1)}`, async () => {
    const w = world(`qc-${steps.at(-1)}`);
    await w.qc();                                            // in review, with its report
    const running = w.qc();
    for (const to of steps) transition(w.db, w.id, to);
    const before = w.moves();
    await running;
    assert.equal(w.state(), steps.at(-1));
    assert.equal(w.moves(), before);
    w.db.close();
  });
}

test('a new version while the check ran: nothing is filed and the new version is not moved', async () => {
  const w = world('qc-new-version');
  const running = w.qc();
  const next = addVersion(w.db, w.id, { ...pkg, caption: 'Ek nayi line, made up for this test.' }, { createdBy: 'owner' });
  const r = await running;
  assert.equal(r.stale, true);
  assert.equal(r.qcId, undefined);
  assert.equal(w.state(), 'scripted');
  assert.deepEqual(w.reports(), []);
  assert.equal(latestQc(w.db, next.id), null);
  w.db.close();
});

test('only the video was made again while the check ran: the report of the new video stays the current one', async () => {
  const w = world('qc-new-render');
  const late = w.qc();
  const second = w.addRender(w.version.id, '2026-12-01T10:30:00.000Z');
  const now = await w.qc();                                  // the check of the new video
  const before = w.moves();
  const r = await late;
  assert.equal(r.stale, true);
  assert.deepEqual(w.reports(), [second]);
  assert.equal(latestQc(w.db, w.version.id).id, now.qcId);
  assert.equal(w.moves(), before);
  w.db.close();
});

test('the check job of an older video starts no automatic approval', async () => {
  const w = world('qc-job-stale');
  const logs = [];
  const handlers = createHandlers({ db: w.db, secrets: { has: () => false, get: async () => null }, getSettings: () => settingsFor(w.db, { publishing: { mode: 'auto', auto: { enabled: true } } }) });
  const running = handlers['content.qc']({ contentId: w.id }, { log: (line) => logs.push(line), job: { id: 'job_1' } });
  w.addRender(w.version.id, '2026-12-01T10:30:00.000Z');
  const r = await running;
  assert.equal(r.stale, true);
  assert.equal('auto' in r, false);
  assert.ok(logs.some((l) => /not used: a newer/.test(l)), logs.join('\n'));
  assert.equal(w.state(), 'rendered');
  w.db.close();
});
