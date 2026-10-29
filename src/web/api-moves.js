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
import { savedTranscript } from '../media/transcript.js';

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
 * Prefers real ASR timing from the latest narration asset; falls back to a synthetic
 * word list built from each scene's narration text (0.5 s per word, incremental).
 * The director uses word text for detection; start/end times are overridden at render
 * time by resolveWordAnchors when the real transcript is available.
 *
 * @param {import('../db/database.js').Database} db
 * @param {string} contentId
 * @param {Array} pkgScenes
 * @returns {{ scenes: Array, transcript: Array }}
 */
function buildDirectorInput(db, contentId, pkgScenes) {
  // Try to load the saved transcript from the latest narration asset.
  const asset = db.get(
    "SELECT meta_json FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1",
    contentId,
  );
  const saved = savedTranscript(asset);

  if (saved?.words?.length) {
    // Use ASR words — assign global idx, then split by scenes using narration length heuristic.
    const flatWords = saved.words.map((w, i) => ({ ...w, idx: i }));
    // Distribute words across scenes by proportion of narration length.
    const sceneLengths = pkgScenes.map((s) => (s.narration ?? s.text ?? '').trim().split(/\s+/).filter(Boolean).length);
    const totalWords = sceneLengths.reduce((a, b) => a + b, 0) || 1;
    let cursor = 0;
    const scenes = pkgScenes.map((s, i) => {
      const proportion = sceneLengths[i] / totalWords;
      const count = i === pkgScenes.length - 1
        ? flatWords.length - cursor
        : Math.round(proportion * flatWords.length);
      const sw = flatWords.slice(cursor, cursor + count);
      cursor += sw.length;
      return { text: s.narration ?? s.text ?? '', words: sw };
    });
    return { scenes, transcript: flatWords };
  }

  // No saved transcript — build synthetic words from narration text.
  let globalIdx = 0;
  const transcript = [];
  const scenes = pkgScenes.map((s) => {
    const text = s.narration ?? s.text ?? '';
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    const sw = tokens.map((token, k) => {
      const start = globalIdx * 0.5;
      const w = { text: token, start, end: start + 0.4, idx: globalIdx };
      globalIdx += 1;
      transcript.push(w);
      return { ...w };
    });
    return { text, words: sw };
  });
  return { scenes, transcript };
}

/** Count all narration words across all scenes to bound anchor validation. */
function totalWordCount(version) {
  const pkg = version?.package;
  if (!pkg?.scenes) return 0;
  return pkg.scenes.reduce((sum, s) => {
    if (!s.narration) return sum;
    return sum + s.narration.trim().split(/\s+/).filter(Boolean).length;
  }, 0);
}

/** Validate all moves: load each module, call validate(params), check anchor in range. */
async function validateMoves(moves, version, resolveMove) {
  const wordCount = totalWordCount(version);
  for (const m of moves) {
    if (typeof m.uid !== 'string' || !m.uid) throw invalid('Each move must have a uid');
    if (typeof m.move !== 'string' || !m.move) throw invalid('Each move must have a move id');
    if (!m.anchor || typeof m.anchor.wordIdx !== 'number') throw invalid('Each move must have a numeric anchor.wordIdx');
    if (!Number.isInteger(m.anchor.wordIdx) || m.anchor.wordIdx < 0) throw invalid('anchor.wordIdx must be a non-negative integer');
    if (wordCount > 0 && m.anchor.wordIdx >= wordCount) {
      throw invalid(`anchor.wordIdx ${m.anchor.wordIdx} is out of range (video has ~${wordCount} words)`);
    }
    const moveModule = await loadMove(m.move, resolveMove);
    if (moveModule) {
      try {
        moveModule.validate(m.params ?? {});
      } catch (err) {
        throw invalid(`Move "${m.move}" params are invalid: ${err.message}`);
      }
    }
    // If the module isn't installed yet (engine merge pending), skip param validation but allow save.
  }
}

/** Return the current move_timelines row, or a synthetic empty default. */
function getTimeline(db, contentId, versionId) {
  const row = db.get('SELECT * FROM move_timelines WHERE content_id = ? AND version_id = ?', contentId, versionId);
  if (!row) {
    return { id: null, content_id: contentId, version_id: versionId, status: 'draft', director: null, moves: [], checks: [], created_at: null, updated_at: null };
  }
  return {
    ...row,
    moves: JSON.parse(row.moves_json ?? '[]'),
    checks: JSON.parse(row.checks_json ?? '[]'),
  };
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
    ok(res, getTimeline(db, id, version.id));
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
    const { scenes, transcript } = buildDirectorInput(db, id, pkgScenes);
    const proposals = proposeInstances(scenes, transcript);
    // Validate each proposal against its move module; drop invalid ones silently.
    const suggestions = [];
    for (const p of proposals) {
      const mod = await loadMove(p.move, resolveMove);
      if (mod) {
        const result = mod.validate(p.params ?? {});
        if (!result.ok) continue; // drop invalid proposal
      }
      suggestions.push(p);
    }
    ok(res, { suggestions, timeline: getTimeline(db, id, version.id) });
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
    const versionRow = currentVersion(db, id);
    // Parse package from the version row.
    const pkg = JSON.parse(version.package_json ?? '{}');
    const versionForValidation = { package: pkg };
    await validateMoves(moves, versionForValidation, resolveMove);
    const now = nowIso();
    const existing = db.get('SELECT id FROM move_timelines WHERE content_id = ? AND version_id = ?', id, versionId);
    if (existing) {
      db.run(
        'UPDATE move_timelines SET moves_json = ?, status = ?, updated_at = ? WHERE content_id = ? AND version_id = ?',
        JSON.stringify(moves), 'draft', now, id, versionId
      );
    } else {
      db.run(
        'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        newId('mvt'), id, versionId, 'draft', 'baseline', JSON.stringify(moves), '[]', now, now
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
    const version = db.get('SELECT id FROM content_versions WHERE id = ? AND content_id = ?', versionId, id);
    if (!version) throw notFound('Version');
    const now = nowIso();
    const existing = db.get('SELECT id FROM move_timelines WHERE content_id = ? AND version_id = ?', id, versionId);
    if (existing) {
      db.run('UPDATE move_timelines SET status = ?, updated_at = ? WHERE content_id = ? AND version_id = ?', 'approved', now, id, versionId);
    } else {
      // Approve with an empty list — caller should save first, but allow empty approval.
      db.run(
        'INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        newId('mvt'), id, versionId, 'approved', 'baseline', '[]', '[]', now, now
      );
    }
    ok(res, getTimeline(db, id, versionId));
  });
}
