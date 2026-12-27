// The jobs that make the video of a version, each queued in one place. `full`: he asked for the finished video ("Next: Check", "Make the
// video"). A join then says so in its payload and the finished video follows it; without it the older look's quick copy follows, as before.
import { enqueue } from '../jobs/queue.js';
import { parseJson } from '../core/util.js';

const asked = (full) => (full ? { make: 'full' } : {});
// A press after something failed is a new try. While one waits or runs, its key gives that one.
const again = (full) => (full ? { allowRepeat: true } : {});

export const joinKey = (versionId) => `editor-join:${versionId}`;
export const voiceKey = (versionId) => `voice-picks:${versionId}`;

export const queueTakesJoin = (db, contentId, versionId, full) => enqueue(db, { type: 'takes.join', payload: { contentId, editorVersionId: versionId, ...asked(full) }, idempotencyKey: joinKey(versionId), maxAttempts: 1, ...again(full) });

export const queueVoiceJoin = (db, contentId, versionId, full) => enqueue(db, { type: 'voice.candidates.join', payload: { contentId, ...asked(full) }, idempotencyKey: voiceKey(versionId), maxAttempts: 2, ...again(full) });

/** The finished video, its checks after it; or the quick copy. */
export const queuePicture = (db, contentId, versionId, full, copyKey = `editor-preview:${versionId}`) => enqueue(db, full
  ? { type: 'content.render', payload: { contentId, chain: true }, idempotencyKey: `render:${versionId}`, maxAttempts: 2, allowRepeat: true }
  : { type: 'content.preview', payload: { contentId }, idempotencyKey: copyKey, maxAttempts: 1 });

/** Does the finished video follow this join? Asked when the join ends, so a press while it ran counts too (askFull). */
export const fullFollows = (db, key) => parseJson(db.get('SELECT payload_json FROM jobs WHERE idempotency_key = ?', key)?.payload_json, {}).make === 'full';
export const askFull = (db, jobId) => db.run("UPDATE jobs SET payload_json = json_set(payload_json, '$.make', 'full') WHERE id = ?", jobId);
