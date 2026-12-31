// "Riso reel" on the video page: may this video become one, and the episode + job that make it. The reel folder itself is the job's work
// (src/jobs/riso-from-content.js). A second press on the same script version finds the same episode.
import { askedNow } from '../../content/his-words.js';
import { getSettings } from '../../core/settings.js';
import { AppError } from '../../core/errors.js';
import { enqueue } from '../../jobs/queue.js';
import { activeApproval, currentVersion, getItem } from '../../content/store.js';
import { hasWorkingJob } from '../../content/working.js';
import { activeVoiceRun } from '../../cloud/voice-runs.js';
import { getEpisodeByReelRel, getLiveStep, insertEpisode, insertStep, updateStep } from '../steps-store.js';
import { slugFor } from './folder.js';

export const JOB_TYPE = 'riso.from_content';
const SERIES = 'From your scripts';
const TITLE_MAX = 200; // what episode.json takes (src/riso/episode/manifest-schema.js)
const STATES = ['scripted', 'rendered', 'review_required', 'failed'];
const ON_PLATFORM = ['published', 'uploaded_private', 'uploaded_unlisted', 'scheduled', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'uploading'];
const marks = (list) => list.map(() => '?').join(', ');

const no = (code, message) => new AppError(code, message, { status: 409 });

/** The video's script version, or the plain reason it cannot become a Riso reel. */
function versionToUse(db, contentId) {
  const item = getItem(db, contentId);
  const version = currentVersion(db, contentId);
  if (!version) throw no('riso_no_script', 'This video has no script yet.');
  if (item.language !== 'hinglish') throw no('riso_language', 'A Riso reel can be made only from a Hinglish script.');
  if (db.get(`SELECT 1 FROM posts WHERE content_id = ? AND state IN (${marks(ON_PLATFORM)})`, contentId, ...ON_PLATFORM)) {
    throw no('riso_live', 'This video is already live or on its way.');
  }
  if (item.approved_version_id || activeApproval(db, contentId)) throw no('riso_approved', 'This video is approved. Take the approval back first.');
  if (!STATES.includes(item.state)) throw no('riso_state', 'This video cannot become a Riso reel at this stage.');
  if (hasWorkingJob(db, contentId) || activeVoiceRun(db, contentId)) throw no('riso_busy', 'The app is already working on this video. Wait until it is done.');
  return { item, version };
}

const nextNumber = (db) => (db.get('SELECT MAX(number) AS n FROM riso_episodes WHERE series = ?', SERIES)?.n ?? 0) + 1;

const KEY = 'content:';
const ownStep = (step) => String(step.input_key).startsWith(KEY); // the stills route of an episode never gives a key like it
const jobAlive = (db, step) => Boolean(db.get("SELECT 1 FROM jobs WHERE id = ? AND status IN ('queued', 'running', 'paused')", step.job_id ?? ''));

// A video and its check are never run a second time after a restart either, so their step is left "running" the same way.
const endsWithJob = (step) => ownStep(step) || (['render', 'gate'].includes(step.kind) && Boolean(step.job_id));

/** A step that waits or runs although its job is gone (a stopped job cannot write its own end) is closed; any other step comes back as it is. */
export function closeIfDead(db, step) {
  if (!endsWithJob(step) || !['queued', 'running'].includes(step.status) || jobAlive(db, step)) return step;
  return updateStep(db, step.id, { status: 'failed', error: 'It stopped before it was finished.' });
}

/** Do the pictures of this step use a guessed timing (made from a script, before any voice)? */
export function hasGuessedTiming(step) {
  try {
    return JSON.parse(step.result_json ?? 'null')?.estimated === true;
  } catch {
    return false;
  }
}

const WORKING = ['queued', 'running', 'paused'];

/**
 * The step a second press goes back to: finished, or still being made. A step of the stills route is shown as it is; one of ours whose job is gone is closed.
 * `restart` (the Make screen's "make it again"): only a step that waits or runs is gone back to; a finished one is superseded, so a new run starts.
 */
function stepToReuse(db, episode, restart) {
  const step = getLiveStep(db, episode.id, 'stills');
  if (!step || !ownStep(step)) return step;
  const alive = closeIfDead(db, step) === step ? step : null;
  if (!alive || !restart || WORKING.includes(alive.status)) return alive;
  updateStep(db, alive.id, { status: 'superseded' });
  return null;
}

/** The reel that was sent into this very version (src/riso/file/script-reel.js): the video opens it again, it starts no new one. */
const reelSentAs = (db, contentId, versionId) => db.get(
  "SELECT episode_id AS id FROM riso_steps WHERE kind = 'file' AND status IN ('done', 'superseded') AND json_extract(result_json, '$.contentId') = ? AND json_extract(result_json, '$.versionId') = ? ORDER BY created_at DESC LIMIT 1",
  contentId, versionId,
)?.id ?? null;

/** Queues the reel of the video's current script: { episodeId, stepId, jobId, reused }. */
export function startFromContent(db, contentId, engineSha, { restart = false, settings = getSettings(db) } = {}) {
  return db.tx(() => {
    const { item, version } = versionToUse(db, contentId);
    const sent = reelSentAs(db, contentId, version.id);
    if (sent) {
      const last = getLiveStep(db, sent, 'stills');
      return { episodeId: sent, stepId: last?.id ?? null, jobId: last?.job_id ?? null, reused: true };
    }
    const reelRel = slugFor(contentId, version.version_no);
    const episode = getEpisodeByReelRel(db, reelRel)
      ?? insertEpisode(db, { reelRel, series: SERIES, number: nextNumber(db), title: item.title.slice(0, TITLE_MAX), manifestSha: 'from-content' });
    const old = stepToReuse(db, episode, restart);
    if (old) return { episodeId: episode.id, stepId: old.id, jobId: old.job_id, reused: true };
    const step = insertStep(db, { episodeId: episode.id, kind: 'stills', status: 'queued', inputKey: `${KEY}${version.id}`, engineSha });
    updateStep(db, step.id, { status: 'queued', resultJson: { estimated: true, contentId, versionId: version.id } });
    // no contentId in the payload: the video page would show the video as busy
    const job = enqueue(db, { type: JOB_TYPE, payload: { stepId: step.id, asked: askedNow(db, settings, contentId) }, maxAttempts: 1 });
    db.run('UPDATE riso_steps SET job_id = ? WHERE id = ?', job.id, step.id);
    return { episodeId: episode.id, stepId: step.id, jobId: job.id, reused: false };
  });
}
