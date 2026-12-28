// "About how long" for the steps of a finished video, only from this laptop's own finished runs: the middle value of the last five of the same kind, as
// seconds of work for each second of video, times the length of this video. No finished run of a kind: null, and the page says that it cannot say.
import { LINES_ENGINE } from './story-plan.js';
import { measuredPace, scriptEstimate } from './pace.js';

const RUNS = 5;
const RENDER = "JOIN renders r ON r.id = json_extract(j.result_json, '$.renderId')";
// Each step's job, and where the length of the video it worked on stands. A render that took the same file again made nothing: it does not count.
const RUN_OF = Object.freeze({
  join: { job: 'takes.join', length: "json_extract(j.result_json, '$.seconds')", from: '' },
  voice: { job: 'voice.candidates.join', length: 'r.duration_s', from: "JOIN renders r ON r.version_id = json_extract(j.result_json, '$.versionId') AND r.status = 'succeeded'" },
  video: { job: 'content.render', length: "CASE WHEN json_extract(j.result_json, '$.reused') THEN NULL ELSE r.duration_s END", from: RENDER },
  check: { job: 'content.qc', length: 'r.duration_s', from: "JOIN qc_reports q ON q.id = json_extract(j.result_json, '$.qcId') JOIN renders r ON r.id = q.render_id" },
});

function middle(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const half = sorted.length / 2;
  return (sorted[Math.ceil(half) - 1] + sorted[Math.floor(half)]) / 2;
}

/** Seconds that `step` takes for a video of `length` seconds, or null when nothing here can tell. */
export function aboutSeconds(db, step, length) {
  const { job, length: long, from } = RUN_OF[step];
  const runs = db.all(`SELECT (julianday(j.finished_at) - julianday(j.started_at)) * 86400 / ${long} AS each FROM jobs j ${from}
    WHERE j.type = ? AND j.status = 'succeeded' AND ${long} > 0 AND j.finished_at > j.started_at ORDER BY j.finished_at DESC LIMIT ${RUNS}`, job);
  return length > 0 && runs.length ? Math.max(1, Math.round(middle(runs.map((r) => r.each)) * length)) : null;
}

const total = (list, secondsOf) => list.reduce((sum, x) => sum + secondsOf(x), 0);
const span = (x) => Math.max(0, x.end - x.start);

/** What he kept of his takes, at his pace: the lines, or the points of an older plan. */
function keptSeconds(plan, settings) {
  const kept = plan.engine === LINES_ENGINE ? (plan.lines ?? []).filter((l) => l.status === 'kept') : (plan.points ?? []).filter((p) => p.takeId);
  return total(kept, span) / (plan.speed ?? settings.aiEdit?.speed ?? 1);
}

/** About how long this version is, only to say how long the work on it takes: what he kept, else its words at his pace. No screen shows it as a length. */
export const roughSeconds = (db, settings, pkg) => Math.round((pkg.takePlan ? keptSeconds(pkg.takePlan, settings) : 0) || scriptEstimate(pkg, settings, measuredPace(db)).seconds) || null;

/**
 * How long this version is, in whole seconds: its file (`render`), else what its takes make (`clock`: video-clock.js), else about.
 * A video cut line by line with no clock has no length: any other number would be a wrong one.
 */
export function videoSeconds(db, settings, pkg, { render = null, clock = null } = {}) {
  const seconds = render?.duration_s || clock?.seconds;
  if (seconds) return Math.round(seconds);
  return pkg.takePlan?.engine === LINES_ENGINE ? null : roughSeconds(db, settings, pkg);
}
