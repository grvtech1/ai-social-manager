// 3 Dec 2026: the Ep.12 Facebook cut (captions-derived timings, "training" dropped) showed 2 frames of
// the dropped scene at the join (its caption "Ye aadat..." and its blue band, 35.87-35.90 s): a scene
// boundary from captions sits at the NEXT scene's first word, and a riso render changes the picture a
// few frames before that word. So a part that ends before a dropped scene ends a little earlier
// (in the pause, after the last spoken word), never inside a word. Parts that start after a dropped
// scene keep their start: by the first word the picture has already changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { paths } from '../src/config.js';
import { fbParts, makeFbVersion, JOIN_LEAD_SECONDS } from '../src/media/fb-version.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';

const PKG = {
  scenes: [
    { id: 'hook', role: 'hook', narration: 'w' },
    { id: 'mech', role: 'explanation', narration: 'w' },
    { id: 'train', role: 'explanation', narration: 'w' },
    { id: 'ex', role: 'demo', narration: 'w' },
    { id: 'cta', role: 'cta', narration: 'w' },
  ],
};
// 101.3 s like Ep.12: hook 0-12, mech 12-35.92 (last word ends 35.6), train 35.92-53.04, ex 53.04-90, cta 90-101.3
const TIMINGS = [
  { sceneId: 'hook', start: 0, end: 12, speechEnd: 11.5 },
  { sceneId: 'mech', start: 12, end: 35.92, speechEnd: 35.6 },
  { sceneId: 'train', start: 35.92, end: 53.04, speechEnd: 52.6 },
  { sceneId: 'ex', start: 53.04, end: 90, speechEnd: 89.4 },
  { sceneId: 'cta', start: 90, end: 101.3, speechEnd: 100.8 },
];
const KEEP = ['hook', 'mech', 'ex', 'cta'];

test('fbParts: a part that ends before a dropped scene ends JOIN_LEAD_SECONDS early, in the pause', () => {
  const plan = fbParts(PKG, TIMINGS, 101.3, KEEP);
  assert.equal(plan.parts.length, 2);
  assert.ok(Math.abs(plan.parts[0].end - (35.92 - JOIN_LEAD_SECONDS)) < 1e-9, `first part ends at ${plan.parts[0].end}`);
  assert.ok(JOIN_LEAD_SECONDS >= 0.1 && JOIN_LEAD_SECONDS <= 0.3, 'a few frames, not a word');
});

test('fbParts: the part after a dropped scene keeps its start; the last part still runs to the end', () => {
  const plan = fbParts(PKG, TIMINGS, 101.3, KEEP);
  assert.equal(plan.parts[1].start, 53.04);
  assert.equal(plan.parts[1].end, 101.3);
});

test('fbParts: never ends inside the last spoken word (speech up to the boundary keeps the boundary)', () => {
  const tight = TIMINGS.map((t) => (t.sceneId === 'mech' ? { ...t, speechEnd: 35.9 } : t));
  const plan = fbParts(PKG, tight, 101.3, KEEP);
  assert.ok(plan.parts[0].end >= 35.9, `ends at ${plan.parts[0].end}, inside the word that ends at 35.9`);
  assert.ok(plan.parts[0].end <= 35.92, 'never later than the boundary');
});

test('fbParts: without speechEnd (a render with its own scene timings) the boundary is unchanged', () => {
  const plain = TIMINGS.map(({ speechEnd, ...t }) => t);
  const plan = fbParts(PKG, plain, 101.3, KEEP);
  assert.equal(plan.parts[0].end, 35.92);
});

test('fbParts: neighbouring kept scenes are still joined into one part (no early end inside a part)', () => {
  const plan = fbParts(PKG, TIMINGS, 101.3, KEEP);
  assert.deepEqual(plan.parts[0].sceneIds, ['hook', 'mech']);
  assert.equal(plan.parts[0].start, 0);
});

test('fbParts: a silent last scene in a part (no words) still ends early, from the last spoken word before it', () => {
  const pkg = { scenes: [...PKG.scenes.slice(0, 2), { id: 'bridge', role: 'explanation', narration: '' }, ...PKG.scenes.slice(2)] };
  const t = [TIMINGS[0], { ...TIMINGS[1], end: 33 }, { sceneId: 'bridge', start: 33, end: 35.92 }, ...TIMINGS.slice(2)];
  const plan = fbParts(pkg, t, 101.3, ['hook', 'mech', 'bridge', 'ex', 'cta']);
  assert.deepEqual(plan.parts[0].sceneIds, ['hook', 'mech', 'bridge']);
  assert.ok(Math.abs(plan.parts[0].end - (35.92 - JOIN_LEAD_SECONDS)) < 1e-9, `ends at ${plan.parts[0].end}`);
});

