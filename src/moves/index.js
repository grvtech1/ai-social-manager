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
import { renderMoveFrames, countMoveFrames, MOVES_FPS } from './engine-svg.js';
import { composeMoveOverlays } from './compose.js';
import { pickZone } from './layout.js';
import { faceExtentForCue } from '../media/silhouette.js';
import { sha256, canonicalJson } from '../core/util.js';
import { normaliseWord } from './normalise.js';
import { styleTokens } from './shared/motion.js';

// ── Startup registration — register all moves so getMove() works at render time.
// These imports are inside src/moves/lib and src/moves/shared only (purity rule satisfied).
// The registration runs once at module load; registry.clear() in tests resets state.
import { move as progressChip } from './lib/progress-chip.js';
import { move as checklist } from './lib/checklist.js';
import { move as stepCard } from './lib/step-card.js';
import { move as countUp } from './lib/count-up.js';
import { move as workflowCard } from './lib/workflow-card.js';
import { move as chapterDots } from './lib/chapter-dots.js';
import { move as commentCta } from './lib/comment-cta.js';
import { move as infoCard } from './lib/info-card.js';
import { move as typeReveal } from './lib/type-reveal.js';
import { move as codeCard } from './lib/code-card.js';
import { move as dotGrid } from './lib/dot-grid.js';
import { move as kineticWord } from './lib/kinetic-word.js';
import { move as countUp3d } from './lib/count-up-3d.js';
import { move as appleToggles } from './lib/apple-toggles.js';
import { move as countdownFlip } from './lib/countdown-flip.js';
import { move as hugeStrike } from './lib/huge-strike.js';

for (const mod of [progressChip, checklist, stepCard, countUp, workflowCard, chapterDots, commentCta, infoCard, typeReveal, codeCard, dotGrid, kineticWord, countUp3d, appleToggles, countdownFlip, hugeStrike]) {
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
      "SELECT moves_json, director FROM move_timelines WHERE version_id = ? AND status = 'approved' ORDER BY created_at DESC LIMIT 1",
      versionId,
    );
  } catch {
    return null; // table not yet created
  }
  if (!row) return null;
  // L5b: content-based fingerprint — only hash the actual moves and director, not id/timestamp.
  // Identical content re-saved at different times produces the same key so renders are not
  // invalidated unnecessarily when only the DB row metadata changes.
  //
  // M-a: also include the RESOLVED module version for every non-dropped move so that a
  // version bump (v1 → v2) changes this fingerprint. reuseRender uses the fingerprint to
  // decide whether to return a cached video; without the module version the old video would
  // be served even though the new module produces different SVG frames.
  let moves = [];
  try { moves = JSON.parse(row.moves_json || '[]'); } catch {}
  const moduleVersions = moves
    .filter((m) => m.status !== 'drop')
    .map((m) => {
      let resolvedVersion;
      // Try the exact saved version first (fastest path).
      if (m.moveVersion != null) {
        try { resolvedVersion = getMove(m.move, m.moveVersion).version; } catch { /* not registered */ }
      }
      // Fall back to the latest registered version (forward-compat after a version bump).
      if (resolvedVersion == null) {
        resolvedVersion = registry.getLatest(m.move)?.version ?? null;
      }
      return `${m.move}@${resolvedVersion ?? 'unknown'}`;
    })
    .sort();
  return sha256(canonicalJson({ moves: row.moves_json, director: row.director, moduleVersions }));
}

/**
 * M6 render-time: returns the approved-timeline fingerprint ONLY when the render layout would
 * actually draw moves (face or mixed).  Returns null for non-face layouts so the render
 * fingerprint changes when the presenter layout is switched after approval, triggering a
 * re-render that shows the correct QC warning instead of silently skipping moves.
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} versionId
 * @param {boolean} isFace — true when chooseLayout === 'face' || 'mixed' for this render
 * @returns {string | null}
 */
