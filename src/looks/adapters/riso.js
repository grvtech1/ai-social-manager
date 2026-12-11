// Paper drawing: one riso run (src/riso/from-content/start.js) draws every line of the video, so the first shot of a video starts it and
// any other shot of the same video finds the same run. The state of a shot is the state of that run's stills step (riso_steps); the
// picture of a line is its drawing on the D: drive (riso-still.js). No shot.render job. The mix never picks this look (catalog.js).
import { paths } from '../../config.js';
import { AppError } from '../../core/errors.js';
import { getActivePack } from '../../riso/engine/pack.js';
import { startFromContent } from '../../riso/from-content/start.js';
import { reelsProjectsRoot } from '../../web/reels-paths.js';
import { lookSamples } from '../history.js';
import { aheadOf, heavyQueue, plainFailure, previewRoute } from '../shot-rows.js';
import { availableFrom, status } from './shared.js';
import { FINISHED, risoRunOf, stillOfRun } from './riso-still.js';

export const MAKE_TEXT = 'Makes the Paper drawings for the whole video (one run)';
const STATE = Object.freeze({ queued: 'queued', running: 'making' });
const FIX = 'Try again, or choose another look for this shot.';
const GONE = Object.freeze({ message: 'The picture of this shot is gone.', fix: 'Plug in the D: drive if it is out, or make the Paper drawings again.' });

/** The place of the run's job in the worker's queue: { position, ahead } (nulls when the job is not waiting). */
function placeOf(db, step, contentId) {
  const queue = heavyQueue(db);
  const at = queue.findIndex((j) => j.id === step.job_id);
  const ahead = at < 0 ? [] : queue.slice(0, at).map((j) => Object.freeze(aheadOf(j, contentId)));
  return { position: at < 0 ? null : at + 1, ahead: Object.freeze(ahead) };
}

function readStatus(db, shot, root) {
  const run = risoRunOf(db, shot);
  if (!run) return status();
  const { step } = run;
  if (step.status === 'failed') return status({ state: 'failed', error: Object.freeze({ message: plainFailure(step.error), fix: FIX }) });
  if (FINISHED.includes(step.status)) {
    return stillOfRun(root, run, shot.lineId)
      ? status({ state: 'ready', previewUrl: previewRoute(shot.contentId, shot.lineId, 'riso') })
      : status({ state: 'gone', error: GONE });
  }
  return Object.hasOwn(STATE, step.status) ? status({ state: STATE[step.status], ...placeOf(db, step, shot.contentId) }) : status();
}

/** `activePack`, `startRun` and `root` are seams for the tests; the app uses the active Riso engine, startFromContent and the reels folder. */
export function makeRiso({ activePack = () => getActivePack(paths.data), startRun = startFromContent, root = reelsProjectsRoot } = {}) {
  return Object.freeze({
    look: 'riso',
    makes: true,
    instant: false,
    makeText: MAKE_TEXT,
    available: availableFrom('riso'),
    start: (ctx, shot) => {
      const pack = activePack();
      if (!pack) throw new AppError('riso_no_engine', 'No Paper drawing pack is active yet. Choose one in Settings.', { status: 409 });
      const run = startRun(ctx.db, shot.contentId, pack.sha12);
      const state = run.reused ? readStatus(ctx.db, shot, root()).state : 'queued';
      const row = ctx.db.get('SELECT status FROM jobs WHERE id = ?', run.jobId);
      return Object.freeze({ runRef: run.stepId, state, job: Object.freeze({ id: run.jobId, status: row?.status ?? 'queued' }) });
    },
    status: (db, shot) => readStatus(db, shot, root()),
    samples: (db) => lookSamples(db, 'riso'),
  });
}

export const riso = makeRiso();
