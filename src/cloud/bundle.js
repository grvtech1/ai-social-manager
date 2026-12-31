// A cloud render job: the videos to render (their content, script version and every file they
// use), the settings that shape the render, and the app's own code — packed as one tar file.
// The cloud machine renders with exactly this code, so a cloud render matches a laptop render.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { defaultSettings } from '../core/settings.js';
import { conflict, MissingRequirementError, notFound } from '../core/errors.js';
import { nowIso, parseJson } from '../core/util.js';
import { writeTar } from './tar.js';
import { presenterMode } from '../content/presenter.js';
import { voiceFor, STORED_NARRATION_ENGINES } from '../media/voice-engines.js';
import { headIn, scanOwnClip } from '../media/his-place.js';
import { isNetworkPath } from '../core/safe-paths.js';
import { ensureScreenAnalysis, screenSourcePath } from '../media/screen-analyze.js';
import { withMarkedLines } from '../content/caption-words.js';
import { fileInserts } from '../content/edit-inserts.js';
import { editorSource } from '../content/editor-source.js';

export const BUNDLE_FORMAT = 1;
export const BUNDLE_FILE = 'bundle.asmjob'; // not a known archive extension, so Kaggle keeps it as one file
// What the render needs from the app; nothing else (no data folder, tests or dashboard) is sent.
// The page files: the render and the Edit screen both read from them which words of a page an effect marks (src/media/footage-effects.js), how a file over
// his words fills its place (src/media/over-piece.js), where the captions stand and where each one ends (src/media/captions.js), and where he stands (src/media/his-place.js).
const SHARED = ['cap.breaks.js', 'cap.rule.js', 'fx.page.from.js', 'over.shape.js', 'place.rule.js', 'title.rule.js'].map((name) => path.join('public', 'v5', 'features', 'edit', name))
  .concat(path.join('public', 'v5', 'features', 'edit', 'capfx'), // the moving caption looks
    path.join('public', 'js', 'series-promise.js'), // which series promises a length: a new recording and Edit both ask it
    path.join('public', 'v5', 'core', 'recording-origin.js')); // whether a video was started from his recording
const CODE = ['src', 'config', path.join('assets', 'fonts'), ...SHARED, 'package.json', 'package-lock.json'];
// Only code, config and font files are packed; anything else that lands in those folders (a stray
// key file, a .env, a secret) stays on this PC.
const CODE_FILE = /\.(js|mjs|cjs|json|py|ttf|otf|txt)$/i;
const NEVER = /(^|[\\/])(\.env[^\\/]*|.*\.secret\.json|\.keyfile|session\.key|.*\.(pem|key|p12|pfx))$/i;

function walkFiles(root, rel) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return CODE_FILE.test(rel) && !NEVER.test(rel) ? [rel] : [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((e) => (e.isDirectory() || e.isFile() ? walkFiles(root, path.join(rel, e.name)) : []));
}

const PRESENTER_CLIPS = new Set(['presenter_video', 'avatar_video']);
const posix = (p) => p.split(path.sep).join('/');

/** Every code file a cloud job takes along, as names under `root`. */
export const cloudCode = (root = paths.root) => CODE.flatMap((rel) => walkFiles(root, rel)).sort();

/** Every asset id named anywhere in a script package (scene media, stock and screen clips, presenter). */
function packageAssetIds(value, out = new Set()) {
  if (Array.isArray(value)) value.forEach((v) => packageAssetIds(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'assetId' && typeof v === 'string' && v) out.add(v);
      else packageAssetIds(v, out);
    }
  }
  return out;
}