export function layoutAwareApprovedKey(db, versionId, isFace) {
  if (!isFace) return null;
  return approvedTimelineKey(db, versionId);
}

/**
 * M6 render-time: when there is an approved move timeline but the current render layout is
 * non-face, returns a Hinglish QC warning string.  Used by render.js to surface the issue in
 * the rendered video's timings_json.moveQcWarning.
 *
 * Returns null when no approved timeline exists (no moves to warn about).
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} versionId
 * @returns {string | null}
 */
export function nonFaceMoveWarning(db, versionId) {
  try {
    const row = db.get(
      "SELECT id FROM move_timelines WHERE version_id = ? AND status = 'approved' LIMIT 1",
      versionId,
    );
    if (row) return 'Effects are only placed for face layout — the layout changed';
  } catch {
    // table not yet created — no warning
  }
  return null;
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
 * Returns { overlays: [], moveQcWarning: null } when there is no approved timeline — render
 * stays byte-identical. Returns { overlays: [], moveQcWarning: <Hinglish string> } when
 * word-anchored moves need spoken timing that is not available — render still finishes.
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} versionId
 * @param {string} dir render directory
 * @param {{ headTop: number, neck: number, samples?: Array } | null} shape presenter silhouette (fraction of 1920)
 * @param {{ words?: Array<{idx,text,start,end}> } | null} spoken resolved transcript
 * @param {object} [style] raw card style object (from styleOfSettings) — converted to tokens internally
 * @returns {Promise<{ overlays: Array, moveQcWarning: string | null }>}
 */
