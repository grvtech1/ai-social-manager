// Shared fixtures of the P06 S4a tests (not a test file): a video with 3D lines, a reels folder and an engine scratch folder in a throw-away
// place, the engine.reels job rows a shot leaves behind (made by hand, so a test does not depend on the code it is written for), tiny REAL
// masters (1080x1920, 30 fps, 1 s, no sound: a few KB, made by ffmpeg once per process), and two spies for the promote tests (the database
// transaction, and the file calls made while it is open). No engine runs, no Chrome.
import './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { paths } from '../src/config.js';
import { enqueue } from '../src/jobs/queue.js';
import { stableReelId } from '../src/jobs/engine-reels.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { applyPlan, listRows } from '../src/looks/line-looks.js';
import { opKeyOf, probeFacts } from '../src/looks/shot-manifest.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { specNameOf } from '../src/looks/three-d-jobs.js';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { writeShotSpec } from '../src/reels/write-spec.js';
import { newId, nowIso, sha256, sha256File } from '../src/core/util.js';
import { updateSettings } from '../src/core/settings.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { registerLooksMake } from '../src/web/api-looks-make.js';
import { registerShotsMake } from '../src/web/api-shots-make.js';
import { DISCLOSURE } from '../src/web/engine-reels-support.js';
import { quiet } from './p1b-fixtures.js';
import { OK_CHECKS, SIGNAL_DEPS, setupScript } from './looks-make-helpers.js';
import { pair } from './shot-sound-helpers.js';

export const real = { skip: !ffmpegVersion() && 'FFmpeg not installed' };
export const MASTER_FILE = 'make/master.mp4';

// ---- real tiny files ----

const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32', '-pix_fmt', 'yuv420p'];
const made = new Map();
let dir = null;

/** One small real file per kind, made once per process: 'master' 1080x1920 silent, 'proxy' 540x960 silent, 'aac' 1080x1920 with an AAC track. 30 frames each; 'frames-<n>' is 'master' with n frames (the length of a gauge or comparison shot follows its line). */
export function tinyFile(kind = 'master') {
  if (!made.has(kind)) {
    made.set(kind, (async () => {
      dir ??= fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'asm-master-fx-'));
      const file = path.join(dir, `${kind}.mp4`);
      const colour = `color=c=0x2255aa:s=${kind === 'proxy' ? '540x960' : '1080x1920'}:r=30:d=${/^frames-\d+$/.test(kind) ? Number(kind.slice(7)) / 30 : 1}`;
      if (kind === 'aac') await ffmpeg(['-f', 'lavfi', '-i', colour, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1', ...H264, '-c:a', 'aac', file]);
      else await ffmpeg(['-f', 'lavfi', '-i', colour, '-an', ...H264, file]);
      return file;
    })());
  }
  return made.get(kind);
}

// ---- a video with 3D lines ----

const ENV_BEFORE = Object.freeze({ ASM_REELS_PROJECTS_ROOT: process.env.ASM_REELS_PROJECTS_ROOT, REEL_SCRATCH: process.env.REEL_SCRATCH }); // what a test ends with, whatever its worlds did

/**
 * The scripted video of looks-make-helpers (lines s1, s2, ...) with the reels folder (ASM_REELS_PROJECTS_ROOT) and the engine scratch
 * folder (REEL_SCRATCH) in one throw-away folder, both put back when the test ends. `ctx` is what the routes build: settings with 3D on and
 * the promotion switch as asked, plus `reelsRoot`.
 */
