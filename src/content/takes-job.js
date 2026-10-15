// His recorded takes, from upload to one camera clip (AI Edit plan, stage 4). Takes are uploaded as
// assets of kind 'take_video' (one shot per file, or several attempts in one). Then:
//   1. transcribe — Whisper large-v3 on Kaggle (only the sound goes up; deleted after, checked)
//      when he turned cloud rendering on (Setup → Cloud, with its token), else this PC's speech engine (Deepgram when he set it
//      up, else Whisper base, which is weak on Hinglish); each take's look and sound are measured;
//   2. plan — the attempts at every point found and scored from the transcripts, chosen together,
//      reviewed by the AI on the transcripts only (src/content/take-plan.js); saved with the script;
//   3. join — the chosen parts cut (never inside a word) and joined into a camera clip with its
//      transcript; it becomes the video's camera clip, and the video renders as usual.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addVersion } from './store.js';
import { editablePackage, setPresenter } from './presenter-actions.js';
import { planTakes } from './take-plan.js';
import { parseTranscript, savedTranscript } from '../media/transcript.js';
import { measureTakeLook } from '../media/take-measure.js';
import { cutList, joinedWords } from '../media/take-choice.js';
import { joinTakes } from '../media/assemble.js';
import { hearRecording } from '../media/timing.js';
import { romaniseToken } from '../media/romanise.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { ASR_SOURCE, romanisedWords, transcribeOnKaggle } from '../cloud/asr-kaggle.js';
import { createKaggleClient } from '../cloud/kaggle.js';
import { cloudConfigured } from '../cloud/batches.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { editPreferences } from '../analytics/edit-learning.js';
import { getBrandMemory } from '../core/settings.js';
import { structuredCall } from '../ai/llm.js';
import { paths } from '../config.js';
import { invalid } from '../core/errors.js';
import { newId, nowIso, parseJson, sha256File, truncate } from '../core/util.js';

export const TAKE_KIND = 'take_video';
const MAX_TAKES = 30;

/** This video's takes, oldest first: asset rows with their meta parsed. */
export function takesOf(db, contentId) {
  return db.all('SELECT * FROM assets WHERE kind = ? AND content_id = ? ORDER BY created_at, id LIMIT ?', TAKE_KIND, contentId, MAX_TAKES)
    .map((a) => ({ ...a, meta: parseJson(a.meta_json, {}) }));
}

const setMeta = (db, take, patch) => db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...take.meta, ...patch }), take.id);

