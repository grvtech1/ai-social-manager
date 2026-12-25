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
