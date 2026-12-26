// Immutable row store for riso_episodes and riso_steps.
// Every new step is a new row; a "supersede" operation adds a new row and marks old live rows superseded.
// Returns frozen objects; never mutates inputs or existing rows.
import { newId, nowIso } from '../core/util.js';

/** Insert a new episode row. Returns a frozen episode object. */
export function insertEpisode(db, { reelRel, series, number, title, manifestSha }) {
  const id = newId('ep');
  const now = nowIso();
  db.run(
    `INSERT INTO riso_episodes (id, reel_rel, series, number, title, manifest_sha, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id, reelRel, series, number ?? null, title, manifestSha, now, now,
  );
  return Object.freeze({ id, reel_rel: reelRel, series, number: number ?? null, title, manifest_sha: manifestSha, content_id: null, created_at: now, updated_at: now });
}

/** Update the content_id on a filed episode. Returns the updated row. */
export function setEpisodeContentId(db, id, contentId) {
  const now = nowIso();
  db.run('UPDATE riso_episodes SET content_id = ?, updated_at = ? WHERE id = ?', contentId, now, id);
  return getEpisodeById(db, id);
}

/** Fetch one episode by id. Returns null if not found. */
export function getEpisodeById(db, id) {
  const row = db.get('SELECT * FROM riso_episodes WHERE id = ?', id);
  return row ? Object.freeze(row) : null;
}

/** Fetch one episode by reel_rel (folder name). Returns null if not found. */
export function getEpisodeByReelRel(db, reelRel) {
  const row = db.get('SELECT * FROM riso_episodes WHERE reel_rel = ?', reelRel);
  return row ? Object.freeze(row) : null;
}

/** List all registered episodes ordered by series + number. */
export function listEpisodes(db) {
  return db.all('SELECT * FROM riso_episodes ORDER BY series, number, created_at').map(Object.freeze);
}

/** Insert a new step row. Returns a frozen step object. */
export function insertStep(db, { episodeId, kind, status, parentId, inputKey, engineSha, jobId } = {}) {
  const id = newId('rs');
  const now = nowIso();
  db.run(
    `INSERT INTO riso_steps (id, episode_id, kind, status, parent_id, input_key, engine_sha, job_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, episodeId, kind, status ?? 'queued', parentId ?? null, inputKey, engineSha ?? null, jobId ?? null, now, now,
  );
  return Object.freeze({ id, episode_id: episodeId, kind, status: status ?? 'queued', parent_id: parentId ?? null, input_key: inputKey, engine_sha: engineSha ?? null, job_id: jobId ?? null, out_rel: null, result_json: null, error: null, decided_at: null, created_at: now, updated_at: now });
}

/**
 * Insert (or replace) a voice step for an episode, superseding any existing live voice step.
 * Compatible signature with the parallel feat/riso-chain branch so the merge is a trivial conflict.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.episodeId
 * @param {string} opts.inputKey  - e.g. 'voice:<unitsSha>' or 'voice:local:<runDir>'
 * @param {string} [opts.status]  - defaults to 'queued'
 * @param {object} [opts.result]  - result object (serialised to JSON); for 'done' steps
 * @returns {object} frozen step row
 */
export function insertVoiceStep(db, { episodeId, inputKey, status = 'queued', result = null }) {
  const id = newId('rs');
  const now = nowIso();
  const decided = (status === 'done' || status === 'failed') ? now : null;
  // Supersede any existing live voice steps for this episode (not failed/cancelled/superseded).
  db.run(
    `UPDATE riso_steps SET status = 'superseded', updated_at = ?
     WHERE episode_id = ? AND kind = 'voice' AND status NOT IN ('failed','cancelled','superseded')`,
    now, episodeId,
  );
  db.run(
    `INSERT INTO riso_steps (id, episode_id, kind, status, parent_id, input_key, engine_sha, job_id, result_json, decided_at, created_at, updated_at)
     VALUES (?, ?, 'voice', ?, NULL, ?, NULL, NULL, ?, ?, ?, ?)`,
    id, episodeId, status, inputKey,
    result !== null ? JSON.stringify(result) : null,
    decided, now, now,
  );
  return Object.freeze({ id, episode_id: episodeId, kind: 'voice', status, parent_id: null, input_key: inputKey, engine_sha: null, job_id: null, out_rel: null, result_json: result !== null ? JSON.stringify(result) : null, error: null, decided_at: decided, created_at: now, updated_at: now });
}

/**
 * A new voice run that ended without takes must not cost him the earlier ones: with no voice left in use, the newest one it superseded
 * comes back.
 */
export function restoreVoiceStep(db, episodeId) {
  if (getLiveStep(db, episodeId, 'voice')) return;
  const old = db.get(
    `SELECT id FROM riso_steps WHERE episode_id = ? AND kind = 'voice' AND status = 'superseded' AND result_json LIKE '%"runDir"%'
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    episodeId,
  );
  if (old) updateStep(db, old.id, { status: 'done' });
}

/** List all steps for an episode, newest first. */
export function listStepsForEpisode(db, episodeId) {
  return db.all('SELECT * FROM riso_steps WHERE episode_id = ? ORDER BY created_at DESC, id DESC', episodeId).map(Object.freeze);
}

/** Get the latest live (not failed/cancelled/superseded) step of a given kind for an episode. */
export function getLiveStep(db, episodeId, kind) {
  const row = db.get(
    `SELECT * FROM riso_steps WHERE episode_id = ? AND kind = ?
     AND status NOT IN ('failed','cancelled','superseded')
     ORDER BY created_at DESC LIMIT 1`,
    episodeId, kind,
  );
  return row ? Object.freeze(row) : null;
}

/** Fetch one step by id. Returns null if not found. */
export function getStepById(db, id) {
  const row = db.get('SELECT * FROM riso_steps WHERE id = ?', id);
  return row ? Object.freeze(row) : null;
}

/**
 * Compute stale flag for a list of steps: a timeline or stills step is stale when
 * its ancestor pick step is superseded. Returns the same list with `stale` added.
 * Pure function; never mutates input rows.
 */
export function withStaleFlags(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  return steps.map((step) => {
    if (step.kind !== 'timeline' && step.kind !== 'stills') {
      return Object.freeze({ ...step, stale: false });
    }
    let cur = step;
    let stale = false;
    while (cur && cur.parent_id) {
      const parent = byId.get(cur.parent_id);
      if (!parent) break;
      if (parent.kind === 'pick' && parent.status === 'superseded') { stale = true; break; }
      cur = parent;
    }
    return Object.freeze({ ...step, stale });
  });
}

/**
 * Update a step's status, result, and error. Returns the updated frozen row.
 * resultJson is an object (serialised to JSON internally); error is a string.
 */
export function updateStep(db, id, { status, resultJson, error }) {
  // A field that is not given keeps its stored value: accepting or superseding a step changes only its status, and
  // must never wipe the result the next step reads (the accepted pick's voiceDir, the stills' sheet).
  const current = getStepById(db, id);
  if (!current) return null;
  const now = nowIso();
  const decided = (status === 'done' || status === 'failed') ? now : current.decided_at ?? null;
  db.run(
    `UPDATE riso_steps SET status = ?, result_json = ?, error = ?, decided_at = ?, updated_at = ? WHERE id = ?`,
    status,
    resultJson === undefined ? current.result_json ?? null : (resultJson === null ? null : JSON.stringify(resultJson)),
    error === undefined ? current.error ?? null : error,
    decided,
    now,
    id,
  );
  return getStepById(db, id);
}
/** Record the output path of a completed step (relative to the reel folder). */
export function setStepOutRel(db, id, outRel) {
  const now = nowIso();
  db.run('UPDATE riso_steps SET out_rel = ?, updated_at = ? WHERE id = ?', outRel, now, id);
  return getStepById(db, id);
}
