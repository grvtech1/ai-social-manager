// The state of each shot on the Make screen, read from the job rows (never from a new table), and the heavy-work queue.
// A shot belongs to a line, its look and the words of the line: a job made for other words or another look is ignored,
// because a rewrite reuses line ids. Reads only. Until the shot makers land (D3 to D7) the only rows are `shot.render` jobs.
//   heavyQueue(db)                       -> frozen [{ id, type, status, contentId, lineId }]: running first, then the queue in the worker's order
//   shotsOf(db, { contentId, versionId, lines, queue, minutesFor, hasPicture? }) -> frozen [{ lineId, look, state, progress, minutesLeft, position, ahead, previewUrl, seconds, error }]
// `lines` = [{ lineId, look, frame, textHash }]; `minutesFor(look, lineId)` = the history minutes of a shot, or null.
// `versionId` = the script version now: a job made for another version is ignored (its picture went with that version).
// `hasPicture(lineId, look)` = the file of a made shot can still be opened; without it a finished job is "ready", with it a
// shot whose file is gone says 'gone' (the screen shows "Preview is gone" and a Fix).
import { parseJson } from '../core/util.js';
import { redactString } from '../core/logger.js';
import { stripAbsPaths } from '../core/strip-paths.js';

const RECENT_SHOT_JOBS = 300;
const QUEUE_MAX = 200;
const ERROR_MAX = 160;
const GENERIC = 'This shot could not be made.';
export const FIX = 'Try again, or choose another look for this shot.';
// What reads as a bug of the app, not as a reason he can act on.
const INTERNAL = /Cannot read propert|\(reading |is not (?:a function|defined|iterable|a constructor)|Unexpected token|\bundefined\b|\bis null\b|\[REDACTED\]/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

const STATE_OF = Object.freeze({ queued: 'queued', paused: 'paused', running: 'making', succeeded: 'ready', failed: 'failed' });

const payloadOf = (row) => {
  const p = parseJson(row.payload_json, null);
  return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
};

/**
 * The queue of the one worker: the job running now first, then every job it may take now, of ANY kind (a render, a transcription
 * or a post that comes first holds the worker as much as a shot does), in the order claimNext (queue.js) takes them: priority,
 * then the time it may run, then age, then id. A job that may not run yet is not ahead of anyone. A paused job (it waits for
 * D: or the disk) is not in the queue: it holds no place and is not "ahead" of anyone; its shot says 'paused'.
 */
export function heavyQueue(db, now = new Date()) {
  const rows = db.all(
    `SELECT id, type, status,
       CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.contentId') END AS content_id,
       CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.lineId') END AS line_id
     FROM jobs WHERE status = 'running' OR (status = 'queued' AND run_after <= ?)
     ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, priority DESC, run_after ASC, created_at ASC, rowid ASC LIMIT ?`,
    now.toISOString(), QUEUE_MAX,
  );
  return Object.freeze(rows.map((r) => Object.freeze({
    id: r.id, type: r.type, status: r.status,
    contentId: typeof r.content_id === 'string' ? r.content_id : '',
    lineId: typeof r.line_id === 'string' ? r.line_id : null,
  })));
}

export const queueCounts = (queue) => Object.freeze({ running: queue.filter((j) => j.status === 'running').length, waiting: queue.filter((j) => j.status !== 'running').length });

/** One plain sentence from a job's saved error: its first real line, no paths, no keys; a generic one for what reads as a bug. */
export function plainFailure(raw) {
  const line = String(raw ?? '').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^at\s/.test(l)) ?? '';
  const text = stripAbsPaths(redactString(line)).replace(CONTROL, ' ').replace(/^\w*Error:\s*/, '').replace(/\s+/g, ' ').trim();
  return !/[\p{L}]{3}/u.test(text) || INTERNAL.test(text) ? GENERIC : [...text].slice(0, ERROR_MAX).join('');
}