/** The asset rows a render of this version reads: the same lookups render.js makes. */
export function renderAssets(db, settings, contentId, pkg) {
  const ids = packageAssetIds(pkg);
  // The clip Edit joined for the version he has now: its package does not name it, the render reads it all the same (editor-source.js).
  const joined = editorSource(db, contentId, db.get('SELECT current_version_id AS id FROM content_items WHERE id = ?', contentId)?.id ?? '');
  if (joined) ids.add(joined.id);
  // Your default photo is only used by a photo video that names no photo of its own.
  if (settings.presenter.photoAssetId && presenterMode(pkg) === 'photo' && !pkg.presenter?.assetId) ids.add(settings.presenter.photoAssetId);
  if (settings.production.music.enabled && settings.production.music.assetId) ids.add(settings.production.music.assetId);
  const rows = [...ids].map((id) => db.get('SELECT * FROM assets WHERE id = ?', id)).filter(Boolean);
  const narration = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", contentId);
  if (narration && !rows.some((r) => r.id === narration.id)) rows.push(narration);
  // For IndicF5 voice, include the latest voice_narration asset (the cloud render calls
  // synthesiseIndicF5, which slices it into per-scene WAVs via fingerprint lookup).
  if (STORED_NARRATION_ENGINES.has(voiceFor(settings, pkg).provider)) {
    const voiceNarration = db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'voice_narration' ORDER BY created_at DESC LIMIT 1", contentId);
    if (voiceNarration && !rows.some((r) => r.id === voiceNarration.id)) rows.push(voiceNarration);
  }
  return rows;
}

// Settings sections the render never reads: sent as the shipped defaults, not as yours.
const NOT_FOR_RENDER = ['ai', 'budget', 'research', 'publishing', 'community', 'analytics', 'backup', 'notifications', 'onboarding'];

/** Your settings as the render needs them: unrelated sections reset to defaults, local program paths removed. */
export function cloudSettings(settings) {
  const s = structuredClone(settings);
  const defaults = defaultSettings();
  for (const key of NOT_FOR_RENDER) s[key] = defaults[key];
  // Strip local program paths and IndicF5 reference secrets: the transcript goes in run_meta.json
  // inside the Kaggle dataset; the reference clip never leaves his own Kaggle dataset.
  const { indicf5RefText: _refText, indicf5RefAssetId: _refAssetId, ...voiceRest } = s.production.voice ?? {};
  s.production.voice = { ...voiceRest, piperExe: '', piperModel: '' };
  // The always-blur words are private: the cloud gets the already-blurred file, not the phrases.
  if (s.production.screenTutorial) {
    s.production.screenTutorial = { ...s.production.screenTutorial, alwaysBlur: [] };
  }
  return s;
}

/** sha256 over the code files (path and bytes), so a result can be matched to the code that made it. */
function codeHash(root, files) {
  const h = crypto.createHash('sha256');
  for (const rel of files) {
    h.update(posix(rel));
    h.update('\0');
    h.update(fs.readFileSync(path.join(root, rel)));
    h.update('\0');
  }
  return h.digest('hex');
}

/**
 * A version as the cloud render gets it: without the takes plan (it holds how his eyes were in each
 * take, and the render does not use it) or its change note (a chat change keeps his own words there).
 */
export function versionForCloud(version) {
  const { takePlan: _plan, ...pkg } = parseJson(version.package_json, {});
  return { ...version, change_note: null, package_json: JSON.stringify(pkg) };
}

/** A video's row as the cloud render gets it: without the reason for its state (it can repeat a chat change's note). */
export const itemForCloud = (item) => ({ ...item, state_reason: null });

/** Where each line landed; the caption he changed and how far he moved it; with a word he cut in any of them, also each sentence and which of its words are not shown. */
function linesForCloud(lines) {
  const cut = lines.some((l) => l.unsaid?.length > 0);
  return lines.map(({ id, sceneId, start, end, text, unsaid, caption, shift }) => ({ id, sceneId, start, end, ...(cut ? { text, unsaid: unsaid ?? [] } : {}), ...(caption ? { caption } : {}), ...(shift ? { shift } : {}) }));
}

