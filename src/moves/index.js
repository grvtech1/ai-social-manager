// src/moves/index.js — entry point called by the render.js hooks.
//
// renderMoveOverlays(db, versionId, dir, shape, spoken):
//   - Loads the approved move_timeline for this version (if any).
//   - With no row, or a non-approved row, returns [] immediately → render is byte-identical.
//   - Resolves word-anchor times from spoken words when present.
//   - For each instance: checks the cache, renders if needed, hard-links into dir.
//   - Returns the composeFace overlay array (same shape as faceOverlays entries in render.js).
//
// approvedTimelineKey(db, versionId):
//   - Returns a stable hash string for the approved timeline (null when none/draft).
//   - Passed into renderSettings so the render fingerprint changes when a timeline is added.
//
// faceRectForMove(shape, start, end):
//   - Returns the face rect for a move window using per-cue silhouette samples when available.
//   - Falls back to static headTop/neck. Returns null for faceless video.
//
// Cap: 30 overlays max (ffmpeg input limit; see compose.js).
import { getMove, registry } from './registry.js';
import { moveHash, cacheHit, storeFrames, hardLinkFrames } from './cache.js';
import { renderMoveFrames, MOVES_FPS } from './engine-svg.js';
import { composeMoveOverlays } from './compose.js';
import { pickZone } from './layout.js';
import { faceExtentForCue } from '../media/silhouette.js';
import { sha256, canonicalJson } from '../core/util.js';

// ── Startup registration — register all 5 moves so getMove() works at render time.
// These imports are inside src/moves/lib and src/moves/shared only (purity rule satisfied).
// The registration runs once at module load; registry.clear() in tests resets state.
import { move as progressChip } from './lib/progress-chip.js';
import { move as checklist } from './lib/checklist.js';
import { move as stepCard } from './lib/step-card.js';
import { move as countUp } from './lib/count-up.js';
import { move as workflowCard } from './lib/workflow-card.js';

for (const mod of [progressChip, checklist, stepCard, countUp, workflowCard]) {
  if (!registry.list().some((m) => m.id === mod.id && m.version === mod.version)) {
    registry.register(mod);
  }
}

const MAX_OVERLAYS = 30;

/**
 * Returns a stable hash for the latest approved move_timeline for this version.
 * Returns null when no approved timeline exists — the render fingerprint stays unchanged.
 * Pass the result to renderSettings() so new timelines invalidate cached renders.
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} versionId
 * @returns {string | null}
 */
export function approvedTimelineKey(db, versionId) {
  let row;
  try {
    row = db.get(
      "SELECT id, moves_json, director, updated_at FROM move_timelines WHERE version_id = ? AND status = 'approved' ORDER BY created_at DESC LIMIT 1",
      versionId,
    );
  } catch {
    return null; // table not yet created
  }
  if (!row) return null;
  return sha256(canonicalJson({ id: row.id, moves: row.moves_json, director: row.director, updatedAt: row.updated_at }));
}

/**
 * Returns the face rectangle for a move window.
 * Uses per-cue silhouette samples (faceExtentForCue) when available;
 * falls back to static headTop/neck fractions; returns null for faceless video.
 *
 * @param {{ headTop: number, neck: number, samples?: Array } | null} shape
 * @param {number} start seconds
 * @param {number} end seconds
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function faceRectForMove(shape, start, end) {
  if (!shape) return null;
  if (Array.isArray(shape.samples) && shape.samples.length > 0) {
    const ext = faceExtentForCue(shape.samples, start, end, 1920);
    return { x: 0, y: ext.faceTop, w: 1080, h: ext.faceBottom - ext.faceTop };
  }
  // Static fallback
  return {
    x: 0,
    y: Math.round(shape.headTop * 1920),
    w: 1080,
    h: Math.round((shape.neck - shape.headTop) * 1920),
  };
}

/**
 * Load the approved move_timeline for this version and return composeFace overlays.
 * Returns [] (no overlays) when there is no approved timeline — render stays byte-identical.
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} versionId
 * @param {string} dir render directory
 * @param {{ headTop: number, neck: number, samples?: Array } | null} shape presenter silhouette (fraction of 1920)
 * @param {{ words?: Array<{idx,text,start,end}> } | null} spoken resolved transcript
 * @param {object} [style] card style tokens (from styleOfSettings)
 * @returns {Promise<Array>} overlays for faceOverlays in render.js
 */
