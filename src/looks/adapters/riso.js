// Paper drawing: one riso run (src/riso/from-content/start.js) draws every line of the video, so the first shot of a video starts it and
// any other shot of the same video finds the same run while it waits or runs. A press on a finished run starts a new one. The state of a
// shot is the state of that run's stills step (riso_steps); the picture of a line is its drawing on the D: drive (riso-still.js).
// No shot.render job. The mix never picks this look (catalog.js).
import { paths } from '../../config.js';
import { AppError } from '../../core/errors.js';
import { parseJson } from '../../core/util.js';
import { getActivePack } from '../../riso/engine/pack.js';
import { startFromContent } from '../../riso/from-content/start.js';
import { reelsProjectsRoot } from '../../web/reels-paths.js';
import { lookSamples } from '../history.js';
import { aheadOf, heavyQueue, plainFailure, previewRoute } from '../shot-rows.js';
import { availableFrom, status } from './shared.js';
import { FINISHED, hasNoWords, risoRunOf, stillOfRun } from './riso-still.js';

export const MAKE_TEXT = 'Makes the Paper drawings for the whole video (one run)';
const STATE = Object.freeze({ queued: 'queued', running: 'making' });
const ALIVE = ['queued', 'running', 'paused'];
const FIX = 'Try again, or choose another look for this shot.';
const GONE = Object.freeze({ message: 'The picture of this shot is gone.', fix: 'Plug in the second drive if it is out, or make the Paper drawings again.' });
const STOPPED = Object.freeze({ message: 'The Paper drawing run stopped. Make it again.', fix: 'Press Make it again to start the run once more.' });
const NO_WORDS = Object.freeze({ message: 'This line has no spoken words, so it has no Paper drawing.', fix: 'Choose another look for this line.' });
// The words of start.js are for the older Riso screen; here the look is called Paper drawing.
const REFUSALS = Object.freeze({
  riso_language: 'Paper drawing can be made only from a Hinglish script.',
  riso_state: 'Paper drawing cannot be made for this video at this stage.',
});
const paperWords = (text) => String(text ?? '').replace(/\bRiso reels?\b/gi, 'Paper drawing').replace(/\bRiso\b/g, 'Paper drawing');

/** A refusal of the Paper run, with the same code and status and the look's own name. */
function asPaper(err) {
  if (!(err instanceof AppError) || !String(err.code).startsWith('riso_')) return err;
  return new AppError(err.code, REFUSALS[err.code] ?? paperWords(err.message), { status: err.status, hint: err.hint ? paperWords(err.hint) : null, details: err.details });
}

/** The place of the run's job in the worker's queue: { position, ahead } (nulls when the job is not waiting). */
function placeOf(db, step, contentId) {
  const queue = heavyQueue(db);
  const at = queue.findIndex((j) => j.id === step.job_id);
  const ahead = at < 0 ? [] : queue.slice(0, at).map((j) => Object.freeze(aheadOf(j, contentId)));
  return { position: at < 0 ? null : at + 1, ahead: Object.freeze(ahead) };
}

/** A step that waits or runs only while its job does: a job that failed, was cancelled or is gone (a stopped job cannot close its step). */
const stopped = (db, step) => !ALIVE.includes(db.get('SELECT status FROM jobs WHERE id = ?', step.job_id ?? '')?.status);
const phaseOf = (step) => {
  const phase = parseJson(step.result_json, null)?.phase;
  return typeof phase === 'string' ? phase : null;
};
/** The answer of the shot-render adapters plus the phase of the run (script, drawings, stills) while it works. */
const answer = (over = {}, phase = null) => Object.freeze({ ...status(over), phase });

function readStatus(db, shot, root) {
  if (hasNoWords(db, shot)) return answer({ state: 'failed', error: NO_WORDS });
  const run = risoRunOf(db, shot);
  if (!run) return answer();
  const { step } = run;
  if (step.status === 'failed') return answer({ state: 'failed', error: Object.freeze({ message: paperWords(plainFailure(step.error)), fix: FIX }) });
  if (FINISHED.includes(step.status)) {
    return stillOfRun(root, run, shot.lineId)
      ? answer({ state: 'ready', previewUrl: previewRoute(shot.contentId, shot.lineId, 'riso') })
      : answer({ state: 'gone', error: GONE });
  }
  if (!Object.hasOwn(STATE, step.status)) return answer();
  if (stopped(db, step)) return answer({ state: 'failed', error: STOPPED });
  return answer({ state: STATE[step.status], ...placeOf(db, step, shot.contentId) }, phaseOf(step));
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
      let run;
      try {
        run = startRun(ctx.db, shot.contentId, pack.sha12, { restart: true });
      } catch (err) {
        throw asPaper(err);
      }
      const state = run.reused ? readStatus(ctx.db, shot, root()).state : 'queued';
      const row = ctx.db.get('SELECT status FROM jobs WHERE id = ?', run.jobId);
      return Object.freeze({ runRef: run.stepId, state, job: Object.freeze({ id: run.jobId, status: row?.status ?? 'queued' }) });
    },
    status: (db, shot) => readStatus(db, shot, root()),
    samples: (db) => lookSamples(db, 'riso'),
  });
}

export const riso = makeRiso();
