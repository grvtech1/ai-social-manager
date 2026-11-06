// R3-PORT-4: "how long would this reel take?" - a dry run of the engine (no browser, nothing rendered) on a snapshot of the reel,
// with the same checks as the job: the setting is on, the reel folder is inside the reels folder, the spec goes through the
// sanitising schema, the engine only ever sees the snapshot (never the reel folder), and the snapshot is removed afterwards.
// The window cache it measures is the one the real run uses (the same stable reel id).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../core/errors.js';
import { runEngine } from '../reels/engine-runner.js';
import { snapshotSpecClosure } from '../reels/engine-snapshot.js';
import { MOUTH_SCHEDULE_TARGET } from '../reels/engine-spec.js';
import { SNAPSHOT_FOLDER, prepare } from './engine-reels.js';

export const ESTIMATE_TIMEOUT_MS = 30_000;
// The progress parser (src/reels/engine-progress.js) writes this line from numbers it read; nothing from the child is in it.
const MINUTES_LINE = /^Estimate: about (\d{1,6}(?:\.\d{1,3})?) min for \d{1,9} frames$/;

/**
 * opts: { settings, reelsRoot, projectDir, specFile, mode: 'preview' | 'full', signal, _run, _tools, _env }.
 * Resolves { mode, windows: { total, cached, toRender }, minutes }. `minutes` is 0 when nothing is left to render and null when the
 * engine gave no figure. Throws an AppError for a refusal or an engine failure.
 */
export async function estimateEngineReel({ settings, reelsRoot, projectDir, specFile, mode = 'full', signal, _run = runEngine, _tools, _env } = {}) {
  // The checks of a preview: a full run also needs the import file and the finished sound, which an estimate does not.
  const job = prepare({ payload: { projectDir, specFile, mode: 'preview' }, settings, reelsRoot, _tools, _env });
  const dest = path.join(job.config.scratchDir, SNAPSHOT_FOLDER, `${job.reelId}-est-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    const snap = snapshotSpecClosure({ projectDir: job.project, loaded: job.loaded, destDir: dest });
    let minutes = null;
    const log = (message) => {
      const m = MINUTES_LINE.exec(String(message));
      if (m) minutes = Number(m[1]);
    };
    const { result } = await _run({ tool: 'render', specFile: snap.specFile, reelId: job.reelId, options: { dryRun: true, preview: mode === 'preview' }, config: job.config, timeoutMs: ESTIMATE_TIMEOUT_MS, signal, log });
    const w = result?.windows;
    if (!w) throw new AppError('engine_bad_result', 'The reel engine did not say how many windows the reel has.', { status: 502, retryable: false });
    // Without a mouth schedule file the engine builds one first and every window key changes: plan for all windows.
    const scheduleThere = snap.files.some((f) => f.rel === MOUTH_SCHEDULE_TARGET);
    const toRender = scheduleThere ? Math.max(0, w.total - w.cached) : w.total;
    return Object.freeze({ mode, windows: Object.freeze({ total: w.total, cached: w.total - toRender, toRender }), minutes: toRender === 0 ? 0 : minutes });
  } finally {
    try {
      fs.rmSync(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch { /* a locked file (a virus scan): the folder goes with the next cache clean-up */ }
  }
}
