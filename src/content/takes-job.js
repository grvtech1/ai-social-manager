// His recorded takes, from upload to one camera clip (AI Edit plan, stage 4). Takes are uploaded as
// assets of kind 'take_video' (one shot per file, or several attempts in one). Then:
//   1. transcribe — Whisper large-v3 on Kaggle (only the sound goes up; deleted after, checked)
//      when he turned cloud rendering on (Setup → Cloud, with its token), else Whisper base on this PC
//      (weak on Hinglish; never another service); the parts he left out of a take are silenced first;
//      each take's look and sound are measured; a Kaggle run cut short is cleaned up later;
//   2. plan — the attempts at every point found and scored from the transcripts, chosen together,
//      reviewed by the AI on the transcripts only (src/content/take-plan.js); saved with the script;
//   3. join — the chosen parts cut (never inside a word) and joined into a camera clip with its
//      transcript; it becomes the video's camera clip, and the video renders as usual.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addVersion, currentVersion } from './store.js';
import { assertUnchanged, editablePackage, setPresenter } from './presenter-actions.js';
import { planTakes } from './take-plan.js';
import { MAX_TRANSCRIPT_WORDS, parseTranscript, savedTranscript } from '../media/transcript.js';
import { measureTakeLook } from '../media/take-measure.js';
import { facePython, scanTakeFace } from '../media/take-face.js';
import { cutList, joinedWords } from '../media/take-choice.js';
import { joinTakes } from '../media/assemble.js';
import { hearRecording } from '../media/timing.js';
import { romaniseToken } from '../media/romanise.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { ASR_SOURCE, romanisedWords, soundArgs, transcribeOnKaggle } from '../cloud/asr-kaggle.js';
import { cleanupKaggle } from '../cloud/kaggle-cleanup.js';
import { createKaggleClient } from '../cloud/kaggle.js';
import { cloudConfigured } from '../cloud/batches.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { editPreferences } from '../analytics/edit-learning.js';
import { getBrandMemory } from '../core/settings.js';
import { structuredCall } from '../ai/llm.js';
import { paths } from '../config.js';
import { assertDiskSpace } from '../ops/prune.js';
import { invalid } from '../core/errors.js';
import { newId, nowIso, parseJson, sha256File, truncate } from '../core/util.js';

export const TAKE_KIND = 'take_video';
export const MAX_TAKES = 30;
// Words across all the takes the planner reads (about an hour of speech): the attempt finder is quadratic.
const MAX_WORDS = 12000;
// A Kaggle run still going is never swept: only notes older than this.
const SWEEP_AFTER_MS = 3 * 3600_000;
const ASR_PENDING = 'asr_kaggle_pending';

/** This video's newest takes (at most MAX_TAKES), oldest first: asset rows with their meta parsed. */
export function takesOf(db, contentId) {
  return db.all('SELECT * FROM assets WHERE kind = ? AND content_id = ? ORDER BY created_at DESC, id DESC LIMIT ?', TAKE_KIND, contentId, MAX_TAKES)
    .reverse().map((a) => ({ ...a, meta: parseJson(a.meta_json, {}) }));
}

/** How many takes the video has in all (the app uses the newest MAX_TAKES). */
export const takeCount = (db, contentId) => db.get('SELECT COUNT(*) AS n FROM assets WHERE kind = ? AND content_id = ?', TAKE_KIND, contentId).n;

// What Kaggle runs made and have not been confirmed deleted (kept in the settings table, outside his settings).
const pendingNotes = (db) => parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', ASR_PENDING)?.value_json, []);
const savePending = (db, notes) => db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', ASR_PENDING, JSON.stringify(notes), nowIso());
const trackNote = (db) => (note) => savePending(db, [...pendingNotes(db), note]);
const untrackNote = (db) => (note) => savePending(db, pendingNotes(db).filter((n) => n.dataset !== note.dataset));

/**
 * Kaggle runs cut short (a crash, a restart) leave his takes' sound on Kaggle: their datasets and
 * notebooks are deleted and checked here, once they are older than any run can be. Returns { checked, cleaned, left }.
 */
