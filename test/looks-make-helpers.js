// Shared fixtures of the P1D D2 tests (not a test file): a scripted video, the PC checks, the injected signals, job and asset rows.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { savePreview, previewsRoot } from '../src/looks/preview-files.js';
import { seedItem } from './p1b-fixtures.js';

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
};
const check = (id, level, message, fix = '') => ({ id, ok: level === 'ok', level, message, fix });

/** What GET /api/preflight says on a healthy PC. */
export const OK_CHECKS = deepFreeze([
  check('disk', 'ok', 'Disk: 40.0 GB free (a render needs 3.0 GB)'),
  check('drive-d', 'ok', 'D: is connected'),
  check('kaggle', 'ok', 'Kaggle: no GPU use this week'),
]);
/** The same PC with C: nearly full. */
export const DISK_BLOCKED = deepFreeze([check('disk', 'block', 'Free disk space is below the render floor (0.8 GB free)', 'Free some space. Renders are blocked until then.'), ...OK_CHECKS.slice(1)]);

/** Signals the real gatherers would find on a PC where Chrome is there and 3D is not set up: nothing is read from this PC. */
export const SIGNAL_DEPS = deepFreeze({ engineMissing: async () => [], hasBrowser: () => true, risoPack: () => null, kaggleOver: () => false, signals: { hasSource: true } });

export const FACE = Object.freeze({ mode: 'camera', assetId: 'ast_face1' });

/** A scripted video whose lines are s1, s2, ...: `presenter` null = a full AI video (no face). */
export function setupScript({ presenter = FACE, mutate = (p) => p } = {}) {
  const db = freshDb('looks-make');
  const settings = settingsFor(db);
  const { item } = seedItem(db, settings);
  const base = currentVersion(db, item.id).package;
  const scenes = base.scenes.map((s, i) => ({ ...s, id: `s${i + 1}` }));
  const pkg = mutate({ ...base, scenes, ...(presenter ? { presenter } : {}) });
  const version = addVersion(db, item.id, pkg, { createdBy: 'test', note: 'A script' });
  const ctx = { db, settings, dataDir: paths.data, secrets: { has: () => false } };
  return { db, settings, item, ctx, pkg: version.package, version, lineIds: scenes.map((s) => s.id) };
}

/** An approved video with a scheduled post: what a look change must never touch. */
export function approveAndSchedule(f) {
  const version = currentVersion(f.db, f.item.id);
  const now = nowIso();
  f.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, f.item.id);
  f.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_d2', ?, ?, 'h', 'approved', 'owner', ?)", f.item.id, version.id, now);
  f.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, created_at, updated_at) VALUES ('pst_d2', ?, 'youtube', ?, 'apr_d2', 'scheduled', 'api', ?, ?, ?)", f.item.id, version.id, now, now, now);
  return version;
}

/** What an approval and its post look like in the database (compared before and after). */
export function approvalState(db, contentId) {
  return JSON.stringify({
    item: db.get('SELECT current_version_id, approved_version_id, state FROM content_items WHERE id = ?', contentId),
    approvals: db.all('SELECT id, version_id, revoked_at, revoked_reason FROM approvals WHERE content_id = ? ORDER BY id', contentId),
    posts: db.all('SELECT id, state, version_id, scheduled_at, last_error FROM posts WHERE content_id = ? ORDER BY id', contentId),
    versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId).n,
    jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n,
  });
}

/** A job row of the shot maker: `status`, and for a finished one how long it ran. */
export function shotJob(db, { contentId, lineId, look, textHash, status = 'queued', minutes = 1, seconds = 6, error = null, at = Date.now(), versionId = null }) {
  const id = newId('job');
  // Unless a version is named, the job is for the video's current version of the script (what a remake of now would make).
  const version = versionId ?? db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', contentId)?.v ?? 'ver_x';
  const iso = (ms) => new Date(ms).toISOString();
  const done = status === 'succeeded' || status === 'failed';
  db.run(
    'INSERT INTO jobs (id, type, payload_json, status, run_after, created_at, updated_at, started_at, finished_at, result_json, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, 'shot.render', JSON.stringify({ contentId, versionId: version, lineId, look, textHash }), status, iso(at), iso(at), iso(at),
    status === 'queued' ? null : iso(at), done ? iso(at + minutes * 60_000) : null,
    status === 'succeeded' ? JSON.stringify({ seconds }) : null, error,
  );
  return id;
}

/** A narration of this video whose scene times are measured: every line `perLine` seconds long. */
export function voiceAsset(db, { contentId, ids, fingerprint, perLine = 6, kind = 'voice_narration', name = 'voice.wav' }) {
  const id = newId('ast');
  const scenes = ids.map((sceneId, i) => ({ id: sceneId, start: i * perLine, end: (i + 1) * perLine }));
  db.run(
    "INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, 'x', 'generated', 'owned', 1, '[]', ?, ?, ?)",
    id, kind, path.join(paths.data, 'voices', name), name, contentId, nowIso(), JSON.stringify({ narrationFingerprint: fingerprint, scenes }),
  );
  return id;
}

/** The picture a finished shot job leaves behind (a small jpeg in the preview folder of the test data folder). */
export function keepShotPicture({ contentId, versionId, lineId, look = 'screen' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-pic-'));
  const from = path.join(dir, 'p.bin');
  fs.writeFileSync(from, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 4)]));
  try {
    return savePreview({ root: previewsRoot(), contentId, versionId, lineId, look, from });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
