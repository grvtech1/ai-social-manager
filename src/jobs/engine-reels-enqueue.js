// The one place an engine.reels job is queued (the engine routes and the 3D shot maker share it): a second job for the same reel
// folder and spec is refused while one is queued, running or paused, and so is a fourth waiting job. Nothing is checked about the
// payload here: the caller has already judged it with the job's own rules (prepare in engine-reels.js) or built it itself.
import { AppError } from '../core/errors.js';
import { MAX_ATTEMPTS } from '../web/engine-reels-support.js';
import { enqueue } from './queue.js';

export const MAX_ACTIVE_JOBS = 3; // waiting + running + paused: the queue of one laptop worker is not a place to pile up renders
const ACTIVE = "('queued', 'running', 'paused')";
const NOCASE = process.platform === 'win32' ? ' COLLATE NOCASE' : ''; // Windows file names ignore case: Reel.spec.json is reel.spec.json

/**
 * Queues one engine.reels job; engine_job_exists (details.jobId) or engine_queue_full when it may not be queued now.
 * `maxAttempts` (default MAX_ATTEMPTS): a master job asks for 1, so a failed one is not run again by itself (the owner presses Try again).
 */
export function enqueueEngineJob(db, payload, { maxAttempts = MAX_ATTEMPTS } = {}) {
  return db.tx(() => {
    const dupe = db.get(`SELECT id FROM jobs WHERE type = 'engine.reels' AND status IN ${ACTIVE} AND json_extract(payload_json, '$.projectDir')${NOCASE} = ? AND json_extract(payload_json, '$.specFile')${NOCASE} = ? LIMIT 1`, payload.projectDir, payload.specFile);
    if (dupe) {
      throw new AppError('engine_job_exists', 'This reel already has a job that is waiting or running. Stop it first, or wait for it to finish.', { status: 409, hint: 'Stop that job first, or wait for it to finish.', details: { jobId: dupe.id } });
    }
    const { n: active } = db.get(`SELECT COUNT(*) AS n FROM jobs WHERE type = 'engine.reels' AND status IN ${ACTIVE}`);
    if (active >= MAX_ACTIVE_JOBS) {
      throw new AppError('engine_queue_full', `${MAX_ACTIVE_JOBS} reel jobs are already waiting or running. Wait for one to finish, or stop one, then try again.`, { status: 409, hint: 'Wait for a job to finish, or stop one.' });
    }
    return enqueue(db, { type: 'engine.reels', payload, maxAttempts, priority: 1 });
  });
}