test('fbParts: estimated timings (no speechEnd on any scene) keep every boundary', async () => {
  const { estimateSceneTimings } = await import('../src/content/fb-estimate.js');
  const est = estimateSceneTimings(PKG.scenes.map((s) => ({ ...s, narration: 'ek do teen char paanch' })), 101.3);
  assert.ok(est.every((s) => !('speechEnd' in s)), 'estimated scenes carry no speechEnd');
  const plan = fbParts(PKG, est, 101.3, KEEP);
  const mech = est.find((s) => s.sceneId === 'mech');
  assert.equal(plan.parts[0].end, mech.end);
});

test('makeFbVersion: the speechEnd of each scene reaches the cut (segment out-point moves into the pause)', async () => {
  let segments = null;
  const join = async (opts) => { segments = opts.segments; fs.writeFileSync(opts.out, 'x'); return { file: opts.out, seconds: 1 }; };
  fs.mkdirSync(paths.media, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.media, 'fbjoin-'));
  const render = { dir, video_path: path.join(dir, 'final.mp4'), duration_s: 101.3 };
  const out = await makeFbVersion({ pkg: PKG, render, timings: { scenes: TIMINGS }, keep: KEEP, join, rename: (a, b) => fs.renameSync(a, b) });
  assert.ok(out, 'a cut is made');
  assert.ok(Math.abs(segments[0].out - (35.92 - JOIN_LEAD_SECONDS)) < 1e-9, `out-point ${segments[0].out}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

const SRT = [
  '1', '00:00:00,000 --> 00:00:12,000', "AI doesn't read words it reads tokens and at the end the fix when your paste gets rejected", '',
  '2', '00:00:12,000 --> 00:01:10,000', 'language models split text into small pieces called tokens a token can be a whole word or part of a word Anthropic documentation says Claude one token is roughly three characters', '',
  '3', '00:01:10,000 --> 00:02:10,000', 'message limits API prices how much the AI can keep in view are counted in tokens so when a long paste fails trim it or split it into parts you are over the token budget not the word count', '',
  '4', '00:02:10,000 --> 00:02:23,000', 'Follow for one useful AI idea every day',
].join('\n');

test('fbVersionJob: timings derived from captions carry each scene\'s last-word time (speechEnd <= end)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  const renderId = newId('rnd');
  const dir = path.join(paths.media, item.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const srtPath = path.join(dir, 'captions.srt');
  fs.writeFileSync(srtPath, SRT, 'utf8');
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, srt_path, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', '/fake', '/fake/final.mp4', ?, 143, 'upload', '{"scenes":[]}', datetime('now'), datetime('now'))`,
    renderId, item.id, v.id, srtPath,
  );
  let scenes = null;
  const fakeMake = async ({ timings }) => { scenes = timings.scenes; return { file: 'final_fb.mp4', seconds: 70, sceneIds: [], dropped: [], droppedPoints: [] }; };
  await fbVersionJob({ db, settings, renderId, _makeFbVersion: fakeMake });
  assert.ok(scenes?.length > 0, 'derived scenes reach the cut');
  assert.ok(scenes.every((s) => Number.isFinite(s.speechEnd) && s.speechEnd <= s.end + 1e-9 && s.speechEnd >= s.start - 1e-9), JSON.stringify(scenes));
});

// 3 Dec 2026, after the deploy: the live Ep.12 re-cut still showed 3 frames of the dropped scene. A riso import stores
// its own scene times (timings.scenes, from the import timeline) WITHOUT speechEnd, so the caption path above never
// ran. Its caption lines (timings.importTimeline.captions, each with its end) give the last-word time of every scene.
const IMPORT_SCENES = TIMINGS.map(({ speechEnd, ...t }) => t);
const IMPORT_CAPTIONS = [
  { start: 0, end: 11.5, words: [] },
  { start: 12, end: 30, words: [] },
  { start: 31.92, end: 35.68, words: [] }, // the last line of 'mech'
  { start: 35.92, end: 52.6, words: [] },
  { start: 53.04, end: 89.4, words: [] },
  { start: 90, end: 100.8, words: [] },
];

test('withImportSpeechEnds: each stored scene gets the end of its last caption line, clamped into the scene', async () => {
  const { withImportSpeechEnds } = await import('../src/content/fb-version-job.js');
  const out = withImportSpeechEnds(IMPORT_SCENES, { captions: IMPORT_CAPTIONS });
  assert.deepEqual(out.map((s) => s.speechEnd), [11.5, 35.68, 52.6, 89.4, 100.8]);
  assert.ok(IMPORT_SCENES.every((s) => !('speechEnd' in s)), 'the stored scenes are not changed');
  const late = withImportSpeechEnds([{ sceneId: 'a', start: 0, end: 5 }], { captions: [{ start: 1, end: 7 }] });
  assert.equal(late[0].speechEnd, 5, 'a line running past the scene end is clamped to it');
});