export function world3d(t, { promotion = true, mutate, presenter } = {}) {
  const f = setupScript({ ...(mutate ? { mutate } : {}), ...(presenter ? { presenter } : {}) });
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'master-'));
  const root = path.join(base, 'reels');
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(root);
  fs.mkdirSync(scratch);
  process.env.ASM_REELS_PROJECTS_ROOT = root;
  process.env.REEL_SCRATCH = scratch;
  t.after(() => {
    for (const [name, value] of Object.entries(ENV_BEFORE)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const settings = { ...f.settings, engineReels: { ...f.settings.engineReels, enabled: true, shotPromotion: promotion } };
  // The switch lives in the database too: the write reads it again from there (a request's `settings` is only a snapshot of it).
  updateSettings(f.db, { engineReels: { enabled: true, shotPromotion: promotion } }, 'test');
  const ctx = { ...f.ctx, settings, reelsRoot: root };
  const narration = (lineId) => f.pkg.scenes.find((s) => s.id === lineId).narration;
  const shot = (lineId = 's1') => ({ contentId: f.item.id, versionId: f.version.id, lineId, look: '3d', textHash: lineHash(narration(lineId)) });
  return { ...f, base, root, scratch, settings, ctx, narration, shot };
}

/** The owner's pick of a look for a line (the Make screen's One look), as api-shots-remake.test.js does it. */
export function setLook(w, lineId, look) {
  const scene = w.pkg.scenes.find((s) => s.id === lineId);
  const rev = listRows(w.db, w.item.id).find((r) => r.line_id === lineId || r.lineId === lineId)?.rev ?? 0;
  return applyPlan(w.db, { contentId: w.item.id, versionId: w.version.id, entries: [{ lineId, look, reason: '', textHash: lineHash(scene.narration), words: wordsOf(scene.narration), rev }], source: 'owner', actor: 'owner', replaceOwner: true });
}

// ---- the routes, called the way the server does ----

/** The looks, Make and shot routes of this world on one router (the settings are read at each call, so a test may change `w.settings`). */
export function routesOf(w) {
  const router = createRouter();
  const ctx = { db: w.db, getSettings: () => w.settings, secrets: { has: () => false }, log: quiet };
  registerLooks(router, ctx);
  const shared = registerLooksMake(router, ctx, { checks: () => OK_CHECKS, deps: SIGNAL_DEPS });
  registerShotsMake(router, ctx, shared);
  return router;
}

/** One route call: { status, body } (the reply, or the error envelope the server sends for a refusal). `phone` = the request came through the phone name. */
export async function callRoute(router, method, url, body, { phone = false } = {}) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.viaPhone = phone;
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

// ---- engine.reels job rows, as the 3D adapter leaves them ----

/**
 * One engine.reels job of a shot: its one-line spec written where the adapter writes it (<reels folder>/_shots/<video>/<line>/<words hash>.spec.json),
 * and the row queued by hand (a master has no range, one attempt, and the sha256 and the length of its spec as they were when it was queued
 * (`record: false` = a master queued by an older build, with neither); a preview has the range of the whole shot and six attempts).
 * Returns { job, payload, projectDir, specFile, reelId, specName }.
 */
export function queueShotJob(w, { lineId = 's1', mode = 'master', seconds = 1, contentId = w.item.id, status = 'queued', textHash = lineHash(w.narration(lineId)), record = true, action } = {}) {
  const { spec, files } = specFromLine({ line: { lineId, narration: w.narration(lineId) }, timing: { seconds }, ...(action ? { action } : {}) });
  const specName = specNameOf(textHash, action);
  const { projectDir, specFile } = writeShotSpec({ root: w.root, contentId, lineId, specName, spec, files });
  const recorded = mode === 'master' && record ? { specSha256: sha256(fs.readFileSync(specFile)), specSeconds: spec.duration } : {};
  const payload = { projectDir, specFile, mode, contentId, disclosureProfile: DISCLOSURE, ...(mode === 'preview' ? { range: { start: 0, end: spec.duration } } : {}), ...recorded };
  const job = enqueue(w.db, { type: 'engine.reels', payload, maxAttempts: mode === 'master' ? 1 : 6, priority: 1 });
  const reelId = stableReelId(projectDir, specName);
  const found = { job, payload, projectDir, specFile, reelId, specName };
  if (status !== 'queued') setStatus(w, job.id, status);
  return found;
}

export function setStatus(w, jobId, status) {
  const now = new Date().toISOString();
  w.db.run('UPDATE jobs SET status = ?, started_at = ?, finished_at = ? WHERE id = ?', status, status === 'queued' ? null : now, ['succeeded', 'failed', 'cancelled'].includes(status) ? now : null, jobId);
}

/**
 * The job ends well the way the engine job writes it: the master file in <scratch>/<reel id>/make/ (`file`: 'good' = the tiny real master, 'part' =
 * only a half-written master.part.mp4, 'none' = nothing) and the result in the row.
 */
export async function finishMaster(w, entry, { file = 'good', kind = 'master', sound = null } = {}) {
  const folder = path.join(w.scratch, entry.reelId, 'make');
  let bytes = 0;
  let sha = null;
  if (file === 'good') {
    fs.mkdirSync(folder, { recursive: true });
    const target = path.join(folder, 'master.mp4');
    fs.copyFileSync(await tinyFile(kind), target);
    bytes = fs.statSync(target).size;
    sha = await sha256File(target);
  } else if (file === 'part') {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'master.part.mp4'), Buffer.alloc(100, 3));
  }
  const result = { mode: 'master', reelId: entry.reelId, masterFile: MASTER_FILE, bytes, sha256: sha, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null, ...soundResult(folder, entry, sound) };
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ?, finished_at = ? WHERE id = ?", JSON.stringify(result), new Date().toISOString(), entry.job.id);
  return { ...result, file: path.join(folder, 'master.mp4') };
}

