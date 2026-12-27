// The storyboard GET answer for the picture plan: version, seconds of each scene (measured when a voice exists, else
// approx), the check of scene 1, flags, what approving starts, what the video is doing. Reads only: no paid call.
import './env.mjs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { paths } from '../src/config.js';
import { addVersion } from '../src/content/store.js';
import { aiClipChoices, clipsMinutes } from '../src/cloud/ai-clips.js';
import { ENGINES } from '../src/cloud/ai-clips-rules.js';
import { nowIso } from '../src/core/util.js';
import { narrationFingerprint } from '../src/media/tts-indicf5.js';
import { enqueue } from '../src/jobs/queue.js';
import { settingsFor } from './helpers.js';
import { callRoute, planVideo } from './plan-hold-helpers.js';

const noSecrets = { has: () => false, get: async () => null };

function answerOf(v, opts) {
  const router = createRouter();
  registerStoryboard(router, { db: v.db, secrets: noSecrets, getSettings: () => v.settings });
  return callRoute(router, 'GET', `/api/content/${v.id}/storyboard`, undefined, opts);
}

/** A voice made for this script: the pinned voice with the mark of its words and each line's start and end (4 seconds each). */
function addVoice(v) {
  const pkg = v.pkg();
  const scenes = pkg.scenes.map((s, i) => ({ id: s.id, start: i * 4, end: i * 4 + 4 }));
  v.db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, meta_json, created_at)
     VALUES ('ast_voice1', 'voice_narration', 'voice.wav', 'voice.wav', 'abc', 'generated', 'owned', '[]', 1, 0, 1, ?, ?, ?)`,
    v.id, JSON.stringify({ narrationFingerprint: narrationFingerprint(pkg.scenes), scenes }), nowIso(),
  );
  addVersion(v.db, v.id, { ...pkg, voice: { ...pkg.voice, narrationAssetId: 'ast_voice1' } }, { createdBy: 'test' });
}

test('the answer carries the version, the plan, and seconds marked approx when no voice exists', async () => {
  const v = planVideo({ name: 'answer-approx', fullAi: true });
  const { status, data } = await answerOf(v);
  assert.equal(status, 200);
  assert.equal(data.versionId, v.version().id);
  assert.equal(data.points.length, 6);
  assert.ok(data.points.every((p) => typeof p.seconds === 'number' && p.approx === true && Array.isArray(p.flags) && p.sceneId));
  assert.deepEqual([data.plan.approved, data.plan.outdated, data.plan.approx], [false, false, true]);
  assert.ok(data.plan.totalSeconds > 10);
  assert.equal(data.plan.opening.sceneId, 'hook');
  assert.ok(data.plan.opening.checks.length === 4);
  assert.deepEqual(data.plan.afterApprove, { renders: true, aiClips: null, waitsFor: null });
  assert.deepEqual(data.video, { locked: null, working: false, finished: false, aiVoice: true, reason: null });
  assert.equal(data.canWrite, true);
  assert.equal(data.points[0].kind, 'face', 'what the older tab shows is still there');
  assert.equal(data.storyboard.approvedAt, null);
});

test('with a voice made for this script the seconds are measured', async () => {
  const v = planVideo({ name: 'answer-measured', fullAi: true });
  addVoice(v);
  const { data } = await answerOf(v);
  assert.deepEqual(data.points.map((p) => [p.seconds, p.approx, p.start]), [0, 1, 2, 3, 4, 5].map((i) => [4, false, i * 4]));
  assert.deepEqual([data.plan.totalSeconds, data.plan.approx], [24, false]);
});

test('the plan can be played with its voice: the address only while the voice speaks these words', async () => {
  const v = planVideo({ name: 'answer-voice-file', fullAi: true });
  assert.deepEqual((await answerOf(v)).data.voice, { url: null, matches: null }, 'no voice yet');
  addVoice(v);
  v.db.run("UPDATE assets SET path = ? WHERE id = 'ast_voice1'", path.join(paths.media, 'made-up', 'voice.wav'));
  const { voice } = (await answerOf(v)).data;
  assert.equal(voice.matches, true);
  assert.match(voice.url, /made-up\/voice\.wav$/);
  const pkg = v.pkg();
  addVersion(v.db, v.id, { ...pkg, scenes: pkg.scenes.filter((s, i) => i !== 2), storyboard: { ...pkg.storyboard, scenes: pkg.storyboard.scenes.filter((s, i) => i !== 2) } }, { createdBy: 'test' });
  assert.deepEqual((await answerOf(v)).data.voice, { url: null, matches: false }, 'it speaks other lines now');
});

test('an approved plan reads as approved; after a change it is outdated, and the older tab sees it not approved', async () => {
  const v = planVideo({ name: 'answer-approved', fullAi: true, approved: 'hash' });
  const a = (await answerOf(v)).data;
  assert.deepEqual([a.plan.approved, a.plan.outdated, Boolean(a.storyboard.approvedAt)], [true, false, true]);
  const pkg = v.pkg();
  addVersion(v.db, v.id, { ...pkg, scenes: pkg.scenes.map((s) => (s.id === 's1' ? { ...s, layout: 'face' } : s)) }, { createdBy: 'test' });
  const b = (await answerOf(v)).data;
  assert.deepEqual([b.plan.approved, b.plan.outdated, b.storyboard.approvedAt, b.storyboard.outdated], [false, true, null, true]);
});

test('what approving starts: AI clips on Kaggle with their count, or the recording it waits for', async () => {
  const v = planVideo({ name: 'answer-clips', fullAi: true, aiClipsEngine: 'ltx' });
  const { data } = await answerOf(v);
  const wanted = new Set(aiClipChoices(v.db, v.settings, v.id).points.filter((p) => p.suggested && !p.blocked).map((p) => p.sceneId));
  const count = wanted.size;
  const minutes = clipsMinutes(ENGINES.ltx, v.pkg().scenes.filter((s) => wanted.has(s.id)), v.pkg(), v.settings);
  assert.deepEqual(data.plan.afterApprove, { renders: false, aiClips: { engine: 'ltx', label: ENGINES.ltx.label, count, leavesPc: true, minutes, left: null }, waitsFor: count > 0 ? null : 'visuals' });
  const own = planVideo({ name: 'answer-wait' });
  const waits = (await answerOf({ ...own, settings: settingsFor(own.db, { production: { voice: { provider: 'upload' } } }) })).data;
  assert.deepEqual(waits.plan.afterApprove, { renders: false, aiClips: null, waitsFor: 'your voice recording' });
});

test('what the video is doing: locked, working, a phone', async () => {
  const v = planVideo({ name: 'answer-state', fullAi: true });
  v.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", v.id);
  assert.equal((await answerOf(v)).data.video.locked, 'approved');
  const w = planVideo({ name: 'answer-working', fullAi: true });
  const job = enqueue(w.db, { type: 'content.render', payload: { contentId: w.id }, idempotencyKey: 'k1', maxAttempts: 1 });
  w.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", job.id);
  assert.equal((await answerOf(w)).data.video.working, true);
  assert.equal((await answerOf(planVideo({ name: 'answer-phone' }), { viaPhone: true })).data.canWrite, false);
});
