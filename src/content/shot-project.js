// Persistent, voice-first shot planning. Selecting footage never alters source files, narration or the script.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { currentVersion, getItem } from './store.js';
import { validateShotPlan, compileShotPlan, requireCompleteShotPlan } from './shot-plan.js';
import { invalid, conflict, notFound } from '../core/errors.js';
import { canonicalJson, nowIso, parseJson, sha256, sha256File } from '../core/util.js';
import { insideDir } from '../core/safe-paths.js';
import { paths } from '../config.js';
import { savedTranscript } from '../media/transcript.js';
import { speechText } from '../media/tts.js';
import { probeMp4, locateFfmpeg, runBinary } from '../media/ffmpeg.js';
import { mediaUrl } from '../web/http.js';

const VISUALS = new Set(['ai_video', 'screen_recording', 'presenter_video', 'avatar_video', 'take_video', 'edited_video']);
const NARRATIONS = new Set(['voice_narration', 'audio_narration']);
const hashOfNarration = (scenes) => sha256(scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n'));
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const identifier = (x) => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(x);
const rounding = (x) => Math.round(x * 1e9) / 1e9;
const isGenerated = (a) => a.kind === 'ai_video' || a.kind === 'avatar_video' || a.origin === 'generated' || a.origin === 'google-cloud'
  || (a.kind === 'edited_video' && Boolean(a.illustrative));

async function inspectNarration(file) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v','error','-protocol_whitelist','file','-print_format','json','-show_format','-show_streams',file], { timeoutMs: 60_000 });
  return JSON.parse(stdout);
}