test('withImportSpeechEnds: no import timeline, bad lines, a scene with no line, or speechEnd already known: left as it is', async () => {
  const { withImportSpeechEnds } = await import('../src/content/fb-version-job.js');
  assert.equal(withImportSpeechEnds(IMPORT_SCENES, undefined), IMPORT_SCENES);
  assert.equal(withImportSpeechEnds(IMPORT_SCENES, { captions: 'x' }), IMPORT_SCENES);
  const bad = withImportSpeechEnds(IMPORT_SCENES, { captions: [{ start: 'a', end: 3 }, null, { start: 0, end: Infinity }] });
  assert.ok(bad.every((s) => !('speechEnd' in s)), JSON.stringify(bad));
  const gap = withImportSpeechEnds([{ sceneId: 'a', start: 0, end: 5 }, { sceneId: 'b', start: 5, end: 9 }], { captions: [{ start: 0, end: 4 }] });
  assert.equal(gap[0].speechEnd, 4);
  assert.ok(!('speechEnd' in gap[1]), 'a scene with no caption line of its own gets none');
  assert.equal(withImportSpeechEnds(TIMINGS, { captions: IMPORT_CAPTIONS }), TIMINGS, 'scenes that already carry speechEnd keep theirs');
});

test('fbVersionJob: an imported render with its own scene times uses the import timeline\'s line ends (the cut ends in the pause)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const pkg = packageFromIdea(idea, settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  // The package's own scene ids on the 101.3 s timeline; each scene's caption line ends 0.3 s before the scene does.
  const ids = pkg.scenes.map((s) => s.id);
  assert.ok(ids.length >= 3, 'the idea package has at least 3 scenes');
  const step = 101.3 / ids.length;
  const scenes = ids.map((id, i) => ({ sceneId: id, start: i * step, end: i === ids.length - 1 ? 101.3 : (i + 1) * step }));
  const captions = scenes.map((s) => ({ start: s.start, end: s.end - 0.3, words: [] }));
  const keep = ids.filter((_, i) => i !== 1); // the second scene is left out
  const renderId = newId('rnd');
  const timings = { imported: { by: 'claude-code' }, scenes, timingMethod: 'external_edit_timeline', importTimeline: { schemaVersion: 1, fps: 30, durationS: 101.3, captions } };
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', '/fake', '/fake/final.mp4', 101.3, 'upload', ?, datetime('now'), datetime('now'))`,
    renderId, item.id, v.id, JSON.stringify(timings),
  );
  let seen = null;
  const fakeMake = async ({ timings: t }) => { seen = t.scenes; return { file: 'final_fb.mp4', seconds: 80, sceneIds: keep, dropped: [ids[1]], droppedPoints: [] }; };
  await fbVersionJob({ db, settings, renderId, manual: true, sceneIds: keep, _makeFbVersion: fakeMake });
  assert.ok(seen, 'the cut was asked for');
  assert.ok(Math.abs(seen[0].speechEnd - (scenes[0].end - 0.3)) < 1e-9, JSON.stringify(seen[0]));
  const plan = fbParts(pkg, seen, 101.3, keep);
  assert.ok(Math.abs(plan.parts[0].end - (scenes[0].end - JOIN_LEAD_SECONDS)) < 1e-9, `ends at ${plan.parts[0].end}, scene ends ${scenes[0].end}`);
  const stored = JSON.parse(db.get('SELECT timings_json FROM renders WHERE id = ?', renderId).timings_json);
  assert.ok(stored.scenes.every((s) => !('speechEnd' in s)), 'the stored scene times are not rewritten');
});

// Security review 6 Dec: a restore clears a network-path render folder to '' and path.join('', ...) would write the
// Facebook cut into the app's working folder. No folder: the cut is skipped with a reason and nothing is written.
test('makeFbVersion: a render with no folder is skipped with a reason and never written', async () => {
  let called = false;
  const join = async () => { called = true; return { file: 'x', seconds: 1 }; };
  const render = { dir: '', video_path: path.join(paths.media, 'final.mp4'), duration_s: 101.3 };
  const out = await makeFbVersion({ pkg: PKG, render, timings: { scenes: TIMINGS }, keep: KEEP, join });
  assert.match(out?.rejected ?? '', /no render folder/);
  assert.equal(called, false);
});
