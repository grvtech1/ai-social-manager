// A run that a picture-plan approval may be waiting for has ended (a voice run or an AI clips run, made, failed or cancelled):
// the video's approval goes on, or says it failed (src/content/approval-step.js, run by the fullai.next job).
import { enqueue } from './queue.js';

/** `kind`: 'voice' | 'clips'. One job per run and outcome, so a run that ends twice goes on once. */
export function runBack(db, { contentId, kind, runId, ok }) {
  enqueue(db, {
    type: 'fullai.next',
    payload: { contentId, step: kind === 'voice' ? 'voice_done' : 'clips_back', runId, ok },
    idempotencyKey: `fullai.next:${kind}:${runId}:${ok ? 'ok' : 'failed'}`,
    maxAttempts: 3,
  });
}

const FINAL = new Set(['done', 'failed', 'cancelled']);

/** Every write of a run's status goes through here: a run that reaches a final status tells the approval that may wait for it. */
export function endedRun(db, table, kind, id, status) {
  if (!FINAL.has(status)) return;
  const row = db.get(`SELECT content_id FROM ${table} WHERE id = ?`, id);
  if (row) runBack(db, { contentId: row.content_id, kind, runId: id, ok: status === 'done' });
}

/**
 * True when the video is not to be made from a run that has just filed its clips (`ownRunId`): his approval waits for that run (it
 * makes the video when it is back), or for another run that is still going (a voice, other clips): a run made by hand must not start it meanwhile.
 */
export function approvalWaits(db, pkg, ownRunId) {
  const w = pkg.storyboard?.waiting;
  if (!w || w.failed) return false;
  if (w.runId === ownRunId) return true;
  const table = w.kind === 'voice' ? 'voice_runs' : 'ai_clip_runs';
  return Boolean(db.get(`SELECT id FROM ${table} WHERE id = ? AND status NOT IN ('done', 'failed', 'cancelled')`, w.runId));
}