function owned(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !fs.existsSync(file)) return false;
  const actual = fs.realpathSync(file);
  return fs.statSync(actual).isFile() && [paths.uploads, paths.media].some((dir) => fs.existsSync(dir) && insideDir(fs.realpathSync(dir), actual));
}
function asset(db, contentId, assetId) {
  if (!identifier(assetId)) throw invalid('Choose a valid media asset ID');
  const a = db.get('SELECT * FROM assets WHERE id = ? AND content_id = ?', assetId, contentId);
  if (!a) throw notFound('Media of this video');
  if (!owned(a.path) || !/^[a-f0-9]{64}$/.test(a.sha256 ?? '')) throw invalid('This media is missing or unverified; relink it before use');
  return a;
}
function current(db, contentId, versionId = null, { edit = false } = {}) {
  if (!identifier(contentId) || (versionId !== null && !identifier(versionId))) throw invalid('Choose a current video and version');
  const item = getItem(db, contentId); const v = currentVersion(db, contentId);
  if (!v || (versionId && v.id !== versionId)) throw conflict('The script version changed; restart shot planning from the current narration');
  if (edit && ['uploading', 'published', 'cancelled'].includes(item.state)) throw conflict('This video cannot edit shots in its current state');
  return v;
}
function revision(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw invalid('Refresh the shot project before saving');
  return value;
}
function readRow(db, contentId, expectedRev = null, { edit = false } = {}) {
  getItem(db, contentId);
  const row = db.get('SELECT * FROM shot_projects WHERE content_id = ?', contentId);
  if (!row) throw notFound('Saved shot project');
  if (expectedRev !== null && row.rev !== revision(expectedRev)) throw conflict('The shot project changed in another window; refresh before saving');
  const v = current(db, contentId, null, { edit });
  if (edit && row.version_id !== v.id) throw conflict('The script changed since this shot project was saved; start again with its current narration');
  let plan;
  try { plan = validateShotPlan(JSON.parse(row.plan_json)); } catch { throw conflict('The saved shot project is damaged; restore its backup before continuing'); }
  if (edit) {
    const issues = narrationIssues(db, contentId, v, plan);
    if (issues.length) throw conflict(issues[0].message, 'Start again from the current measured narration.');
  }
  return { row, plan, version: v };
}
function narrationReason(a, version) {
  const meta = parseJson(a.meta_json, {});
  const pinned = version.package.voice?.narrationAssetId;
  if (pinned && pinned !== a.id) return 'A different narration is selected for this script; select that narration';
  if (!pinned && meta.narrationFingerprint !== hashOfNarration(version.package.scenes)) return 'The voice does not match this script fingerprint';
  if (!Array.isArray(meta.scenes) || meta.scenes.length !== version.package.scenes.length
    || meta.scenes.some((s, i) => s.id !== version.package.scenes[i].id || !finite(s.start) || !finite(s.end) || s.start < 0 || s.end <= s.start || (i && s.start < meta.scenes[i - 1].end - 0.001))) return 'Measured scene timing is missing or does not match the current point order';
  if (a.kind === 'audio_narration') {
    const heard = savedTranscript(a);
    if (!heard?.provenance.heard || heard.clock !== 'file') return 'Use a measured ASR/manual transcript on the file clock; estimated timings cannot start shots';
  } else if (!meta.words || typeof meta.words !== 'object' || Array.isArray(meta.words)) return 'The narration is missing its measured words';
  return null;
}
function measuredWords(a, version, duration) {
  const reason = narrationReason(a, version);
  if (reason) throw invalid(reason);
  const meta = parseJson(a.meta_json, {});
  if (meta.scenes.at(-1).end > duration + 0.06) throw invalid('The saved scene timings extend beyond the narration file');
  const all = [];
  const transcript = a.kind === 'audio_narration' ? savedTranscript(a) : null;
  const used = new Set();
  for (const scene of meta.scenes) {
    const words = transcript ? transcript.words.filter((w, i) => {
      const inScene = w.start >= scene.start - 0.001 && w.end <= scene.end + 0.001;
      if (inScene) used.add(i); return inScene;
    }) : meta.words[scene.id];
    if (!Array.isArray(words) || !words.length || words.length > 3000) throw invalid('Every point needs its actual timed narration words');
    words.forEach((w, i) => {
      if (typeof w.text !== 'string' || !w.text.trim() || w.text.length > 100 || !finite(w.start) || !finite(w.end)
        || w.est || w.start < scene.start - 0.001 || w.end > scene.end + 0.001 || w.end <= w.start || (i && w.start < words[i - 1].start)) throw invalid('Narration word timing is missing, estimated or outside its actual scene');
      all.push({ id: `w_${sha256(`${a.id}:${scene.id}:${i}:${w.text}:${w.start}:${w.end}`).slice(0, 24)}`,
        sceneId: scene.id, text: w.text, start: w.start, end: w.end });
    });
  }
  if (transcript && used.size !== transcript.words.length) throw invalid('The measured scene map leaves spoken words outside its points');
  return { words: all, scenes: meta.scenes };
}

function narrationIssues(db, contentId, version, plan) {
  try {
    const a = asset(db, contentId, plan.narration.assetId);
    if (a.sha256 !== plan.narration.sha256) throw conflict('The selected narration changed; start again from its intact current source');
    const actual = measuredWords(a, version, plan.narration.durationSeconds);
    if (canonicalJson(actual.words) !== canonicalJson(plan.narration.words)) throw conflict('The narration transcript/timing changed; refresh this shot project before assembly');
    return [];
  } catch (err) { return [{ code: 'narration_changed', message: err.message, required: true }]; }
}

function publicAssets(db, contentId, version) {
  const rows = db.all('SELECT * FROM assets WHERE content_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1000', contentId);
  const visual = rows.filter((a) => VISUALS.has(a.kind)).map((a) => ({ id: a.id, name: a.original_name ?? a.id, kind: a.kind,
    generated: isGenerated(a),
    blocked: isGenerated(a) && a.kind !== 'ai_video' ? 'Use synthetic presenter/assembled media in its existing production route; this pilot selects real clips or AI B-roll' : null,
    rights: a.usage_rights, privacyChecked: Boolean(a.privacy_checked), missing: !owned(a.path),
    url: owned(a.path) ? mediaUrl(paths.data, a.path) : null }));
  const narrations = rows.filter((a) => NARRATIONS.has(a.kind)).map((a) => ({ id: a.id, name: a.original_name ?? a.id, kind: a.kind,
    selected: version.package.voice?.narrationAssetId === a.id, blocked: !owned(a.path) ? 'The narration file is missing' : narrationReason(a, version),
    url: owned(a.path) ? mediaUrl(paths.data, a.path) : null }));
  return { assets: visual, narrations };
}

