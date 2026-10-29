// 29 Oct 2026: imported videos (timings.scenes = []) were silently skipped for the Facebook
// cut with a misleading "it fits a Facebook Reel" message even when the video was 143 s.
// These tests drive the fix: derive scene timings from the render's caption file via
// parseCaptionFile + alignScript, then mark the result for review.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { fbVersionJob } from '../src/content/fb-version-job.js';
import { REEL_MAX_SECONDS } from '../src/publishing/facebook.js';
import { paths } from '../src/config.js';

// Minimal SRT: three cues spread across ~143 s. Exact alignment quality does not matter here —
// alignScript always emits one entry per package scene via interpolation even on a poor match.
const SAMPLE_SRT = [
  '1',
  '00:00:00,000 --> 00:00:08,000',
  'AI tokens kya hote hain language model mein',
  '',
  '2',
  '00:00:08,000 --> 00:01:20,000',
  'Har word ya subword ek token hai jo model process karta hai yeh important concept hai',
  '',
  '3',
  '00:01:20,000 --> 00:02:23,000',
  'Isliye token count important hai production deployment mein aur cost calculation ke liye bhi',
].join('\n');

async function insertImportedRender(db, settings, { durationS = 143, srtContent = null } = {}) {
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');

  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  const renderId = newId('rnd');

  let srtPath = null;
  if (srtContent !== null) {
    const dir = path.join(paths.media, item.id, renderId);
    fs.mkdirSync(dir, { recursive: true });
    srtPath = path.join(dir, 'captions.srt');
    fs.writeFileSync(srtPath, srtContent, 'utf8');
  }

  // Imported renders have empty scenes — this is the exact fixture the bug came from.
  db.run(
    `INSERT INTO renders
       (id, content_id, version_id, status, dir, video_path, srt_path, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', '/fake', '/fake/final.mp4', ?, ?, 'upload', '{"scenes":[]}', datetime('now'), datetime('now'))`,
    renderId, item.id, v.id, srtPath, durationS,
  );
  return { contentId: item.id, versionId: v.id, renderId };
}

// ── Test 1: imported 143 s render + SRT → FB cut produced with derived timings, flagged for review ──
test('fbVersionJob: imported render with empty scenes + SRT → derives timings and makes FB cut marked for review', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { renderId } = await insertImportedRender(db, settings, { durationS: 143, srtContent: SAMPLE_SRT });

  let capturedTimings = null;
  const fakeMake = async ({ timings }) => {
    capturedTimings = timings;
    return { file: 'final_fb.mp4', seconds: 70, sceneIds: ['hook', 'cta'], dropped: ['ctx'], droppedPoints: [] };
  };

  const result = await fbVersionJob({ db, settings, renderId, _makeFbVersion: fakeMake });

  assert.ok(!result.skipped, `expected a made result, got skipped: ${result.skipped}`);

  // derivedTimings must be non-empty and structurally correct
  const derivedScenes = capturedTimings?.scenes;
  assert.ok(Array.isArray(derivedScenes) && derivedScenes.length > 0,
    'makeFbVersion must receive non-empty derived scene timings');
  assert.ok(derivedScenes.every((s) => typeof s.sceneId === 'string' && Number.isFinite(s.start) && Number.isFinite(s.end)),
    'every derived scene must have { sceneId, start, end }');

  // Cut made from caption-derived boundaries must be flagged for review
  assert.equal(result.needsReview, true, 'FB cut from derived timings must have needsReview: true');

  // The stored fbVersion must also carry the flag
  const { parseJson } = await import('../src/core/util.js');
  const row = db.get('SELECT timings_json FROM renders WHERE id = ?', renderId);
  const fbV = parseJson(row.timings_json, {}).fbVersion;
  assert.equal(fbV?.needsReview, true, 'stored timings_json.fbVersion must carry needsReview: true');
});

// ── Test 2: imported 143 s render, no SRT → honest "cannot build timings" skip (not "fits a Reel") ──
test('fbVersionJob: imported render with empty scenes and no caption file → honest skip, never "fits a Reel"', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { renderId } = await insertImportedRender(db, settings, { durationS: 143, srtContent: null });

  const result = await fbVersionJob({ db, settings, renderId });

  assert.ok(result.skipped, 'must be skipped when no caption file exists');
  assert.ok(
    !/fits a Facebook Reel/i.test(result.skipped),
    `misleading "fits a Reel" must not appear for a 143 s video: got "${result.skipped}"`,
  );
  assert.match(result.skipped, /caption|timings/i,
    `skip reason must mention captions or timings, got: "${result.skipped}"`);
});

// ── Test 3: imported render ≤ REEL_MAX_SECONDS → honest "fits" skip regardless of empty scenes ──
test('fbVersionJob: imported render shorter than REEL_MAX_SECONDS → fits skip, no cut attempted', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  // SRT present but should never be read — the duration check comes first.
  const { renderId } = await insertImportedRender(db, settings, {
    durationS: REEL_MAX_SECONDS - 1,
    srtContent: SAMPLE_SRT,
  });

  const result = await fbVersionJob({ db, settings, renderId });

  assert.ok(result.skipped, 'must be skipped for a short video');
  assert.match(result.skipped, /fits a Facebook Reel/i,
    'short video skip must say it fits a Reel');
});

// ── Test 4: normal render with existing scene timings → unchanged, no needsReview added ──
test('fbVersionJob: normal render with existing scene timings → unchanged behaviour, no needsReview', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram', 'facebook'] } });
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');

  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  const renderId = newId('rnd');

  const existingScenes = [
    { sceneId: 'hook', start: 0, end: 15 },
    { sceneId: 'ctx', start: 15, end: 70 },
    { sceneId: 'cta', start: 70, end: 143 },
  ];
  db.run(
    `INSERT INTO renders
       (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, timings_json, created_at, finished_at)
     VALUES (?, ?, ?, 'succeeded', '/fake', '/fake/final.mp4', 143, 'upload', ?, datetime('now'), datetime('now'))`,
    renderId, item.id, v.id, JSON.stringify({ scenes: existingScenes }),
  );

  let capturedTimings = null;
  const fakeMake = async ({ timings }) => {
    capturedTimings = timings;
    return { file: 'final_fb.mp4', seconds: 70, sceneIds: ['hook', 'cta'], dropped: ['ctx'], droppedPoints: [] };
  };

  const result = await fbVersionJob({ db, settings, renderId, _makeFbVersion: fakeMake });

  assert.ok(!result.skipped, 'must produce a FB version for a long video with existing scenes');
  // Original scenes passed through without modification
  assert.deepEqual(capturedTimings?.scenes, existingScenes,
    'existing scenes must be passed to makeFbVersion unchanged');
  // No review flag for a normal render with real scene timings
  assert.notEqual(result.needsReview, true,
    'normal render with real scenes must not get needsReview: true');
});