export async function renderMoveOverlays(db, versionId, dir, shape, spoken, style = {}) {
  // Guard: table may not exist in tests that skip migrations — treat as no row.
  let row;
  try {
    row = db.get(
      "SELECT * FROM move_timelines WHERE version_id = ? AND status = 'approved' ORDER BY created_at DESC LIMIT 1",
      versionId,
    );
  } catch {
    return []; // move_timelines table not yet created
  }
  if (!row) return []; // no approved timeline → byte-identical render

  let moves;
  try { moves = JSON.parse(row.moves_json || '[]'); } catch { return []; }
  if (!Array.isArray(moves) || moves.length === 0) return [];

  // QC guard: word-anchored moves (anchor.wordIdx, no top-level start/end) need a spoken
  // word timeline to resolve timing. Without it resolveWordAnchors returns moves unchanged,
  // start/end stay undefined, d=NaN, frameCount=NaN, and the for-loop never runs → zero
  // frames drawn, nothing shown. Throw early so the caller passes the caption word timeline.
  const needsSpoken = moves.some(
    (m) => typeof m.anchor?.wordIdx === 'number' && !Number.isFinite(m.start),
  );
  if (needsSpoken && !spoken?.words?.length) {
    throw new Error(
      'moves:no_spoken_words — word-anchored moves need a transcript; ' +
      'pass the caption word timeline as the spoken argument to renderMoveOverlays',
    );
  }

  // Resolve word-anchor times
  const resolved = resolveWordAnchors(moves, spoken);

  const instances = [];
  const dropped = [];
  for (const item of resolved.slice(0, MAX_OVERLAYS)) {
    try {
      const mod = getMove(item.move, item.moveVersion ?? 1);
      const params = { ...mod.defaults, ...item.params };
      const valid = mod.validate(params);
      if (!valid.ok) { dropped.push(`${item.uid}: ${valid.reason}`); continue; }
      const size = mod.size(params);
      // Per-cue face rect: uses silhouette samples for this move's time window when available.
      const itemFaceRect = faceRectForMove(shape, item.start, item.end);
      const box = pickZone({ moveSize: size, faceRect: itemFaceRect, preferredZone: item.place?.zone });
      if (!box) { dropped.push(`${item.uid}: no free zone`); continue; }

      const hash = moveHash(mod.id, mod.version, params, size, MOVES_FPS, style);
      const spans = mod.spans(item.end - item.start, params);
      instances.push({ uid: item.uid, move: mod.id, version: mod.version, hash, params, spans, start: item.start, end: item.end, box, layer: item.place?.layer ?? 'above' });
    } catch {
      dropped.push(`${item.uid}: move not registered`);
    }
  }
  if (dropped.length) {
    // Non-fatal: caller (render.js log) can note these
  }

  // Render frames (or use cache) and build overlay list
  const overlays = [];
  for (const inst of instances) {
    const pattern = `mv_${inst.hash}_%04d.png`;
    if (!cacheHit(inst.hash)) {
      const { files } = await renderMoveFrames(inst, dir, style);
      if (files.length > 0) storeFrames(inst.hash, dir, pattern);
    } else {
      hardLinkFrames(inst.hash, dir, pattern);
    }
    overlays.push({
      sequence: { pattern },
      x: inst.box.x,
      y: inst.box.y,
      start: inst.start,
      end: inst.end,
      layer: inst.layer,
      fadeIn: false,
      moveId: inst.uid,
    });
  }
  return overlays;
}

// ── internals ──────────────────────────────────────────────────────────────

/**
 * Resolve word-anchor { wordIdx, phrase } to start/end seconds using spoken words when available,
 * falling back to the times stored on each move item.
 */
function resolveWordAnchors(moves, spoken) {
  if (!spoken?.words?.length) return moves;
  return moves.map((item) => {
    const anchor = item.anchor;
    if (!anchor || typeof anchor.wordIdx !== 'number') return item;
    const word = spoken.words[anchor.wordIdx];
    if (!word) return item;
    // Prefer aligned times (present after Whisper/Deepgram), else Whisper times
    const start = word.alignedStart ?? word.start ?? item.start;
    const endIdx = anchor.endWordIdx ?? anchor.wordIdx;
    const endWord = spoken.words[endIdx];
    const end = endWord ? (endWord.alignedEnd ?? endWord.end ?? item.end) : item.end;
    return { ...item, start, end };
  });
}