export function getShotProject(db, contentId) {
  const v = current(db, contentId);
  const existing = db.get('SELECT * FROM shot_projects WHERE content_id = ?', contentId);
  if (!existing) return { rev: 0, versionId: v.id, plan: null, issues: [], complete: false, stale: false, ...publicAssets(db, contentId, v) };
  const { row, plan } = readRow(db, contentId);
  const compiled = compileShotPlan(plan);
  const issues = [...compiled.issues];
  if (row.version_id !== v.id) issues.unshift({ code: 'stale_version', message: 'The script changed. Start again from the current measured narration.', required: true });
  else issues.unshift(...narrationIssues(db, contentId, v, plan));
  return { rev: row.rev, versionId: row.version_id, currentVersionId: v.id, plan, complete: !issues.some((issue) => issue.required),
    issues, stale: row.version_id !== v.id || issues.some((i) => i.code === 'narration_changed'), ...publicAssets(db, contentId, v) };
}

/** Starting/restarting is a deliberate CAS mutation; the existing narration remains untouched. */
export async function startShotProject(db, contentId, { versionId, narrationAssetId, rev = 0 } = {}, { inspect = inspectNarration } = {}) {
  revision(rev);
  if (!identifier(narrationAssetId) || !identifier(versionId)) throw invalid('Choose the current script and a valid measured narration');
  const v = current(db, contentId, versionId, { edit: true });
  if (!versionId || !NARRATIONS.has(db.get('SELECT kind FROM assets WHERE id = ? AND content_id = ?', narrationAssetId, contentId)?.kind)) throw invalid('Choose the current script and one of its measured narration assets');
  const a = asset(db, contentId, narrationAssetId);
  const reason = narrationReason(a, v); if (reason) throw invalid(reason);
  if (await sha256File(a.path) !== a.sha256) throw conflict('The narration changed on disk; select its intact source');
  const p = await inspect(a.path);
  const duration = Number(p.format?.duration);
  if (!(p.streams ?? []).some((s) => s.codec_type === 'audio') || !Number.isFinite(duration) || duration <= 0 || duration > 3600) throw invalid('The narration needs a readable bounded audio track');
  const { words, scenes } = measuredWords(a, v, duration);
  const plan = validateShotPlan({ version: 1, fps: { num: 30, den: 1 }, narration: { assetId: a.id, sha256: a.sha256, durationSeconds: duration, words },
    shots: v.package.scenes.map((s, i) => {
      const ws = words.filter((w) => w.sceneId === s.id);
      return { id: `shot_${sha256(`${a.id}:${s.id}:${i}`).slice(0, 20)}`, revision: 1, sceneId: s.id, sceneRole: s.role,
        purpose: s.role === 'demo' ? 'Show the real demonstration' : i === 0 ? 'Show the real opening' : 'Show this spoken point',
        kind: s.role === 'demo' ? 'demo' : i === 0 ? 'presenter' : 'illustration', required: true,
        anchor: { firstWordId: ws[0].id, lastWordId: ws.at(-1).id, narrationHash: a.sha256 },
        timeline: { start: i === 0 ? 0 : scenes[i].start, end: i + 1 < scenes.length ? scenes[i + 1].start : duration },
        layout: 'full', aspectRatio: '16:9', brief: '', candidateId: null, candidates: [], sourceIn: 0, state: 'ready' };
    }) });
  if (await sha256File(a.path) !== a.sha256) throw conflict('The narration changed while its timing was being read');
  db.tx(() => {
    current(db, contentId, versionId, { edit: true });
    if (narrationIssues(db, contentId, v, plan).length) throw conflict('The narration metadata changed while shot planning started; refresh before trying again');
    const row = db.get('SELECT rev FROM shot_projects WHERE content_id = ?', contentId);
    if ((row?.rev ?? 0) !== rev) throw conflict('The shot project changed; refresh before starting again');
    if (row) db.run('UPDATE shot_projects SET version_id=?,rev=rev+1,plan_json=?,updated_at=? WHERE content_id=? AND rev=?', v.id, JSON.stringify(plan), nowIso(), contentId, rev);
    else db.run('INSERT INTO shot_projects(content_id,version_id,rev,plan_json,updated_at) VALUES (?,?,1,?,?)', contentId, v.id, JSON.stringify(plan), nowIso());
  });
  return getShotProject(db, contentId);
}

