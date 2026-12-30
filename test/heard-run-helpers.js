// The next hearing (takes.transcribe) of the queue as the worker runs it, with a stand-in for the hearing and a network that only counts
// (test/words-permission-disclosed.test.js, words-permission-nothing-new.test.js).
import assert from 'node:assert/strict';
import { FIRST, KEYS, SECOND, busy, sentBy } from './words-permission-helpers.js';
import { QUIET, hearing } from './heard-here-helpers.js';
import { UPLOAD_SETTLE_MS } from '../src/content/recording-route.js';
import { transcribeTakes } from '../src/content/takes-job.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { claimNext, complete, fail } from '../src/jobs/queue.js';

const HEAR = 'takes.transcribe';
export const SAID = { '0.mp4': FIRST.words, '1.mp4': SECOND.words };
/** The next hearing of the queue, as the worker runs it. `heard`: the files the stand-in listened to. */
export async function runNext(t, v, { said = SAID, answer = busy, meanwhile = () => {}, ...ears } = {}) {
  const claimed = claimNext(v.db, 'worker', 60_000, new Date(Date.now() + 10 * UPLOAD_SETTLE_MS), { types: [HEAR] });
  assert.ok(claimed, 'a hearing waits');
  const seen = [];
  const listen = hearing(said, seen);
  const hear = async (args) => { const got = await listen(args); await meanwhile(); return got; };
  const handlers = createHandlers({ db: v.db, secrets: v.secrets ?? KEYS, getSettings: () => v.settings, _transcribe: (args) => transcribeTakes({ ...args, measure: QUIET, localReady: () => true, hear, ...ears }) });
  const ran = await sentBy(t, () => handlers[HEAR](claimed.payload, { log: () => {}, heartbeat: () => {}, signal: null, job: claimed }), answer);
  if (ran.error) fail(v.db, claimed.id, ran.error); else complete(v.db, claimed.id, ran.result);
  return { ...ran, id: claimed.id, heard: seen.map((s) => s.name) };
}