/**
 * An asset's notes as the cloud render gets them: without his face through a take (`takeFace`) or
 * the names of the takes a joined clip was evened out against (`joinedFrom.matched`). The joins
 * themselves stay: the render's punch-in changes on them. A clip joined line by line keeps only what
 * the render reads (where the picture cuts, where each line landed, his pace): never the words the
 * edit cut out of his takes (a slip, an aside), which are not in the video. Where he cut single words, the lines
 * also keep their script sentence and which of its words are not shown (both already in the script he ships). The words he
 * typed for a caption stay too: the package has them as well.
 * `overWords`: his files stand over his words, so the clip also keeps its shifts (a number per take), which place those words.
 */
export function metaForCloud(metaJson, { overWords = false } = {}) {
  if (metaJson == null) return metaJson;
  const { takeFace: _face, ...meta } = parseJson(metaJson, {});
  if (meta.joinedFrom) {
    const { matched: _m, ...joined } = meta.joinedFrom;
    meta.joinedFrom = joined.engine === 'lines'
      ? { madeAt: joined.madeAt, engine: joined.engine, tight: joined.tight, speed: joined.speed, segments: joined.segments, cuts: joined.cuts, lines: linesForCloud(joined.lines ?? []), ...(overWords && joined.shifts ? { shifts: joined.shifts } : {}) }
      : joined;
  }
  // (c) Screen meta: keep only the fields the cloud render needs; strip labels, blurs, keep and paths.
  if (meta.screen) {
    const sc = meta.screen;
    // No `opts`: it hashes his always-blur words (a guess could be checked against it). `packed`: scanned on the laptop
    // just before packing, so the cloud takes it as current.
    const { v, sha, video, activity, camera, cursor } = sc;
    // Privacy: keep items but strip label, keys; drop blurs entirely.
    const privacy = sc.privacy
      ? {
          status: sc.privacy.status,
          frames: sc.privacy.frames,
          items: (sc.privacy.items ?? []).map(({ id, kind, t0, t1, keep }) => ({ id, kind, t0, t1, keep })),
        }
      : sc.privacy;
    // Clean: if a clean file was packed, mark it as shipped and strip the absolute path.
    let clean = null;
    if (sc.clean) {
      const { file: _file, ...cleanRest } = sc.clean;
      clean = { ...cleanRest, shipped: true };
    }
    meta.screen = { v, sha, packed: true, video, activity, camera, cursor, privacy, clean };
    // Drop keep (the "not private" choices stay on this PC).
  }
  return JSON.stringify(meta);
}

/** The notes of his clip with where his head is in it (three numbers, for his place in the frame) and the size of the picture they are of: the scans they are read from stay on this PC. */
export function withHead(db, pkg, row, metaJson) {
  const clip = PRESENTER_CLIPS.has(row.kind) ? db.get('SELECT * FROM assets WHERE id = ?', row.id) : null;
  const head = clip && headIn(db, pkg, clip);
  const { width, height } = parseJson(clip?.meta_json, {}).takeFace ?? {};
  return head ? JSON.stringify({ ...parseJson(metaJson, {}), head, ...(width ? { size: { width, height } } : {}) }) : metaJson;
}

/**
 * A screen recording as the cloud gets it: scanned first (a valid earlier scan is reused), then its clean copy when
 * there is one, else the original (nothing found to hide, or the scan failed: QC then asks for his eyes).
 */
async function screenForCloud(db, settings, row) {
  await ensureScreenAnalysis({ db, asset: row, settings });
  const fresh = db.get('SELECT * FROM assets WHERE id = ?', row.id) ?? row;
  const file = screenSourcePath(fresh, settings);
  return { asset: { ...fresh, path: file }, cleanPacked: file !== fresh.path };
}

/** The cloud copy of a recording's meta when its original was packed: no clean copy is claimed as shipped. */
function withoutCleanCopy(metaJson) {
  const meta = parseJson(metaJson, null);
  if (!meta?.screen?.clean) return metaJson;
  return JSON.stringify({ ...meta, screen: { ...meta.screen, clean: null } });
}

