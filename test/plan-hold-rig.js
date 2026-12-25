// Shared rig of the approval tests (plan-hold-fixes-d/e): a video with its real routes and job handlers, and fake Kaggle runs that come back.
import './env.mjs';
import crypto from 'node:crypto';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { runBack } from '../src/jobs/run-back.js';
import { attachClips } from '../src/cloud/ai-clips-import.js';
import { aiClipChoices } from '../src/cloud/ai-clips.js';
import { addVersion } from '../src/content/store.js';
import { speechText } from '../src/media/tts.js';
import { nowIso } from '../src/core/util.js';
import { callRoute, planVideo, renderJobs } from './plan-hold-helpers.js';

export const kaggleSecrets = { has: (k) => k === 'kaggle_api_token', get: async () => 'x' };
export const fingerprint = (pkg) => crypto.createHash('sha256').update(pkg.scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n')).digest('hex');
export const count = (v, table) => v.db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
export const asset = (v, kind, id, meta = '{}') => v.db.run(
  `INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
   VALUES (?, ?, ?, 'x.bin', 'x.bin', ?, 'upload', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`, id, v.id, kind, id, nowIso(), meta);
export const addRun = (v, { status, preview = false, scenes }) => v.db.run(
  "INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES (?, ?, ?, 'ltx', 'm', ?, ?, ?, ?)",
  `seed_${status}_${preview}_${scenes.join('')}`, v.id, v.version().id, status, JSON.stringify(scenes.map((sceneId, i) => ({ sceneId, n: i + 1, ...(preview ? { preview: true } : {}) }))), nowIso(), nowIso());
export const attach = (v, scenes, id = 'run_none') => attachClips({ db: v.db, settings: v.settings, run: { id, content_id: v.id, version_id: v.version().id }, engine: { label: 'LTX' }, kept: scenes.map((sceneId) => ({ sceneId, assetId: `ast_${sceneId}`, shot: 'A quiet wooden desk with a small lamp and an open notebook, seen from above.' })) });

/** A video, its real routes and its real job handlers. `presenter`: none | photo | camera | own (his own narration). */
export function rig({ name, presenter = 'none', engine = 'kokoro', clips = false, approved = 'none', handlerSecrets = kaggleSecrets, db }) {
  const v = planVideo({ name, fullAi: true, aiClipsEngine: clips ? 'ltx' : null, approved, voice: { engine }, noFacts: true, ...(db ? { db } : {}) });
  if (presenter === 'photo' || presenter === 'camera') {
    addVersion(v.db, v.id, { ...v.pkg(), presenter: { mode: presenter, assetId: 'ast_presenter' } }, { createdBy: 'test' });
  }
  if (presenter === 'own') asset(v, 'audio_narration', 'ast_own');
  const router = createRouter();
  registerStoryboard(router, { db: v.db, secrets: kaggleSecrets, getSettings: () => v.settings });
  const handlers = createHandlers({ db: v.db, secrets: handlerSecrets, getSettings: () => v.settings });
  return { ...v, router, handlers };
}
export const get = async (r) => (await callRoute(r.router, 'GET', `/api/content/${r.id}/storyboard`)).data;
export const pressRaw = async (r) => callRoute(r.router, 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId });
export const press = async (r) => (await callRoute(r.router, 'POST', `/api/content/${r.id}/storyboard/approve`, { versionId: (await get(r)).versionId })).data;
export const totals = (r) => ({ voice: count(r, 'voice_runs'), clips: count(r, 'ai_clip_runs'), renders: renderJobs(r.db, r.id).length });
export const points = (r) => aiClipChoices(r.db, r.settings, r.id).points.filter((p) => p.suggested && !p.blocked).map((p) => p.sceneId);

