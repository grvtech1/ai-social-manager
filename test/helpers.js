// First: a throw-away data folder even when a test file is run directly (`node --test test/x.test.js`),
// so tests never write into the live data folder. (npm test also preloads it; it runs once.)
import './env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { after } from 'node:test';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { defaultSettings, updateSettings, getSettings, updateOps } from '../src/core/settings.js';
import { newId, nowIso, sha256File } from '../src/core/util.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';

// Release native SQLite/WAL handles before env.mjs removes this test file's scratch folder.
// On Windows, leaving a handle open until process teardown forces every removal retry to fail.
const fixtureDatabases = new Set();
after(() => {
  for (const db of fixtureDatabases) if (db.raw.isOpen) db.close();
  fixtureDatabases.clear();
});

export function freshDb(name = 'app') {
  if (!process.env.ASM_DATA_DIR || path.resolve(paths.data) !== path.resolve(process.env.ASM_DATA_DIR)) {
    throw new Error('Tests must use a throw-away data folder: run them with npm test, or import ./helpers.js before any src module');
  }
  // The AI circuit breakers live in memory for the whole test process: a fresh database starts with them closed.
  resetAllCircuits();
  ensureDataDirs();
  const file = path.join(paths.data, `${name}-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  const db = openDatabase(file);
  fixtureDatabases.add(db);
  return db;
}

export function settingsFor(db, patch = {}) {
  if (Object.keys(patch).length) updateSettings(db, patch, 'test');
  return getSettings(db);
}

/**
 * The pair the server no longer saves (the Main AI with "Suggest edits" on), built by hand: for the tests of what the code does
 * if it ever meets it (those refusals stand as a second line behind the settings validation).
 */
export const billedWithSuggestions = (settings) => ({ ...settings, aiEdit: { ...settings.aiEdit, ai: 'main', proposals: true } });

/** Keep timed jobs out of fixtures that boot a real worker to exercise explicitly queued work. */
export function pauseFixtureScheduler(dataDir) {
  const db = openDatabase(path.join(dataDir, 'app.db'));
  try { updateOps(db, { paused: { scheduler: true } }, 'test'); }
  finally { db.close(); }
}

export { defaultSettings };

/** Insert a fake successful render + QC report so approval logic can be tested without FFmpeg. */
export async function fakeRenderAndQc(db, contentId, versionId, { qcResult = 'warn', checks = null } = {}) {
  const dir = path.join(paths.media, contentId, 'fake');
  fs.mkdirSync(dir, { recursive: true });
  const video = path.join(dir, 'final.mp4');
  fs.writeFileSync(video, Buffer.from(`fake video ${Math.random()}`));
  const renderId = newId('rnd');
  // State-machine fixtures represent owned uploaded narration. An unknown provider must
  // be blocked by current Human-only policy, so tests that need it set it explicitly.
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, 30, 'upload', ?, ?)", renderId, contentId, versionId, dir, video, await sha256File(video), nowIso(), nowIso());
  const qcChecks = checks ?? [
    { id: 'claims.sourced', status: 'pass', label: 'x', group: 'g', detail: '' },
    { id: 'disclosure.ai', status: 'manual', label: 'x', group: 'g', detail: '' },
  ];
  db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('qc'), contentId, versionId, renderId, qcResult, JSON.stringify(qcChecks), nowIso());
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", contentId);
  return { renderId, video };
}