/**
 * The sound part of a repair master's result, as the worker writes it (src/jobs/shot-sound-step.js), and the pair of a 1 s repair shot in <make>/sound/<job id>/:
 * `sound` = 'ready' | 'fallback' (a good pair) | 'silent' (the sound failed: both hashes null) | null (a title master: no sound field at all).
 */
function soundResult(folder, entry, sound) {
  if (!sound) return {};
  const seatFrame = 18;
  if (sound === 'silent') return { template: 'repair3d', seatFrame, soundState: 'silent', sound: { stemSha256: null, receiptSha256: null } };
  const made = pair({ seconds: 1, fallback: sound === 'fallback' });
  const dir = path.join(folder, 'sound', entry.job.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sfx_dry.wav'), made.wav);
  fs.writeFileSync(path.join(dir, 'sfx-receipt.json'), made.bytes);
  return { template: 'repair3d', seatFrame, soundState: sound, sound: { stemSha256: sha256(made.wav), receiptSha256: sha256(made.bytes) } };
}

/** A succeeded preview, as the engine job writes it (the file is not made: a test that needs it makes it). */
export function finishPreview(w, entry, { seconds = 1 } = {}) {
  const frames = Math.round(seconds * 30);
  const result = {
    mode: 'preview', reelId: entry.reelId, previewFile: `runs/range-0-${frames}/preview.mp4`, bytes: 1234, sha256: null, previewAudio: 'none',
    range: { f0: 0, f1: frames, frames, start: 0, end: seconds, fps: 30 }, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null,
  };
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ?, finished_at = ? WHERE id = ?", JSON.stringify(result), new Date().toISOString(), entry.job.id);
  return result;
}

/**
 * A master already saved to a line, as a promote would leave it (made by hand, so a test of the Make screen's read does not depend on the writer): the tiny
 * real master in the uploads folder as <id>.mp4 and one ai_video row of the video whose meta_json.shot is the manifest of that file. `textHash` = the words
 * the manifest names (default: the line's words now). The file goes when the test ends.
 */
export async function plantSaved(t, w, { lineId = 's1', textHash = lineHash((w.narration ?? w.text)(lineId)), seconds = 1 } = {}) {
  const id = newId('ast');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const dest = path.join(paths.uploads, `${id}.mp4`);
  t.after(() => fs.rmSync(dest, { force: true }));
  fs.copyFileSync(await tinyFile('master'), dest);
  const sha = await sha256File(dest);
  const facts = probeFacts(await probe(dest));
  const line = { contentId: w.item.id, versionId: w.version.id, lineId, textHash };
  const shot = {
    schema: 'aipop.shot/1', opKey: opKeyOf({ ...line, masterSha256: sha }), payloadDigest: sha, // the digest is opaque to the reader
    line: { ...line, occurrence: 1, secondsWanted: seconds },
    master: { sha256: sha, bytes: fs.statSync(dest).size, frames: 30, fps: 30, durationS: facts.durationS, width: 1080, height: 1920, vcodec: 'h264', firstPts: 0, hasAudio: false },
    origin: { route: '3d-kit', mode: 'master', specSha256: sha, kitCommit: 'unknown', template: 'hero3d', reelId: 'reel_planted', sourceJobId: 'job_planted' },
    events: [], sound: { stemSha256: null, receiptSha256: null },
    rights: { origin: 'generated', license: 'CC0-1.0', usageRights: 'owned', illustrative: true },
  };
  w.db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'ai_video', ?, ?, ?, 'generated', 'CC0-1.0', ?, 'owned', ?, ?, 0, 1, 0, ?, ?, ?)`,
    id, dest, `shot-${lineId}.mp4`, sha, 'Made by this app', 'A planted full-size shot of a test', JSON.stringify(['youtube', 'instagram']), w.item.id, nowIso(), JSON.stringify({ shot }),
  );
  return { id, file: dest, shot, sha256: sha };
}

// ---- the uploads folder, as a set of names ----

export const uploadNames = () => (fs.existsSync(paths.uploads) ? fs.readdirSync(paths.uploads).sort() : []);
export const addedUploads = (before) => uploadNames().filter((n) => !before.includes(n));

// ---- spies for the promote tests ----

/**
 * Wraps `db.tx` of the database given: `before()` runs just before the transaction begins (a test changes the world "between hashing and the
 * transaction" there), `after()` just after it committed (a crash "after the commit"), and `open()` is true while the transaction body runs.
 * Returns { open, restore }. A call made from inside `before`/`after` passes straight through.
 */
export function spyTx(db, { before, after } = {}) {
  const original = db.tx;
  let busy = false;
  let inside = false;
  db.tx = (fn) => {
    if (busy) return original(fn);
    busy = true;
    try {
      before?.();
      const out = original((api) => {
        inside = true;
        try {
          return fn(api);
        } finally {
          inside = false;
        }
      });
      after?.();
      return out;
    } finally {
      busy = false;
    }
  };
  return { open: () => inside, restore: () => { db.tx = original; } };
}

const FS_CALLS = ['readFileSync', 'readSync', 'openSync', 'createReadStream', 'copyFileSync', 'renameSync', 'writeFileSync', 'appendFileSync', 'rmSync', 'unlinkSync', 'readdirSync', 'existsSync', 'lstatSync', 'statSync'];

/**
 * Records every call to these `fs` functions made while `isOpen()` is true: [{ name, file }]. `onStat(file)` may throw to make `statSync` fail (a drive
 * that dropped). ES-module imports of `fs` names are kept in step (syncBuiltinESMExports), so a named import is seen too. Returns { calls, restore }.
 */
export function watchFs(isOpen, { onStat } = {}) {
  const calls = [];
  const originals = {};
  for (const name of FS_CALLS) {
    originals[name] = fs[name];
    fs[name] = (...args) => {
      if (isOpen()) {
        const file = typeof args[0] === 'string' || Buffer.isBuffer(args[0]) ? String(args[0]) : '';
        calls.push({ name, file });
        if (name === 'statSync') onStat?.(file);
      }
      return originals[name](...args);
    };
  }
  syncBuiltinESMExports();
  return {
    calls,
    restore() {
      for (const name of FS_CALLS) fs[name] = originals[name];
      syncBuiltinESMExports();
    },
  };
}