/** A take's words heard on this PC (romanised), or null. */
async function hearOnPc({ take, pkg, settings, secrets, log }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-take-'));
  try {
    const wav = path.join(work, 'take.wav');
    await ffmpeg(['-v', 'error', '-i', take.path, '-vn', '-ac', '1', '-ar', '16000', wav], { timeoutMs: 10 * 60_000 });
    const keyterms = [...new Set(pkg.scenes.flatMap((s) => s.narration.match(/\b[A-Z][\w.-]{2,}\b/g) ?? []))].slice(0, 50);
    const { heard } = await hearRecording({ wav, language: pkg.language, settings, secrets, keyterms, log });
    return heard?.words?.length ? { words: heard.words.map((w) => ({ text: romaniseToken(String(w.text).trim()).replace(/[<>]/g, '').slice(0, 40), start: w.start, end: w.end })).filter((w) => /[\p{L}\p{N}]/u.test(w.text)), engine: heard.engine ?? 'this PC (Whisper)' } : null;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Keep a transcript with a take (checked like any transcript: in order, inside the take). */
function saveTranscript(db, take, transcript) {
  const t = parseTranscript(transcript, { duration: take.meta.takeLook?.seconds ?? Infinity });
  setMeta(db, take, { transcript: t });
  return t.words.length;
}

/**
 * Job 'takes.transcribe': every take of the video without a transcript gets one, and every take its
 * look and sound. `asr`, `hear`, `kaggleClient` are for the tests. Returns { transcribed, where, cleanup }.
 */
export async function transcribeTakes({ db, secrets, settings, contentId, log = () => {}, heartbeat = () => {}, kaggleClient = null, asr = transcribeOnKaggle, hear = hearOnPc }) {
  const pkg = editablePackage(db, contentId);
  for (const take of takesOf(db, contentId).filter((t) => !t.meta.takeLook)) {
    setMeta(db, take, { takeLook: await measureTakeLook(take.path) });
    heartbeat();
  }
  const todo = takesOf(db, contentId).filter((t) => !savedTranscript(t));
  if (!todo.length) return { transcribed: 0, where: null, cleanup: null };
  // His recordings' sound goes to Kaggle only when he turned the cloud on himself (Setup → Cloud).
  if (kaggleClient || cloudConfigured(settings, secrets)) {
    const kaggle = kaggleClient ?? createKaggleClient({ token: await secrets.get('kaggle_api_token'), timeoutMs: 120_000 });
    const prompt = pkg.scenes.map((s) => s.narration).join(' ');
    const { results, cleanup } = await asr({ kaggle, files: todo.map((t) => ({ name: t.id, path: t.path })), prompt, log, heartbeat });
    let transcribed = 0;
    for (const take of todo) {
      const words = romanisedWords(results[take.id]);
      if (words.length) transcribed += saveTranscript(db, take, { source: ASR_SOURCE, method: 'asr', words }) ? 1 : 0;
      else log(`take ${take.original_name}: Kaggle heard no words`, null, 'warn');
    }
    return { transcribed, where: 'kaggle', cleanup: cleanup ? { allVerified: cleanup.allVerified, pending: cleanup.pending } : null };
  }
  log('the cloud is off (Setup → Cloud): the takes are transcribed on this PC (weaker on Hinglish)', null, 'warn');
  let transcribed = 0;
  for (const take of todo) {
    const heard = await hear({ take, pkg, settings, secrets, log });
    heartbeat();
    if (heard?.words.length) transcribed += saveTranscript(db, take, { source: truncate(heard.engine, 120), method: 'asr', words: heard.words }) ? 1 : 0;
  }
  return { transcribed, where: 'pc', cleanup: null };
}

/** The takes the planner reads: { id, words, look, sound }, only those with a transcript. */
const plannable = (db, contentId) => takesOf(db, contentId).map((t) => ({ t, tr: savedTranscript(t) })).filter((x) => x.tr)
  .map(({ t, tr }) => ({ id: t.id, words: tr.words, look: t.meta.takeLook?.look ?? null, sound: { clipped: Boolean(t.meta.takeLook?.clipped) }, exclude: t.meta.exclude ?? [] }));

/**
 * Job 'takes.plan': plan the joins and save the plan with the script (a new version, no render).
 * Returns { versionNo, by, missing: [point numbers no take has] }.
 */
export async function planJoins({ db, secrets, settings, contentId, jobId = null, log = () => {}, call = structuredCall, listModels }) {
  const pkg = editablePackage(db, contentId);
  const takes = plannable(db, contentId);
  if (!takes.length) throw invalid('No take has a transcript yet: transcribe the takes first');
  const ai = await editAiSettings({ settings, secrets, ...(listModels ? { listModels } : {}) });
  const exclude = Object.fromEntries(takes.map((t) => [t.id, t.exclude]));
  const plan = await planTakes({ scenes: pkg.scenes, takes, exclude, log, preferences: editPreferences(db, getBrandMemory(db)), call: ai.none ? null : (a) => call({ db, secrets, settings: ai.settings, jobId, contentId, ...a }) });
  const v = addVersion(db, contentId, { ...pkg, takePlan: { madeAt: nowIso(), by: truncate(plan.by, 120), points: plan.points } }, { createdBy: 'takes', note: `Takes planned (${truncate(plan.by, 60)})`, actor: 'system' });
  const missing = plan.points.map((p, i) => (p.takeId ? null : i + 1)).filter(Boolean);
  log(`takes planned v${v.version_no}${missing.length ? `; no take has point(s) ${missing.join(', ')}` : ''}`);
  return { versionNo: v.version_no, by: plan.by, missing };
}

/**
 * Job 'takes.join': cut the planned parts and join them into one camera clip (with its transcript),
 * then make it the video's camera clip (renders, or waits). Returns { assetId, seconds, segments }.
 */
export async function joinPlannedTakes({ db, settings, contentId, log = () => {} }) {
  const pkg = editablePackage(db, contentId);
  const plan = pkg.takePlan;
  if (!plan) throw invalid('Plan the takes first');
  // A point no take has would be missing from the video while the script still says it.
  const missing = plan.points.map((p, i) => (p.takeId ? null : i + 1)).filter(Boolean);
  if (missing.length === plan.points.length) throw invalid('No point has a take: record the video first');
  if (missing.length) throw invalid(`No take has point${missing.length > 1 ? 's' : ''} ${missing.join(', ')}: record ${missing.length > 1 ? 'them' : 'it'} and add the take, or take the point out of the script`);
  const takes = Object.fromEntries(takesOf(db, contentId).map((t) => [t.id, t]));
  const words = {};
  for (const p of plan.points.filter((x) => x.takeId)) {
    const take = takes[p.takeId];
    const tr = take ? savedTranscript(take) : null;
    if (!tr) throw invalid('A planned take is gone or has no transcript: plan the takes again');
    words[p.takeId] = { words: tr.words, duration: take.meta.takeLook?.seconds ?? Number((await probe(take.path)).format?.duration) };
  }
  const choices = plan.points.map((p) => ({ sceneId: p.sceneId, attempt: p.takeId ? { takeId: p.takeId, start: p.start, end: p.end } : null }));
  const drop = Object.fromEntries(plan.points.map((p) => [p.sceneId, p.drop]));
  const segments = cutList(choices, words, { drop });
  const id = newId('ast');
  const out = path.join(paths.uploads, `${id}.mp4`);
  const joined = await joinTakes({ segments: segments.map((s) => ({ file: takes[s.takeId].path, in: s.in, out: s.out })), out, preset: settings.hardware.x264Preset });
  log(`joined ${segments.length} part(s) from ${new Set(segments.map((s) => s.takeId)).size} take(s): ${joined.seconds} s`);
  const transcript = parseTranscript({ source: `${ASR_SOURCE}, joined from the takes`, method: 'asr', words: joinedWords(segments) }, { duration: joined.seconds + 0.5 });
  const meta = { transcript, joinedFrom: { madeAt: nowIso(), segments: segments.map((s) => ({ sceneId: s.sceneId, takeId: s.takeId, in: s.in, out: s.out })) } };
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'presenter_video', ?, ?, ?, 'user_upload', '', '', 'owned', 'His own takes, joined by the app', '["youtube","instagram","facebook"]', 1, 0, 0, ?, ?, ?)`,
    id, out, `takes joined (${segments.length} parts).mp4`, await sha256File(out), contentId, nowIso(), JSON.stringify(meta),
  );
  const applied = setPresenter(db, settings, contentId, { mode: 'camera', assetId: id });
  return { assetId: id, seconds: joined.seconds, segments: segments.length, ...applied };
}