export async function renderMoveOverlays(db, versionId, dir, shape, spoken, style = {}) {
  // H1: convert raw cardStyle → fully-typed token set once; pass tokens everywhere below.
  const tokens = styleTokens(style);
  // Guard: table may not exist in tests that skip migrations — treat as no row.
  let row;
  try {
    row = db.get(
      "SELECT * FROM move_timelines WHERE version_id = ? AND status = 'approved' ORDER BY created_at DESC LIMIT 1",
      versionId,
    );
  } catch {
    return { overlays: [], moveQcWarning: null }; // move_timelines table not yet created
  }
  if (!row) return { overlays: [], moveQcWarning: null }; // no approved timeline → byte-identical render

  let moves;
  try { moves = JSON.parse(row.moves_json || '[]'); } catch { return { overlays: [], moveQcWarning: null }; }
  if (!Array.isArray(moves) || moves.length === 0) return { overlays: [], moveQcWarning: null };

  // H1: filter out explicitly dropped moves before any processing.
  moves = moves.filter((m) => m.status !== 'drop');
  if (moves.length === 0) return { overlays: [], moveQcWarning: null };

  // Soft-fail guard: word-anchored moves (anchor.wordIdx, no top-level start/end) need a spoken
  // word timeline to resolve timing. Without it resolveWordAnchors returns moves unchanged,
  // start/end stay undefined, d=NaN, frameCount=NaN — zero frames drawn, nothing shown.
  // We skip all moves with a Hinglish warning rather than throwing, so the render finishes.
  const needsSpoken = moves.some(
    (m) => typeof m.anchor?.wordIdx === 'number' && !Number.isFinite(m.start),
  );
  if (needsSpoken && !spoken?.words?.length) {
    return {
      overlays: [],
      moveQcWarning: 'Effects not applied — word timeline not found (re-render or fix anchors)',
    };
  }

  // Resolve word-anchor times; collect per-move warnings for skipped moves.
  const reanchorWarnings = [];
  const resolved = resolveWordAnchors(moves, spoken, reanchorWarnings);

  const instances = [];
  const dropped = [];
  for (const item of resolved.slice(0, MAX_OVERLAYS)) {
    // H4: drop and warn on any non-finite start/end before compose.
    if (!Number.isFinite(item.start) || !Number.isFinite(item.end)) {
      dropped.push(`${item.uid ?? '?'}: non-finite start/end — anchor word not found in spoken list`);
      continue;
    }
    try {
      // RC1: resolve the move module with forward-compat fallback.
      // Try the exact saved version first (correct for multi-version registries in the future).
      // Fall back to the latest registered version of that id so timelines saved with moveVersion
      // 1 (or no moveVersion) still render after a version bump, without requiring re-approval.
      let mod;
      const savedVer = item.moveVersion;
      if (savedVer != null) {
        try { mod = getMove(item.move, savedVer); } catch { /* version not registered; use latest */ }
      }
      if (!mod) mod = registry.getLatest(item.move);
      if (!mod) throw new Error(`${item.move} not registered`);
      // 3D (HTML engine) moves are not part of renders yet (phase 2 adds the hook). Never hand one to the SVG
      // engine below: drop it with a warning so the render still finishes.
      if (mod.engine === 'html') { dropped.push(`${item.uid}: 3D effects are not part of video renders yet`); continue; }
      const params = { ...mod.defaults, ...item.params };
      // Fix 5: inject layout so kinetic-word's face guard fires at render time.
      const layout = shape ? 'face' : 'split';
      const paramsWithLayout = { ...params, layout };
      const valid = mod.validate(paramsWithLayout);
      if (!valid.ok) { dropped.push(`${item.uid}: ${valid.reason}`); continue; }
      const size = mod.size(params, tokens);
      // Per-cue face rect: uses silhouette samples for this move's time window when available.
      const itemFaceRect = faceRectForMove(shape, item.start, item.end);
      const box = pickZone({ moveSize: size, faceRect: itemFaceRect, preferredZone: item.place?.zone });
      if (!box) { dropped.push(`${item.uid}: no free zone`); continue; }

      // L4: include clamped duration in the hash — count-up spans vary with overlay length.
      const dur = Math.min(Math.max(item.end - item.start, 1), 10);
      const hash = moveHash(mod.id, mod.version, params, size, MOVES_FPS, tokens, dur);
      const spans = mod.spans(item.end - item.start, params);
      instances.push({ uid: item.uid, move: mod.id, version: mod.version, hash, params, spans, start: item.start, end: item.end, box, layer: item.place?.layer ?? 'above' });
    } catch {
      dropped.push(`${item.uid}: move not registered`);
    }
  }
  // M5: include every dropped reason in moveQcWarning so the QC layer (checks.js) surfaces it.
  const dropWarnings = dropped.map((reason, idx) => {
    const num = idx + 1;
    return `Effect #${num} not placed — ${reason}`;
  });

  // Render frames (or use cache) and build overlay list
  const overlays = [];
  for (const inst of instances) {
    const pattern = `mv_${inst.hash}_%04d.png`;
    // M3: countMoveFrames gives the number of PNGs renderMoveFrames writes
    // (span frames + 1 hold).  composeFace uses this to add tpad so the
    // shorter sequence holds to overlay.end without writing 600 PNG hold frames.
    const frames = countMoveFrames(inst);
    if (!cacheHit(inst.hash)) {
      const { files } = await renderMoveFrames(inst, dir, tokens);
      if (files.length > 0) storeFrames(inst.hash, dir, pattern);
    } else {
      hardLinkFrames(inst.hash, dir, pattern);
    }
    overlays.push({
      sequence: { pattern, frames },
      x: inst.box.x,
      y: inst.box.y,
      covers: { x: inst.box.x, y: inst.box.y, w: inst.box.w, h: inst.box.h },
      start: inst.start,
      end: inst.end,
      layer: inst.layer,
      fadeIn: false,
      moveId: inst.uid,
    });
  }

  // Build a single combined warning: re-anchor warnings (phrase not found) + drop reasons.
  const allWarnings = [...reanchorWarnings, ...dropWarnings];
  const moveQcWarning = allWarnings.length > 0
    ? allWarnings.join('; ')
    : null;

  return { overlays, moveQcWarning };
}

// ── internals ──────────────────────────────────────────────────────────────

