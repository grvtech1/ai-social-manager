// Slice 8 (M2): moves editor API — timeline CRUD + /moves/* static route.
//
// Route registration: registerMoves(router, ctx)
//   ctx.db               — database connection
//   ctx.getSettings      — () => settings
//   ctx.libDir           — absolute path to src/moves/lib  (defaults to ROOT/src/moves/lib)
//   ctx.sharedDir        — absolute path to src/moves/shared
//   ctx.resolveMove      — async (id) => move | null  (injected in tests; production uses dynamic import)
//
// Design choice — why api-moves.js uses direct DB writes instead of a moves.set editor command:
//   The edit-project.js command layer is a pure function that operates only on the in-memory
//   package JSON.  move_timelines is a separate table; writing to it from inside a command
//   handler would introduce a side effect (a DB write) into a function that is supposed to be
//   referentially transparent.  It would also break the snapshot/replay of commands_json that
//   undo/redo relies on.  Therefore, saves go directly to move_timelines.  The draft's "dirty"
//   signal (`!sameProject(project, base)`) is unchanged; the Effects step shows its own
//   unsaved indicator when the local move list differs from the persisted one.
//   After the engine merges, moves can be included in the render fingerprint so Apply → render
//   picks up approved moves automatically.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ok, fail, send, readJson, serveFile } from './http.js';
import { notFound, invalid } from '../core/errors.js';
import { AppError } from '../core/errors.js';
import { newId, nowIso } from '../core/util.js';
import { currentVersion } from '../content/store.js';
import { buildMovesWordList } from '../moves/word-list.js';
import { chooseLayout } from '../media/render.js';
import { editorSourcePackage } from '../content/editor-source.js';
import { cardStyleId, cardStyle } from '../media/card-style.js';
import { styleTokens } from '../moves/shared/motion.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const DEFAULT_LIB = path.join(ROOT, 'src', 'moves', 'lib');
const DEFAULT_SHARED = path.join(ROOT, 'src', 'moves', 'shared');

// Only these two segments may follow /moves/.
const ALLOWED_DIRS = new Set(['lib', 'shared']);
// A safe filename: one or more word chars / hyphens, ending in .js, no path separators.
const SAFE_FILENAME = /^[\w][\w-]*\.js$/;

/** Serve a single .js from src/moves/lib or src/moves/shared. */
function handleMoveStatic(req, res, { dir, file }, { libDir, sharedDir }) {
  if (!ALLOWED_DIRS.has(dir)) {
    send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
    return;
  }
  if (!SAFE_FILENAME.test(file)) {
    send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
    return;
  }
  const base = dir === 'lib' ? libDir : sharedDir;
  const resolved = path.resolve(base, file);
  // realpath-style containment: resolved must be directly inside base, not a parent or sibling.
  if (!resolved.startsWith(base + path.sep) && resolved !== base) {
    send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
    return;
  }
  // Reject '..' anywhere in the resolved path relative to base.
  const rel = path.relative(base, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
    return;
  }
  // The serveFile helper handles 404 if the file does not exist.
  serveFile(req, res, resolved, base);
}

/** Load a move module by id.  First tries the injected resolver (for tests), then dynamic import. */
async function loadMove(id, resolveMove) {
  if (resolveMove) {
    const m = await resolveMove(id);
    if (m) return m;
  }
  const libFile = path.join(DEFAULT_LIB, `${id}.js`);
  try {
    // On Windows, ESM dynamic imports require file:// URLs for absolute paths.
    const mod = await import(pathToFileURL(libFile).href);
    return mod.move ?? null;
  } catch {
    return null;
  }
}

/**
 * Build scenes-with-words for the director.
 * Delegates to buildMovesWordList so both the director and the render hook use the
 * same word list with consistent idx values.
 * Priority: render's timings_json.moveWords (post-edit) → audio_narration transcript →
 * presenter_video transcript → synthetic (with warning "Pehle ek render banao").
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} contentId
 * @param {Array} pkgScenes
 * @param {string} [versionId]
 * @returns {{ scenes: Array, transcript: Array, synthetic: boolean }}
 */
function buildDirectorInput(db, contentId, pkgScenes, versionId) {
  return buildMovesWordList(db, contentId, pkgScenes, { versionId });
}