export async function sweepAsrLeftovers({ db, kaggle, log = () => {}, now = Date.now() }) {
  const due = pendingNotes(db).filter((n) => now - Date.parse(n.at) >= SWEEP_AFTER_MS);
  let cleaned = 0;
  for (const n of due) {
    const receipt = await cleanupKaggle({ kaggle, owner: n.owner, dataset: { slug: n.dataset, created: true }, notebook: { slug: n.notebook, created: true } });
    if (receipt.allVerified) {
      cleaned += 1;
      untrackNote(db)(n);
    } else log(`Kaggle leftovers of a transcription still to delete: ${receipt.pending.join(' | ')}`, null, 'warn');
  }
  return { checked: due.length, cleaned, left: pendingNotes(db).length };
}

const setMeta = (db, take, patch) => db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...take.meta, ...patch }), take.id);

/** A take's words heard on this PC (romanised), or null: Whisper here, never another service. `hearing` is for the tests. */
export async function hearOnPc({ take, pkg, settings, log, hearing = hearRecording }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-take-'));
  try {
    const wav = path.join(work, 'take.wav');
    await ffmpeg(soundArgs(take.path, wav, take.meta.exclude), { timeoutMs: 10 * 60_000 });
    const keyterms = [...new Set(pkg.scenes.flatMap((s) => s.narration.match(/\b[A-Z][\w.-]{2,}\b/g) ?? []))].slice(0, 50);
    // The takes' sound stays on this PC here, whatever the caption timing uses (Setup may name Deepgram).
    const local = { ...settings, production: { ...settings.production, timing: { ...settings.production.timing, method: 'whisper' } } };
    const { heard } = await hearing({ wav, language: pkg.language, settings: local, secrets: null, keyterms, log });
    return heard?.words?.length ? { words: heard.words.map((w) => ({ text: romaniseToken(String(w.text).trim()).replace(/[<>]/g, '').slice(0, 40), start: w.start, end: w.end })).filter((w) => /[\p{L}\p{N}]/u.test(w.text)), engine: heard.engine ?? 'this PC (Whisper)' } : null;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Keep a transcript with a take (checked like any transcript: in order, inside the take — a word
 * heard past the picture's end is cut to it). Returns { kept: words } or { problem } (the other
 * takes go on).
 */
function saveTranscript(db, take, transcript) {
  const duration = take.meta.takeLook?.seconds ?? Infinity;
  const words = transcript.words.filter((w) => w.start < duration).map((w) => ({ ...w, end: Math.min(w.end, duration) }));
  if (!words.length) return { problem: 'no words were heard inside the take' };
  if (words.length > MAX_TRANSCRIPT_WORDS) return { problem: `too long for the app (${words.length} words; at most ${MAX_TRANSCRIPT_WORDS}, about 20 minutes): split it into shorter takes` };
  try {
    const t = parseTranscript({ ...transcript, words }, { duration });
    setMeta(db, take, { transcript: t });
    return { kept: t.words.length };
  } catch (err) {
    return { problem: `the transcript did not pass the checks (${truncate(err.message, 160)})` };
  }
}

/**
 * Job 'takes.transcribe': every take of the video without a transcript gets one, and every take its
 * look and sound. `asr`, `hear`, `kaggleClient` are for the tests. Returns { transcribed, where,
 * cleanup, notKept: ["take: why"] }.
 */
export async function transcribeTakes({ db, secrets, settings, contentId, log = () => {}, heartbeat = () => {}, kaggleClient = null, asr = transcribeOnKaggle, hear = hearOnPc }) {
  const pkg = editablePackage(db, contentId);
  assertDiskSpace(paths.data);
  for (const take of takesOf(db, contentId).filter((t) => !t.meta.takeLook)) {
    setMeta(db, take, { takeLook: await measureTakeLook(take.path) });
    heartbeat();
  }
  const todo = takesOf(db, contentId).filter((t) => !savedTranscript(t));
  if (!todo.length) return { transcribed: 0, where: null, cleanup: null, notKept: [] };
  const notKept = [];
  const keep = (take, transcript) => {
    const r = transcript.words.length ? saveTranscript(db, take, transcript) : { problem: 'no words were heard' };
    if (r.problem) {
      notKept.push(truncate(`${take.original_name}: ${r.problem}`, 240));
      log(`take ${take.original_name}: ${r.problem}`, null, 'warn');
    }
    return r.kept ? 1 : 0;
  };
  // His recordings' sound goes to Kaggle only when he turned the cloud on himself (Setup → Cloud).
  if (kaggleClient || cloudConfigured(settings, secrets)) {
    const kaggle = kaggleClient ?? createKaggleClient({ token: await secrets.get('kaggle_api_token'), timeoutMs: 120_000 });
    await sweepAsrLeftovers({ db, kaggle, log }).catch((err) => log(`old Kaggle leftovers not checked: ${err.message}`, null, 'warn'));
    const prompt = pkg.scenes.map((s) => s.narration).join(' ');
    const { results, cleanup } = await asr({ kaggle, files: todo.map((t) => ({ name: t.id, path: t.path, exclude: t.meta.exclude ?? [] })), prompt, log, heartbeat, track: trackNote(db), untrack: untrackNote(db) });
    let transcribed = 0;
    for (const take of todo) transcribed += keep(take, { source: ASR_SOURCE, method: 'asr', words: romanisedWords(results[take.id]) });
    return { transcribed, where: 'kaggle', cleanup: cleanup ? { allVerified: cleanup.allVerified, pending: cleanup.pending } : null, notKept };
  }
  log('the cloud is off (Setup → Cloud): the takes are transcribed on this PC with Whisper (weaker on Hinglish)', null, 'warn');
  let transcribed = 0;
  for (const take of todo) {
    const heard = await hear({ take, pkg, settings, log });
    heartbeat();
    transcribed += keep(take, { source: truncate(heard?.engine ?? 'this PC (Whisper)', 120), method: 'asr', words: heard?.words ?? [] });
  }
  return { transcribed, where: 'pc', cleanup: null, notKept };
}

// The longest a take's face scan reads, and how long it may run: a take's own length (20 minutes at most).
const SCAN_MAX_SECONDS = 1200;

/** True when this PC can measure his face in the takes (the covers' MediaPipe Python is named). */
export const canScanFaces = () => Boolean(facePython());

/**
 * Job 'takes.face' (after the transcription): his face through each take without a scan yet (eyes on
 * the lens, eyes open, sharp, where it sits), on this PC with the covers' MediaPipe Python; each scan
 * reads at most the take's own length and a failed one is tried again next time. Returns { scanned, failed }.
 */
export async function scanTakeFaces({ db, contentId, log = () => {}, heartbeat = () => {}, scanFace = scanTakeFace }) {
  let scanned = 0;
  let failed = 0;
  for (const take of takesOf(db, contentId).filter((t) => !t.meta.takeFace)) {
    const seconds = Math.min(SCAN_MAX_SECONDS, take.meta.takeLook?.seconds ?? SCAN_MAX_SECONDS);
    const face = await scanFace(take.path, { seconds, maxSeconds: seconds + 1, timeoutMs: Math.round((120 + seconds) * 1000) }).catch((err) => {
      log(`take ${take.original_name}: face not measured (${String(err.message).slice(0, 160)})`, null, 'warn');
      return null;
    });
    if (face) {
      setMeta(db, take, { takeFace: face });
      scanned += 1;
    } else failed += 1;
    heartbeat();
  }
  return { scanned, failed };
}

/** The takes the planner reads: { id, words, look, sound, exclude, face }, only those with a transcript. */
const plannable = (db, contentId) => takesOf(db, contentId).map((t) => ({ t, tr: savedTranscript(t) })).filter((x) => x.tr)
  .map(({ t, tr }) => ({ id: t.id, words: tr.words, look: t.meta.takeLook?.look ?? null, sound: { clipped: Boolean(t.meta.takeLook?.clipped) }, exclude: t.meta.exclude ?? [], face: t.meta.takeFace ?? null }));

/**
 * Job 'takes.plan': plan the joins and save the plan with the script (a new version, no render).
 * Returns { versionNo, by, missing: [point numbers no take has] }.
 */
export async function planJoins({ db, secrets, settings, contentId, jobId = null, log = () => {}, call = structuredCall, listModels }) {
  const pkg = editablePackage(db, contentId);
  const startVersion = currentVersion(db, contentId).id;
  const takes = plannable(db, contentId);
  if (!takes.length) throw invalid('No take has a transcript yet: transcribe the takes first');
  const words = takes.reduce((n, t) => n + t.words.length, 0);
  if (words > MAX_WORDS) throw invalid(`The takes hold ${words} words; the app reads at most ${MAX_WORDS}: leave out takes you will not use`);
  const ai = await editAiSettings({ settings, secrets, ...(listModels ? { listModels } : {}) });
  const exclude = Object.fromEntries(takes.map((t) => [t.id, t.exclude]));
  const plan = await planTakes({ scenes: pkg.scenes, takes, exclude, log, preferences: editPreferences(db, getBrandMemory(db)), call: ai.none ? null : (a) => call({ db, secrets, settings: ai.settings, jobId, contentId, ...a }) });
  // He may have changed the script meanwhile (the AI review takes a while): never save over that.
  assertUnchanged(db, contentId, startVersion, 'The script changed while the takes were being chosen: choose them again');
  const v = addVersion(db, contentId, { ...pkg, takePlan: { madeAt: nowIso(), by: truncate(plan.by, 120), points: plan.points } }, { createdBy: 'takes', note: `Takes planned (${truncate(plan.by, 60)})`, actor: 'system' });
  const missing = plan.points.map((p, i) => (p.takeId ? null : i + 1)).filter(Boolean);
  log(`takes planned v${v.version_no}${missing.length ? `; no take has point(s) ${missing.join(', ')}` : ''}`);
  return { versionNo: v.version_no, by: plan.by, missing };
}

/** The takes the join nudged towards the main one, in words: [{ take, brightness, colour, soundDb, what }]. */
export function matchedTakes(matched = {}, takes = {}) {
  const byPath = Object.fromEntries(Object.values(takes).map((t) => [t.path, t.original_name]));
  return Object.entries(matched)
    .filter(([, m]) => m.gain !== 1 || m.du || m.dv || m.db)
    .map(([file, m]) => {
      const brightness = m.gain !== 1 ? `${m.gain > 1 ? '+' : ''}${Math.round((m.gain - 1) * 100)}%` : null;
      const warmth = m.dv - m.du;
      const colour = m.du || m.dv ? (warmth > 0 ? 'warmer' : warmth < 0 ? 'cooler' : 'tint') : null;
      const take = byPath[file] ?? 'a take';
      const what = [brightness && `brightness ${brightness}`, colour && `colour ${colour}`, m.db && `sound ${m.db > 0 ? '+' : ''}${m.db} dB`].filter(Boolean).join(', ');
      return { take, brightness, colour, soundDb: m.db || null, what: `${take} ${what}` };
    });
}

/**
 * Job 'takes.join': cut the planned parts and join them into one camera clip (with its transcript),
 * then make it the video's camera clip (renders, or waits). Returns { assetId, seconds, segments }.
 */
export async function joinPlannedTakes({ db, settings, contentId, log = () => {} }) {
  const pkg = editablePackage(db, contentId);
  const plan = pkg.takePlan;
  if (!plan) throw invalid('Plan the takes first');
  assertDiskSpace(paths.data);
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
  // Each take's loudness (measured when it was transcribed): the quieter or louder takes are evened out.
  const levels = Object.fromEntries(Object.values(takes).map((t) => [t.path, t.meta.takeLook?.lufs ?? null]));
  const joined = await joinTakes({ segments: segments.map((s) => ({ file: takes[s.takeId].path, in: s.in, out: s.out })), out, preset: settings.hardware.x264Preset, levels });
  const matched = matchedTakes(joined.matched, takes);
  log(`joined ${segments.length} part(s) from ${new Set(segments.map((s) => s.takeId)).size} take(s): ${joined.seconds} s${matched.length ? `; matched to the main take: ${matched.map((m) => m.what).join('; ')}` : ''}`);
  const transcript = parseTranscript({ source: `${ASR_SOURCE}, joined from the takes`, method: 'asr', words: joinedWords(segments) }, { duration: joined.seconds + 0.5 });
  const meta = { transcript, joinedFrom: { madeAt: nowIso(), segments: segments.map((s) => ({ sceneId: s.sceneId, takeId: s.takeId, in: s.in, out: s.out })), matched } };
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'presenter_video', ?, ?, ?, 'user_upload', '', '', 'owned', 'His own takes, joined by the app', '["youtube","instagram","facebook"]', 1, 0, 0, ?, ?, ?)`,
    id, out, `takes joined (${segments.length} parts).mp4`, await sha256File(out), contentId, nowIso(), JSON.stringify(meta),
  );
  const applied = setPresenter(db, settings, contentId, { mode: 'camera', assetId: id });
  return { assetId: id, seconds: joined.seconds, segments: segments.length, matched, ...applied };
}