// H3: duration bounds for word-anchored moves.
const ANCHOR_MIN_DURATION = 1.0;  // seconds
const ANCHOR_MAX_DURATION = 10.0; // seconds
const ANCHOR_DEFAULT_DURATION = 2.5; // matches director's DEFAULT_DURATION

/**
 * Resolve word-anchor { wordIdx, phrase } to start/end seconds using spoken words.
 * Falls back to the times stored on each move item when no spoken list is available.
 *
 * H4: words are looked up by their idx field (Map), not by array position, so moves
 * remain correct when some scene's words were skipped in the render's word-building loop.
 *
 * H3: end time is start + clamp(item.duration ?? ANCHOR_DEFAULT_DURATION, 1, 10).
 * This prevents the zero-duration glitch where end ≈ start + 0.35 s (single anchor word).
 *
 * Issue 1(c): If the word at anchor.wordIdx no longer matches the phrase's first word
 * (because a word was trimmed between renders), we search within ±REANCHOR_RADIUS words.
 * If the phrase is found nearby, we re-anchor silently. If it cannot be found at all,
 * we skip the move and push a Hinglish warning into `warnings`.
 *
 * @param {Array} moves
 * @param {{ words: Array } | null} spoken
 * @param {string[]} warnings — mutable array; re-anchor failures are pushed here
 */
function resolveWordAnchors(moves, spoken, warnings = []) {
  if (!spoken?.words?.length) return moves;

  // H4: build an idx → word Map so lookups are by idx, not array position.
  const wordMap = new Map(spoken.words.map((w) => [w.idx ?? w, w]));
  // Secondary: sorted idx list for the radius search (REANCHOR).
  const sortedIdxs = [...wordMap.keys()].sort((a, b) => a - b);

  const REANCHOR_RADIUS = 5; // search up to 5 word-idx steps either side of old index

  const resolved = moves.map((item) => {
    const anchor = item.anchor;
    if (!anchor || typeof anchor.wordIdx !== 'number') return item;

    const expectedFirstWord = normaliseWord((anchor.phrase ?? '').split(/\s+/)[0]);

    let wordIdx = anchor.wordIdx;

    // (c) Validate phrase match at the stored index — using Map lookup (H4).
    if (expectedFirstWord) {
      const wordAtIdx = wordMap.get(wordIdx);
      if (wordAtIdx && normaliseWord(wordAtIdx.text) !== expectedFirstWord) {
        // Mismatch — search nearby idx values for the phrase's first word.
        const lo = wordIdx - REANCHOR_RADIUS;
        const hi = wordIdx + REANCHOR_RADIUS;
        let found = -1;
        for (const idx of sortedIdxs) {
          if (idx < lo) continue;
          if (idx > hi) break;
          if (normaliseWord(wordMap.get(idx).text) === expectedFirstWord) {
            found = idx;
            break;
          }
        }
        if (found >= 0) {
          wordIdx = found; // silently re-anchor
        } else {
          // Phrase not found anywhere nearby — skip move with a Hinglish warning
          warnings.push(
            `"${anchor.phrase}" not found — effect skipped (old wordIdx ${anchor.wordIdx}, "${expectedFirstWord}" not in transcript)`,
          );
          return null; // dropped from resolved list
        }
      }
    }

    // H4: look up by idx, not array position.
    const word = wordMap.get(wordIdx);
    if (!word) return item; // wordIdx not in spoken — start/end remain undefined → dropped later by non-finite guard
    // Prefer aligned times (present after Whisper/Deepgram), else ASR times.
    const start = word.alignedStart ?? word.start ?? item.start;
    // H3: use director's duration, not the anchor word's length.
    const dur = Math.min(
      Math.max(item.duration ?? ANCHOR_DEFAULT_DURATION, ANCHOR_MIN_DURATION),
      ANCHOR_MAX_DURATION,
    );
    const end = start + dur;
    return { ...item, start, end };
  });

  return resolved.filter(Boolean); // drop nulls (skipped moves)
}