/**
 * Pack the current version of each content item into `dir/bundle.asmjob`.
 * Returns { file, bytes, jobs: [{ contentId, versionId }], codeHash }. `scan`: for the tests.
 */
export async function buildCloudBundle({ db, settings, contentIds, dir, batchId = null, root = paths.root, scan }) {
  if (!contentIds.length) throw conflict('There is nothing to render in the cloud');
  fs.mkdirSync(dir, { recursive: true });
  const entries = [];
  const jobs = [];
  for (const contentId of contentIds) {
    const item = db.get('SELECT * FROM content_items WHERE id = ?', contentId);
    if (!item) throw notFound(`Content ${contentId}`);
    const version = item.current_version_id ? db.get('SELECT * FROM content_versions WHERE id = ?', item.current_version_id) : null;
    if (!version) throw conflict(`"${item.title}" has no script to render yet`);
    const assets = [];
    const pkg = JSON.parse(version.package_json);
    // What he cut is worked out here: the take plan it needs stays on this PC.
    const forCloud = (metaJson) => metaForCloud(withMarkedLines(db, pkg, metaJson), { overWords: fileInserts(pkg).length > 0 });
    for (const row of renderAssets(db, settings, contentId, pkg)) {
      // A screen recording is scanned here, on this PC, before anything is packed: it ships as its clean copy
      // (private details blurred, a filmed screen steadied), so what was hidden never leaves the laptop.
      // A file path from the database (a restored backup can bring any value) that names another computer is refused
      // before anything opens it: Windows would send his login hash to that host (6 Dec security review).
      if (isNetworkPath(row.path)) throw new MissingRequirementError(`The file for "${row.original_name ?? row.id}" points to another computer`, 'Upload it again in Studio, then render.');
      const { asset: a, cleanPacked } = row.kind === 'screen_recording' ? await screenForCloud(db, settings, row) : { asset: row, cleanPacked: false };
      if (!a.path || !fs.existsSync(a.path)) throw new MissingRequirementError(`The file for "${a.original_name ?? a.id}" is missing on this PC`, 'Upload it again in Studio, then render.');
      // Where his head is in a clip of his own is looked up here: the cloud has no Python that finds a face.
      if (a.id === pkg.presenter?.assetId && PRESENTER_CLIPS.has(a.kind)) await scanOwnClip(db, pkg, { scan });
      const ext = path.extname(a.path).toLowerCase();
      // One copy per file, even when several videos of the batch use it.
      const name = `files/${a.id}${ext}`;
      if (!entries.some((e) => e.name === name)) entries.push({ name, file: a.path });
      // Your original file names stay here; the import puts them back into the render's records.
      assets.push({ ...a, path: name, original_name: `${a.id}${ext}`, meta_json: withHead(db, pkg, a, cleanPacked ? forCloud(a.meta_json) : withoutCleanCopy(forCloud(a.meta_json))) });
    }
    jobs.push({ contentId, versionId: version.id, item: itemForCloud(item), version: versionForCloud(version), assets });
  }

  const code = cloudCode(root);
  for (const rel of code) entries.push({ name: `app/${posix(rel)}`, file: path.join(root, rel) });
  const hash = codeHash(root, code);
  const manifest = { format: BUNDLE_FORMAT, batchId, createdAt: nowIso(), codeHash: hash, node: process.version, settings: cloudSettings(settings), jobs };
  const manifestFile = path.join(dir, 'job.json');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  entries.unshift({ name: 'job.json', file: manifestFile });

  const file = path.join(dir, BUNDLE_FILE);
  const bytes = await writeTar(file, entries);
  return { file, bytes, codeHash: hash, jobs: jobs.map(({ contentId, versionId }) => ({ contentId, versionId })) };
}
