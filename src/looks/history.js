// How long each look took in his own earlier runs (P1D D2). Read only: it never writes a row. The samples are what
// estimateLook (estimate.js) turns into "about 3 min from 5 earlier runs"; with none there is no number at all.
//   shot.render jobs   one shot made again (D3): result_json.seconds is the shot's length
//   engine.reels jobs  3D range previews: the range is the length
//   ai_clip_runs       AI clip runs that finished: every clip of the run
//   riso_steps         Paper drawing stills runs that finished: the run's time for each line
// -> frozen [{ look, seconds?, ms, at }], oldest first, at most HISTORY_KEEP. Paper has no `seconds` (it is timed per line).
import { parseJson } from '../core/util.js';
import { LOOK_KEYS, isLook } from './catalog.js';
import { HISTORY_KEEP } from './limits.js';

const FETCH = HISTORY_KEEP * 2; // newest rows read from each table; bad rows are dropped before the cut to HISTORY_KEEP
const FETCH_JOBS = 200; // jobs of every look share one table, so more are read before one look's own are picked out
const INSTANT = Object.freeze(['face', 'text']);

const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** Milliseconds from one ISO time to a later one, or null when either is missing or they are not in order. */
function between(from, to) {
  const ms = Date.parse(to) - Date.parse(from);
  return typeof from === 'string' && typeof to === 'string' && Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** A run of `seconds` of shot that took `ms`; null when either is not a real positive number. */
const sample = (look, ms, at, seconds) => (positive(ms) && positive(seconds) ? Object.freeze({ look, seconds, ms, at }) : null);
/** Paper drawing: one run makes every line, so the sample is the time of one line (no seconds). */
const perLine = (look, ms, at) => (positive(ms) ? Object.freeze({ look, ms, at }) : null);

// The payload is read in JS, not with json_extract: one damaged row must not stop the whole read.
const finishedJobs = (db, type) => db.all(
  "SELECT payload_json, result_json, started_at, finished_at FROM jobs WHERE type = ? AND status = 'succeeded' AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT ?",
  type, FETCH_JOBS,
);

/** The shot.render rows (read once) that made this look. */
const shotsOf = (rows, look) => rows
  .filter((r) => parseJson(r.payload_json, null)?.look === look)
  .map((r) => sample(look, between(r.started_at, r.finished_at), r.finished_at, parseJson(r.result_json, null)?.seconds));

function engineRanges(db) {
  return finishedJobs(db, 'engine.reels').map((r) => {
    const range = object(object(parseJson(r.payload_json, null)).range);
    return sample('3d', between(r.started_at, r.finished_at), r.finished_at, range.end - range.start);
  });
}

function clipRuns(db) {
  return db.all(
    "SELECT tasks_json, started_at, finished_at FROM ai_clip_runs WHERE status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT ?",
    FETCH,
  ).map((r) => {
    const tasks = parseJson(r.tasks_json, []);
    const seconds = Array.isArray(tasks) ? tasks.reduce((sum, t) => sum + (positive(object(t).seconds) ? t.seconds : 0), 0) : 0;
    return sample('clip', between(r.started_at, r.finished_at), r.finished_at, seconds);
  });
}

function paperStills(db) {
  return db.all(
    "SELECT result_json, created_at, updated_at FROM riso_steps WHERE kind = 'stills' AND status IN ('done', 'accepted') ORDER BY updated_at DESC LIMIT ?",
    FETCH,
  ).map((r) => {
    const count = parseJson(r.result_json, null)?.count;
    const run = between(r.created_at, r.updated_at);
    return Number.isInteger(count) && count > 0 && run ? perLine('riso', run / count, r.updated_at) : null;
  });
}

const newest = (found) => Object.freeze(found.filter(Boolean).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-HISTORY_KEEP));

/** { look: samples } for every look: each table is read once (four queries). Face and Text card are instant: no samples. */
export function allSamples(db) {
  const shots = finishedJobs(db, 'shot.render');
  const found = {
    screen: shotsOf(shots, 'screen'),
    '3d': [...shotsOf(shots, '3d'), ...engineRanges(db)],
    clip: [...shotsOf(shots, 'clip'), ...clipRuns(db)],
    riso: paperStills(db),
  };
  return Object.freeze(Object.fromEntries(LOOK_KEYS.map((look) => [look, newest(INSTANT.includes(look) ? [] : found[look])])));
}

/** The finished runs of one look, oldest first (at most HISTORY_KEEP). */
export const lookSamples = (db, look) => (isLook(look) ? allSamples(db)[look] : Object.freeze([]));