/** The newest job of this video for each line, only when it is for the line's current look and words. */
function jobsByLine(db, contentId, lines, versionId) {
  const want = new Map(lines.map((l) => [l.lineId, l]));
  const out = new Map();
  for (const row of db.all("SELECT id, status, payload_json, result_json, last_error FROM jobs WHERE type = 'shot.render' ORDER BY created_at DESC, id DESC LIMIT ?", RECENT_SHOT_JOBS)) {
    const p = payloadOf(row);
    const line = want.get(p.lineId);
    if (p.contentId !== contentId || !line || out.has(p.lineId) || !Object.hasOwn(STATE_OF, row.status)) continue;
    if (p.versionId !== versionId) continue; // made for an older script: its picture is gone with it
    if (p.look === line.look && p.textHash === line.textHash) out.set(p.lineId, row);
  }
  return out;
}

export const previewRoute = (contentId, lineId, look) => `/api/content/${encodeURIComponent(contentId)}/shots/${encodeURIComponent(lineId)}/preview?look=${look}`;

/** A look with no job to wait for is ready only where the app really has the picture: the card drawn from the line, a real take, a captured page. */
function instantShot(line) {
  const { look, frame } = line;
  if (look === 'text') return { state: 'ready', previewUrl: null };
  if (look === 'face' && frame?.kind === 'take' && frame.real) return { state: 'ready', previewUrl: frame.url };
  if (look === 'screen' && frame?.kind === 'page' && frame.real) return { state: 'ready', previewUrl: frame.url };
  return { state: 'none', previewUrl: null };
}

/** A job in front of a shot: this video's own jobs say which line; another video's is only "a job" (its ids stay out of the answer). */
export const aheadOf = (job, contentId) => (job.contentId === contentId
  ? { type: job.type, contentId: job.contentId, lineId: job.lineId }
  : { type: job.type, contentId: '', lineId: null });

export const GONE = Object.freeze({ message: 'The picture of this shot is gone.', fix: 'Make this shot again.' });

/** A finished job is "ready" only while its picture can still be opened (`hasPicture(lineId, look)`, when the caller can check it). */
function fromJob(row, { contentId, line, queue, minutesFor, hasPicture }) {
  if (row.status === 'succeeded' && hasPicture && !hasPicture(line.lineId, line.look)) {
    return { state: 'gone', previewUrl: null, seconds: null, position: null, ahead: [], minutesLeft: null, error: GONE };
  }
  const state = STATE_OF[row.status];
  const result = parseJson(row.result_json, null);
  const at = queue.findIndex((j) => j.id === row.id);
  const waiting = state === 'queued' || state === 'making';
  const seconds = typeof result?.seconds === 'number' && result.seconds > 0 ? result.seconds : null;
  return {
    state,
    previewUrl: state === 'ready' ? previewRoute(contentId, line.lineId, line.look) : null,
    seconds: state === 'ready' ? seconds : null,
    position: waiting && at >= 0 ? at + 1 : null,
    ahead: waiting && at >= 0 ? queue.slice(0, at).map((job) => aheadOf(job, contentId)) : [],
    minutesLeft: state === 'making' ? minutesFor(line.look, line.lineId) : null,
    error: state === 'failed' ? Object.freeze({ message: plainFailure(row.last_error), fix: FIX }) : null,
  };
}

export function shotsOf(db, { contentId, versionId, lines, queue, minutesFor, hasPicture }) {
  if (versionId === null) return Object.freeze([]); // no script yet: no shots
  if (typeof versionId !== 'string' || !versionId) throw new TypeError('shotsOf needs versionId (the script version now, or null)');
  const made = jobsByLine(db, contentId, lines.filter((l) => l.look), versionId);
  return Object.freeze(lines.filter((l) => l.look).map((line) => {
    const row = made.get(line.lineId);
    const base = { lineId: line.lineId, look: line.look, progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null };
    const shot = row ? fromJob(row, { contentId, line, queue, minutesFor, hasPicture }) : instantShot(line);
    return Object.freeze({ ...base, ...shot, ahead: Object.freeze(shot.ahead?.map((a) => Object.freeze(a)) ?? []) });
  }));
}