// M1: move id format — only lowercase letters, digits, hyphens; must start with a letter.
const MOVE_ID_RE = /^[a-z][a-z0-9-]*$/;

/**
 * M2: coerce params based on the module's paramsSchema so the editor can send
 * - list fields as a newline-separated string  → split to trimmed, non-empty array
 *   (ONE ITEM PER LINE; commas are never treated as separators so Indian numbers
 *   like "Rs 40,000" stay intact)
 * - blank number fields as 0 (Number('') = 0) → replace with the schema default
 *   (handles both min > 0 and default: null cases, e.g. step-card.total)
 *
 * Returns a new params object (immutable: never mutates the input).
 */
function coerceParams(params, schema) {
  if (!schema || !params) return params ?? {};
  const result = { ...params };
  for (const [key, desc] of Object.entries(schema)) {
    if (desc.type === 'list' && typeof result[key] === 'string') {
      // Newlines only: a string with no newline becomes a single-item array.
      result[key] = result[key].split('\n').map((s) => s.trim()).filter(Boolean);
    } else if (desc.type === 'text' && desc.optional === true && typeof result[key] === 'string' && result[key].trim() === '') {
      // optional text left blank in the editor: same as not set (huge-strike replacement / strikeColor)
      delete result[key];
    } else if (desc.type === 'number' && result[key] === 0) {
      // blank number field: 0 means the user cleared the input.
      // Replace with schema default when: (a) 0 is below min, or (b) default is not 0/undefined.
      const belowMin = desc.min != null && 0 < desc.min;
      const defaultIsNotZero = desc.default !== undefined && desc.default !== 0;
      if (belowMin || defaultIsNotZero) {
        result[key] = desc.default !== undefined ? desc.default : null;
      }
    }
  }
  return result;
}

/**
 * Coerce all move params via their module's paramsSchema before validation.
 * Returns a new array of move objects with coerced params (immutable).
 */
async function coerceMoves(moves, resolveMove) {
  const result = [];
  for (const m of moves) {
    let coerced = m;
    if (m.move && MOVE_ID_RE.test(m.move)) {
      try {
        const mod = await loadMove(m.move, resolveMove);
        if (mod?.paramsSchema) {
          coerced = { ...m, params: coerceParams(m.params ?? {}, mod.paramsSchema) };
        }
      } catch {
        // unknown move: leave as-is; validateMoves will reject it properly
      }
    }
    result.push(coerced);
  }
  return result;
}

/** Validate all moves: load each module, call validate(params), check anchor in range. */
async function validateMoves(moves, version, resolveMove, db, contentId, versionId) {
  // H4: validate wordIdx against the real word list (post-edit render or transcript).
  // Falls back to narration-word count when no word list is available.
  let wordCount = 0;
  if (db && contentId && versionId) {
    try {
      const { transcript } = buildMovesWordList(db, contentId, moves.length > 0 ? (version?.package?.scenes ?? []) : [], { versionId });
      wordCount = transcript.length;
    } catch {
      // narration fallback
    }
  }
  if (wordCount === 0 && version?.package?.scenes) {
    wordCount = version.package.scenes.reduce((sum, s) => {
      if (!s.narration) return sum;
      return sum + s.narration.trim().split(/\s+/).filter(Boolean).length;
    }, 0);
  }

  for (const m of moves) {
    if (typeof m.uid !== 'string' || !m.uid) throw invalid('Each move must have a uid');
    if (typeof m.move !== 'string' || !m.move) throw invalid('Each move must have a move id');
    // M1: validate move id format before any path construction or dynamic import.
    if (!MOVE_ID_RE.test(m.move)) {
      throw invalid(`Move id "${m.move}" is invalid — use lowercase letters, digits, and hyphens only`);
    }
    if (!m.anchor || typeof m.anchor.wordIdx !== 'number') throw invalid('Each move must have a numeric anchor.wordIdx');
    if (!Number.isInteger(m.anchor.wordIdx) || m.anchor.wordIdx < 0) throw invalid('anchor.wordIdx must be a non-negative integer');
    if (wordCount > 0 && m.anchor.wordIdx >= wordCount) {
      throw invalid(`anchor.wordIdx ${m.anchor.wordIdx} is out of range (word list has ${wordCount} words)`);
    }
    const moveModule = await loadMove(m.move, resolveMove);
    // M1: reject unknown move ids — don't silently skip validation.
    if (!moveModule) {
      throw invalid(`Move id "${m.move}" is not registered — unknown or not yet installed`);
    }
    // M2: reject on validate !ok — handle both throw-style and {ok,reason} style.
    try {
      const result = moveModule.validate(m.params ?? {});
      if (result && !result.ok) {
        throw invalid(`Move "${m.move}" params are invalid: ${result.reason ?? 'validation failed'}`);
      }
    } catch (err) {
      if (err.code === 'validation_failed') throw err; // re-throw our own AppError
      throw invalid(`Move "${m.move}" params are invalid: ${err.message}`);
    }
  }
}