function shape(command, allowed) {
  if (!command || typeof command !== 'object' || Array.isArray(command) || Object.keys(command).some((k) => !allowed.includes(k))) throw invalid('The shot command contains unsupported fields');
}
function fpsOf(s) {
  const m = /^(\d+)\/(\d+)$/.exec(String(s.avg_frame_rate ?? s.r_frame_rate));
  if (!m || Number(m[1]) <= 0 || Number(m[2]) <= 0 || Number(m[1]) > 120000 || Number(m[2]) > 10000) throw invalid('The selected clip needs a readable rational frame rate');
  return { num: Number(m[1]), den: Number(m[2]) };
}

export async function commandShotProject(db, contentId, { rev, command } = {}, { inspect = probeMp4 } = {}) {
  revision(rev);
  if (!command || typeof command !== 'object' || Array.isArray(command) || !identifier(command.shotId)) throw invalid('Choose a valid shot command');
  const { plan, row } = readRow(db, contentId, rev, { edit: true });
  const shot = plan.shots.find((s) => s.id === command?.shotId);
  if (!shot) throw notFound('Shot of this project');
  if (command.type === 'shot.split') {
    shape(command, ['type', 'shotId', 'at']);
    const { start, end } = shot.timeline;
    if (!finite(command.at) || command.at <= start + 1 / 30 || command.at >= end - 1 / 30 || plan.shots.length >= 200) throw invalid('Split inside the shot, leaving at least one visible frame on both sides');
    const ws = plan.narration.words.filter((w) => w.sceneId === shot.sceneId);
    const left = ws.filter((w) => w.start < command.at && w.end > start);
    const right = ws.filter((w) => w.end > command.at && w.start < end);
    if (!left.length || !right.length) throw invalid('Choose a cut between spoken words; an empty pause alone is not a new shot');
    const rightShot = structuredClone(shot);
    const originalIn = shot.sourceIn;
    rightShot.id = `shot_${crypto.randomBytes(10).toString('hex')}`;
    rightShot.revision = 1; rightShot.timeline = { start: command.at, end };
    rightShot.anchor = { firstWordId: right[0].id, lastWordId: right.at(-1).id, narrationHash: plan.narration.sha256 };
    shot.timeline.end = command.at;
    shot.anchor.firstWordId = left[0].id; shot.anchor.lastWordId = left.at(-1).id; shot.revision += 1;
    if (shot.candidateId) {
      const leftSeconds = command.at - start;
      shot.sourceOut = rounding(originalIn + leftSeconds);
      rightShot.sourceIn = shot.sourceOut;
      rightShot.sourceOut = rounding(originalIn + end - start);
    }
    plan.shots.splice(plan.shots.findIndex((s) => s.id === shot.id) + 1, 0, rightShot);
  } else if (command.type === 'shot.select') {
    shape(command, ['type', 'shotId', 'assetId', 'sourceIn', 'sourceOut']);
    const a = asset(db, contentId, command.assetId);
    if (!VISUALS.has(a.kind)) throw invalid('Choose a local video clip for this shot');
    const actual = await sha256File(a.path);
    if (actual !== a.sha256) throw conflict('The chosen clip changed on disk; relink its intact source');
    const p = await inspect(a.path);
    const video = (p.streams ?? []).find((s) => s.codec_type === 'video');
    const duration = Number(p.format?.duration);
    if (!video || !Number.isFinite(duration) || duration <= 0 || duration > 3600 || !Number.isInteger(video.width) || !Number.isInteger(video.height) || video.width < 2 || video.height < 2) throw invalid('The selected file is not a readable bounded video');
    const sourceIn = command.sourceIn ?? 0;
    const target = shot.timeline.end - shot.timeline.start;
    const sourceOut = command.sourceOut ?? rounding(sourceIn + target);
    if (!finite(sourceIn) || !finite(sourceOut) || sourceIn < 0 || sourceOut <= sourceIn || sourceOut > duration + 0.001 || sourceOut - sourceIn + 0.001 < target) throw invalid('This source range is shorter than the shot; split the shot or choose a longer clip');
    const meta = parseJson(a.meta_json, {});
    const generated = isGenerated(a);
    if (generated && (shot.sceneRole === 'hook' || shot.kind === 'demo' || shot.kind === 'proof' || shot.sceneRole === 'demo' || shot.timeline.start === 0)) throw invalid('The opening and real proof/demo need real footage; a generated clip cannot substitute');
    if (generated && a.kind !== 'ai_video') throw invalid('Use synthetic presenter or assembled media in its existing production route; this pilot takes real footage or AI B-roll');
    const id = `candidate_${sha256(`${a.id}:${actual}`).slice(0, 24)}`;
    const candidate = { id, assetId: a.id, sha256: actual, origin: generated ? 'generated' : 'real', durationSeconds: duration,
      fps: fpsOf(video), status: 'needs-review', ...(generated ? { label: 'AI-generated illustration' } : {}) };
    if (meta.veo?.provenance?.operationName || a.origin === 'google-cloud') {
      // Generated file clocks are measured; never claim a fabricated native 10-second Veo request.
      const native = [4, 6, 8].find((seconds) => Math.abs(duration - seconds) <= 0.35);
      if (!native) throw invalid('This Veo candidate does not have a native 4, 6 or 8-second duration');
      candidate.provider = 'google-cloud'; candidate.nativeDurationSeconds = native;
      if (typeof meta.model === 'string') candidate.model = meta.model;
    }
    shot.candidates = [...shot.candidates.filter((c) => c.id !== id), candidate].slice(-30);
    shot.candidateId = id; shot.sourceIn = sourceIn; shot.sourceOut = sourceOut; shot.revision += 1;
    if (await sha256File(a.path) !== actual) throw conflict('The chosen clip changed while its timing was read');
  } else if (command.type === 'shot.clear') {
    shape(command, ['type', 'shotId']);
    shot.candidateId = null; shot.sourceIn = 0; delete shot.sourceOut; shot.revision += 1;
  } else throw invalid('Choose a supported shot action: split, select or clear');
  const checked = validateShotPlan(plan);
  // The compiler can report other unresolved shots, but this command must not introduce a bad selected interval.
  const compiled = compileShotPlan(checked);
  if (compiled.issues.some((issue) => issue.shotId === shot.id && ['invalid_native_duration','generated_proof','generated_opener','insufficient_coverage','unresolved_anchor','anchor_outside_shot'].includes(issue.code))) throw invalid('This shot does not cover its anchored narration', compiled.issues.filter((issue) => issue.shotId === shot.id));
  db.tx(() => {
    readRow(db, contentId, rev, { edit: true });
    const changed = db.run('UPDATE shot_projects SET rev=rev+1,plan_json=?,updated_at=? WHERE content_id=? AND rev=? AND version_id=?', JSON.stringify(checked), nowIso(), contentId, rev, row.version_id);
    if (Number(changed.changes) !== 1) throw conflict('The shot project changed; refresh before saving');
  });
  return getShotProject(db, contentId);
}

export function assembleShotProject(db, veoRuntime, contentId, { rev } = {}) {
  const { row, plan } = readRow(db, contentId, revision(rev), { edit: true });
  requireCompleteShotPlan(plan);
  if (!veoRuntime?.queueAssembly) throw invalid('The local shot assembly handler is not registered');
  return db.tx(() => {
    readRow(db, contentId, rev, { edit: true });
    return veoRuntime.queueAssembly(contentId, { versionId: row.version_id, plan });
  });
}
