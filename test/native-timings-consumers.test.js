// Review fix (Slice 1A B2, HIGH 1 + MEDIUM 2): a native 3D render puts its parts into timings.scenes ONLY when the segment -> scene
// table mapped them by id. Rows matched by position (ids unrelated, counts merely equal) or not at all stay in sceneMap, so the
// readers of timings.scenes (the Facebook cut, the retention report, the critic) treat the render as they did before B2: no scene times.
// The critic's static-stretch check does not judge a native 3D render (its picture moves on every frame; its parts are not cuts).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { nativeTimings } from '../src/reels/engine-timeline.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';
import { eventsOf } from '../src/learning/retention-report.js';

const SHA = 'a'.repeat(64);
const DUR = 143;
const SRT = ['1', '00:00:00,000 --> 00:00:12,000', "AI doesn't read words it reads tokens and at the end the fix when your paste gets rejected", '',
  '2', '00:00:12,000 --> 00:01:10,000', 'language models split text into small pieces called tokens a token can be a whole word or part of a word Anthropic documentation says Claude one token is roughly three characters', '',
  '3', '00:01:10,000 --> 00:02:10,000', 'message limits API prices how much the AI can keep in view are counted in tokens so when a long paste fails trim it or split it into parts you are over the token budget not the word count', '',
  '4', '00:02:10,000 --> 00:02:23,000', 'Follow for one useful AI idea every day'].join('\n');

async function tokenPackage(db, settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  return packageFromIdea(getIdea('token-basics'), settings);
}

/** a native timeline whose segments are `ids`, evenly over 143 s on whole seconds */
const timeline = (ids) => ({
  fps: 30, durationS: DUR, captions: [],
  scenes: ids.map((id, i) => ({ segmentId: id, start: Math.round((i * DUR) / ids.length), end: i === ids.length - 1 ? DUR : Math.round(((i + 1) * DUR) / ids.length) })),
});

/** the three cases: (a) segment ids ARE the package ids, (b) other ids, same count, (c) other count */
function cases(pkg) {
  const ids = pkg.scenes.map((s) => s.id);
  return {
    id: timeline(ids),
    position: timeline(ids.map((_, i) => `seg${i + 1}`)),
    none: timeline(['x1', 'x2']),
  };
}
const filed = (pkg, tl) => nativeTimings({ timeline: tl, pkgScenes: pkg.scenes, videoSha256: SHA, videoDurationS: DUR, renderId: 'rnd_t' }).timings;

test('timings.scenes holds the native parts only when they were mapped by id; position and unmapped rows stay in sceneMap', async () => {
  const db = freshDb();
  const pkg = await tokenPackage(db, settingsFor(db));
  const c = cases(pkg);
  const a = filed(pkg, c.id);
  assert.equal(a.sceneMap.by, 'id');
  assert.deepEqual(a.scenes.map((s) => s.sceneId), pkg.scenes.map((s) => s.id));
  const b = filed(pkg, c.position);
  assert.equal(b.sceneMap.by, 'position');
  assert.deepEqual(b.scenes, []);
  assert.deepEqual(b.sceneMap.rows.map((r) => r.sceneId), pkg.scenes.map((s) => s.id), 'the position table is still recorded');
  const n = filed(pkg, c.none);
  assert.equal(n.sceneMap.by, null);
  assert.deepEqual(n.scenes, []);
});

async function fbRun(timings) {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const pkg = await tokenPackage(db, settings);
  const item = createContentItem(db, { title: 'T', series: pkg.topic.series, pillar: pkg.topic.pillar, language: 'hinglish' });
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const renderId = newId('rnd');
  // captions in the owned media folder (the same words as test/fb-version-imports.test.js): without scene times the job derives them from these
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'captions.srt'), SRT, 'utf8');
  db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, srt_path, duration_s, tts_provider, timings_json, created_at, finished_at)
    VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, 'indicf5-clone', ?, datetime('now'), datetime('now'))`, renderId, item.id, v.id, dir, path.join(dir, 'final.mp4'), path.join(dir, 'captions.srt'), DUR, JSON.stringify(timings(pkg)));
  let seen = null;
  const result = await fbVersionJob({ db, settings, renderId, _makeFbVersion: async ({ timings: t, outsideSource }) => { seen = { t, outsideSource }; return { file: 'final_fb.mp4', seconds: 80, sceneIds: [], dropped: [], droppedPoints: [] }; } });
  return { result, seen };
}

test('Facebook cut: by-id parts are used as the render\'s own scene times; position-matched or unmapped parts are NOT (the cut is marked for review, as before B2)', async () => {
  const a = await fbRun((pkg) => filed(pkg, cases(pkg).id));
  assert.equal(a.result.needsReview, undefined, 'explicit id mapping = the render\'s own scene times');
  assert.equal(a.seen.outsideSource, false);
  for (const which of ['position', 'none']) {
    const r = await fbRun((pkg) => filed(pkg, cases(pkg)[which]));
    assert.ok(!r.result.skipped, `${which}: ${r.result.skipped}`);
    assert.equal(r.result.needsReview, true, `${which}: a cut from times the render does not own needs his look`);
    assert.equal(r.seen.outsideSource, true, which);
    assert.ok(!r.seen.t.scenes.some((s) => s.segmentId), `${which}: the cut never uses the position rows`);
  }
});

test('retention report: only by-id parts name a package point; position-matched or unmapped parts name none', async () => {
  const db = freshDb();
  const pkg = await tokenPackage(db, settingsFor(db));
  const c = cases(pkg);
  const points = (tl) => eventsOf({ timings: filed(pkg, tl), pkg }).filter((e) => e.kind === 'point' || e.kind === 'hook_end');
  assert.ok(points(c.id).some((e) => e.kind === 'point' && /point 2 starts: "/.test(e.label)), JSON.stringify(points(c.id)));
  assert.deepEqual(points(c.position), []);
  assert.deepEqual(points(c.none), []);
});