/**
 * Return the current move_timelines row, or a synthetic empty default.
 * L3: if the latest succeeded render for this version has moveWords stored, resolve
 * each move's anchor to a real start/end time and attach them as resolvedStart/resolvedEnd.
 * The UI preview uses these to show effects at the right moment on the timeline scrubber.
 * Issue 3: also returns styleTokens derived from the content's card style so preview.js
 * can use the same token set on the browser side.
 */
function getTimeline(db, contentId, versionId, settings) {
  const row = db.get('SELECT * FROM move_timelines WHERE content_id = ? AND version_id = ?', contentId, versionId);
  const moves = row ? JSON.parse(row.moves_json ?? '[]') : [];
  const checks = row ? JSON.parse(row.checks_json ?? '[]') : [];

  // Attempt to resolve anchor times from the latest succeeded render.
  let moveWordMap = null;
  try {
    const renderRow = db.get(
      "SELECT timings_json FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
      versionId,
    );
    const storedWords = renderRow ? JSON.parse(renderRow.timings_json || '{}').moveWords : null;
    if (Array.isArray(storedWords) && storedWords.length > 0) {
      moveWordMap = new Map(storedWords.map((w) => [w.idx, w]));
    }
  } catch { /* renders table may not exist in old DBs */ }

  const resolvedMoves = moveWordMap
    ? moves.map((m) => {
        const wordIdx = m.anchor?.wordIdx;
        if (typeof wordIdx !== 'number') return m;
        const word = moveWordMap.get(wordIdx);
        if (!word || !Number.isFinite(word.start)) return m;
        const dur = Math.min(Math.max(m.duration ?? 2.5, 1), 10);
        return { ...m, resolvedStart: word.start, resolvedEnd: word.start + dur };
      })
    : moves;

  // Derive card-style tokens so the browser preview uses the same token set.
  let tokens = null;
  try {
    const version = db.get('SELECT package_json FROM content_versions WHERE id = ?', versionId);
    const pkg = version ? JSON.parse(version.package_json ?? '{}') : {};
    const csId = cardStyleId(settings ?? {}, pkg);
    tokens = styleTokens(cardStyle(csId));
  } catch { /* graceful: old DBs without package_json; tokens stays null */ }

  if (!row) {
    return { id: null, content_id: contentId, version_id: versionId, status: 'draft', director: null, moves: resolvedMoves, checks, created_at: null, updated_at: null, styleTokens: tokens };
  }
  return { ...row, moves: resolvedMoves, checks, styleTokens: tokens };
}