/** Runs the press started "come back" (made, or failed) and the fullai.next jobs they leave are run by the real handler, until nothing moves. */
export async function settle(r, { ok = true } = {}) {
  for (let round = 0; round < 8; round += 1) {
    let moved = false;
    for (const run of r.db.all("SELECT * FROM voice_runs WHERE status = 'queued'")) {
      if (ok) asset(r, 'voice_narration', `ast_voice_${run.id}`, JSON.stringify({ narrationFingerprint: fingerprint(r.pkg()) }));
      r.db.run('UPDATE voice_runs SET status = ? WHERE id = ?', ok ? 'done' : 'failed', run.id);
      runBack(r.db, { contentId: r.id, kind: 'voice', runId: run.id, ok });
      moved = true;
    }
    for (const run of r.db.all("SELECT * FROM ai_clip_runs WHERE status IN ('queued', 'running')")) {
      if (ok) await attach(r, JSON.parse(run.tasks_json).map((t) => t.sceneId).filter((id) => !r.pkg().scenes.find((s) => s.id === id)?.broll), run.id);
      r.db.run('UPDATE ai_clip_runs SET status = ? WHERE id = ?', ok ? 'done' : 'failed', run.id);
      runBack(r.db, { contentId: r.id, kind: 'clips', runId: run.id, ok });
      moved = true;
    }
    moved = (await drain(r)) || moved;
    if (!moved) return;
  }
}


/** The routes of a rig, with other secrets (a press that cannot reach Kaggle). */
export function routerWith(r, secrets) {
  const router = createRouter();
  registerStoryboard(router, { db: r.db, secrets, getSettings: () => r.settings });
  return router;
}

/** The real import code of a voice run that finished on Kaggle, whose files then cannot be filed (the "kept for recovery" end). */
export async function endVoiceRunForTest(r, runId) {
  const { pollVoiceRun } = await import('../src/cloud/voice-runs.js');
  const slug = `asm-voice-run-${runId.toLowerCase().replace(/_/g, '-')}`;
  r.db.run("UPDATE voice_runs SET status = 'running', owner = 'tester', kernel_ref = ?, started_at = ?, notebook_seen = 1 WHERE id = ?", `tester/${slug}`, nowIso(), runId);
  const outputs = { 'vo.wav': Buffer.from('RIFF'), 'vo_timeline.json': Buffer.from('{}'), 'report.json': Buffer.from(JSON.stringify({ candidateManifestVersion: 1 })) };
  const kaggle = {
    kernelStatus: async () => ({ status: 'COMPLETE' }),
    kernelOutput: async () => ({ files: Object.keys(outputs).map((name) => ({ name, url: `https://storage.googleapis.com/${name}` })) }),
    download: async (url, dest) => (await import('node:fs')).writeFileSync(dest, outputs[url.split('/').at(-1)]),
    deleteKernel: async () => {},
    deleteDataset: async () => {},
  };
  const result = await pollVoiceRun({ db: r.db, settings: r.settings, runId, client: kaggle, secrets: null });
  if (!result.retainedForRecovery) throw new Error(`the run did not end as kept for recovery: ${JSON.stringify(result)}`);
}

/** A restore of this database: what it does to runs that were under way. */
export function restoreEndsRunsForTest(r, trust = 'local') {
  return import('../src/ops/after-restore.js').then(({ lockDownRestored }) => lockDownRestored(r.db.raw, trust));
}

/** The fullai.next jobs the runs left are run by the real handler. True when there was one. */
export async function drain(r) {
  let any = false;
  for (const job of r.db.all("SELECT * FROM jobs WHERE type = 'fullai.next' AND status = 'queued'")) {
    await r.handlers['fullai.next'](JSON.parse(job.payload_json), { log() {} });
    r.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
    any = true;
  }
  return any;
}

/** What a finished video keeps through a restore: its version, his approval to publish, its scheduled posts. */
export const publishState = (r) => ({
  current: r.version().id,
  approved: r.db.get('SELECT approved_version_id AS a FROM content_items WHERE id = ?', r.id).a,
  posts: r.db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')", r.id).n,
});

/** The video is made, he approved it for publishing and a post is scheduled (what a finished video looks like in the database). */
export function finishVideo(r) {
  const vid = r.version().id;
  r.db.run("INSERT INTO renders (id, content_id, version_id, status, created_at) VALUES (?, ?, ?, 'succeeded', ?)", `rnd_${vid}`, r.id, vid, nowIso());
  r.db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'content.render' AND status = 'queued'");
  r.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES (?, ?, ?, 'h', 'approved', 'owner', ?)", `apr_${vid}`, r.id, vid, nowIso());
  r.db.run("UPDATE content_items SET approved_version_id = ?, state = 'scheduled' WHERE id = ?", vid, r.id);
  r.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', ?, ?, 'scheduled', 'auto', ?, ?)", `post_${vid}`, r.id, vid, `apr_${vid}`, nowIso(), nowIso());
  return publishState(r);
}
