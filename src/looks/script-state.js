// The state of a video's script as the Script screen reads it: { state, error, jobId }, a new frozen object.
//   recording  made from his recording (the screen sends him to Edit)
//   writing    a script job is queued, running or waiting (quota, network)
//   failed     the newest script job failed, and no script was made after it (the error is one plain sentence)
//   ready      there is a script
//   none       no script yet, nothing running
import { isRecordingOrigin } from '../content/recording-origin.js';

const GENERIC = 'The script could not be written. Try again.';
const ERROR_MAX = 200;
const ACTIVE = ['queued', 'running', 'paused'];
const JOB = "type = 'content.script' AND json_extract(payload_json, '$.contentId') = ?";

/**
 * One plain sentence from a job's saved error: its first real line, without stack frames, file paths or an "Error:" prefix;
 * the generic sentence when nothing readable is left. The detail stays in the job's own record.
 */
export function plainError(raw) {
  const line = String(raw ?? '').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^at\s/.test(l)) ?? '';
  const cleaned = line
    .replace(/(?:file:\/\/)?\/?[A-Za-z]:[\\/][^\s'"),]*/g, '')
    .replace(/(?:^|\s)(?:\/[\w.@~-]+){2,}(?::\d+)*/g, ' ')
    .replace(/^\w*Error:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[\p{L}]{3}/u.test(cleaned) || /\.m?js\b/.test(cleaned)) return GENERIC;
  return [...cleaned].slice(0, ERROR_MAX).join('');
}

/** `version` = the current version of the video (with its package) or null. */
export function scriptState(db, contentId, version) {
  const done = (state, error = null, jobId = null) => Object.freeze({ state, error, jobId });
  if (version && isRecordingOrigin(version.package)) return done('recording');
  const active = db.get(`SELECT id FROM jobs WHERE ${JOB} AND status IN (${ACTIVE.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 1`, contentId, ...ACTIVE);
  if (active) return done('writing', null, active.id);
  const newest = db.get(`SELECT status, last_error, created_at FROM jobs WHERE ${JOB} ORDER BY created_at DESC LIMIT 1`, contentId);
  if (newest?.status === 'failed' && (!version || newest.created_at > version.created_at)) return done('failed', plainError(newest.last_error));
  return done(version ? 'ready' : 'none');
}