export function registerMoves(router, ctx = {}) {
  const { db, getSettings, resolveMove } = ctx;
  const libDir = ctx.libDir ?? DEFAULT_LIB;
  const sharedDir = ctx.sharedDir ?? DEFAULT_SHARED;

  // ── /moves/:dir/:file — serve .js modules (phone-safe GET) ─────────────────
  router.get('/moves/:dir/:file', (req, res, params) => {
    handleMoveStatic(req, res, params, { libDir, sharedDir });
  });

  // ── GET /api/content/:id/moves — phone-safe ─────────────────────────────────
  router.get('/api/content/:id/moves', (req, res, { id }) => {
    if (!db) { send(res, 503, { ok: false, data: null, error: { code: 'no_db', message: 'No database' } }); return; }
    const item = db.get('SELECT id FROM content_items WHERE id = ?', id);
    if (!item) throw notFound('Content item');
    const version = currentVersion(db, id);
    if (!version) throw notFound('Version');
    const settings = getSettings ? getSettings() : {};
    ok(res, getTimeline(db, id, version.id, settings));
  });

  // ── POST /api/content/:id/moves/suggest — laptop-only ──────────────────────
  router.post('/api/content/:id/moves/suggest', async (req, res, { id }) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Move suggestions are laptop-only', { status: 403 });
    if (!db) { send(res, 503, { ok: false, data: null, error: { code: 'no_db', message: 'No database' } }); return; }
    const item = db.get('SELECT id FROM content_items WHERE id = ?', id);
    if (!item) throw notFound('Content item');
    const version = currentVersion(db, id);
    if (!version) throw notFound('Version');
    // Load the director (proposeInstances) — slice 7b is now merged.
    const directorFile = path.join(ROOT, 'src', 'moves', 'director', 'rules.js');
    const dirMod = await import(pathToFileURL(directorFile).href);
    const proposeInstances = dirMod.proposeInstances;
    if (typeof proposeInstances !== 'function') {
      throw new Error('Director module is missing proposeInstances export — check src/moves/director/rules.js');
    }
    await readJson(req, 64 * 1024); // drain body (versionId; not needed server-side)
    // Build director input: scenes-with-words + flat transcript.
    const pkgScenes = version.package?.scenes ?? [];
    const { scenes, transcript, synthetic } = buildDirectorInput(db, id, pkgScenes, version.id);
    const proposals = proposeInstances(scenes, transcript);
    // Validate each proposal against its move module; drop invalid ones silently.
    // H2: assign uid and status:'keep' so the client can POST suggestions back as-is.
    const suggestions = [];
    for (const p of proposals) {
      const mod = await loadMove(p.move, resolveMove);
      if (mod) {
        const result = mod.validate(p.params ?? {});
        if (!result.ok) continue; // drop invalid proposal
      }
      suggestions.push({
        ...p,
        uid: newId('mv'),   // H2: assign stable uid so save validation passes
        status: 'keep',     // H2: default status so the render hook knows to draw it
        moveVersion: mod ? mod.version : undefined,  // stamp current module version
      });
    }
    // Warn in the response when times are estimates (no render yet for this version).
    const wordWarning = synthetic
      ? 'Render first — times are estimates'
      : null;
    ok(res, { suggestions, timeline: getTimeline(db, id, version.id), ...(wordWarning ? { wordWarning } : {}) });
  });

  // ── POST /api/content/:id/moves/save — laptop-only ─────────────────────────
  router.post('/api/content/:id/moves/save', async (req, res, { id }) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Move save is laptop-only', { status: 403 });
    if (!db) { send(res, 503, { ok: false, data: null, error: { code: 'no_db', message: 'No database' } }); return; }
    const item = db.get('SELECT id FROM content_items WHERE id = ?', id);
    if (!item) throw notFound('Content item');
    const body = await readJson(req, 256 * 1024);
    const { versionId, moves } = body ?? {};
    if (!versionId || typeof versionId !== 'string') throw invalid('versionId is required');
    if (!Array.isArray(moves)) throw invalid('moves must be an array');
    const version = db.get('SELECT * FROM content_versions WHERE id = ? AND content_id = ?', versionId, id);
    if (!version) throw notFound('Version');
    // H1: strip drop moves before persisting — only 'keep' moves are stored.
    // The client sends the full list (keep + drop); we persist only keep.
    const keepMoves = moves.filter((m) => m.status !== 'drop');
    // M3: cap timeline at 30 moves (ffmpeg composeFace overlay limit).
    const MAX_MOVES_PER_TIMELINE = 30;
    if (keepMoves.length > MAX_MOVES_PER_TIMELINE) {
      throw invalid(`Too many moves (${keepMoves.length}); maximum is ${MAX_MOVES_PER_TIMELINE} per timeline`);
    }
    // M2: coerce params via paramsSchema (list strings → arrays, blank numbers → defaults)
    // before validation so the editor's text-input format is accepted.
    const coercedMoves = await coerceMoves(keepMoves, resolveMove);
    // M3: strip server-computed timing fields the client may echo back — they are derived
    // from render word timings and must not be persisted (would cause fingerprint churn).
    // RC1: strip styleTokens that the editor may echo back (tokens are timeline-level, not per-move).
    // Also stamp moveVersion with the current registered version so the render always picks up the
    // live module even when old timelines in the DB were saved before a version bump.
    const stampedMoves = await Promise.all(coercedMoves.map(async (m) => {
      const mod = await loadMove(m.move, resolveMove);
      const { styleTokens: _st, ...rest } = m;
      if (mod) return { ...rest, moveVersion: mod.version };
      // L-a: unknown move — drop any client-supplied moveVersion so stale data is
      // never persisted even if validation is relaxed in the future.
      const { moveVersion: _mv, ...restNoMv } = rest;
      return restNoMv;
    }));
    const cleanMoves = stampedMoves.map(({ start: _s, end: _e, resolvedStart: _rs, resolvedEnd: _re, ...rest }) => rest);
    // Parse package from the version row.
    const pkg = JSON.parse(version.package_json ?? '{}');
    const versionForValidation = { package: pkg };
    await validateMoves(cleanMoves, versionForValidation, resolveMove, db, id, versionId);
    const now = nowIso();
    const existing = db.get('SELECT id FROM move_timelines WHERE content_id = ? AND version_id = ?', id, versionId);
    if (existing) {
      db.run(
        'UPDATE move_timelines SET moves_json = ?, status = ?, updated_at = ? WHERE content_id = ? AND version_id = ?',
        JSON.stringify(cleanMoves), 'draft', now, id, versionId
      );
    } else {
      db.run(
        'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        newId('mvt'), id, versionId, 'draft', 'baseline', JSON.stringify(cleanMoves), '[]', now, now
      );
    }
    ok(res, getTimeline(db, id, versionId));
  });

  // ── POST /api/content/:id/moves/approve — laptop-only ──────────────────────
  router.post('/api/content/:id/moves/approve', async (req, res, { id }) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Move approval is laptop-only', { status: 403 });
    if (!db) { send(res, 503, { ok: false, data: null, error: { code: 'no_db', message: 'No database' } }); return; }
    const item = db.get('SELECT id FROM content_items WHERE id = ?', id);
    if (!item) throw notFound('Content item');
    const body = await readJson(req, 4096);
    const { versionId } = body ?? {};
    if (!versionId || typeof versionId !== 'string') throw invalid('versionId is required');
    const version = db.get('SELECT * FROM content_versions WHERE id = ? AND content_id = ?', versionId, id);
    if (!version) throw notFound('Version');

    // M6: moves only render in face layout — refuse approve for non-face layouts.
    // Use chooseLayout (same function render.js uses) so the decision is identical.
    // chooseLayout considers presenter mode AND per-scene layout overrides; the
    // simple pkg.presenter.layout check missed per-scene overrides.
    const pkg = JSON.parse(version.package_json ?? '{}');
    const settings = getSettings();
    // editorSourcePackage needs version.package (parsed); raw DB row has package_json.
    // Fall back to pkg if it throws (e.g. in-flight takes.join).
    let effectivePkg;
    try {
      effectivePkg = editorSourcePackage(db, { ...version, package: pkg });
    } catch {
      effectivePkg = pkg;
    }
    const layout = chooseLayout(db, settings, effectivePkg ?? pkg);
    const faceOk = layout === 'face' || layout === 'mixed';
    if (!faceOk) {
      throw invalid(
        `Move effects require face layout. Computed layout is "${layout}". ` +
        'Change Presenter to face layout in Setup before approving effects.',
      );
    }

    // L5: refuse to approve an empty timeline — caller must save at least one keep-move first.
    const timeline = db.get('SELECT moves_json FROM move_timelines WHERE content_id = ? AND version_id = ?', id, versionId);
    const savedMoves = timeline ? JSON.parse(timeline.moves_json || '[]') : [];
    if (savedMoves.length === 0) {
      throw invalid('Cannot approve an empty moves timeline — save at least one move first.');
    }

    const now = nowIso();
    db.run('UPDATE move_timelines SET status = ?, updated_at = ? WHERE content_id = ? AND version_id = ?', 'approved', now, id, versionId);
    ok(res, getTimeline(db, id, versionId));
  });
}
