// What the app does now to make the video of the version a video has: the one place that knows. Read only. make-video.js asks it before it
// starts anything.
import { parseJson } from '../core/util.js';

/** The jobs that make a video, each with its step. */
const STEP_OF = Object.freeze({ 'takes.join': 'join', 'voice.candidates.join': 'voice', 'content.render': 'video', 'content.qc': 'check' });
const KINDS = Object.keys(STEP_OF).map((type) => `'${type}'`).join(',');

/** A join names its version. Any other job makes the version he has when it starts, so one that started before this version was saved is not its own. */
const isOf = (job, version) => (job.payload.editorVersionId
  ? job.payload.editorVersionId === version.id
  : job.status !== 'running' || job.started_at >= version.created_at);

/** The jobs that wait or run for this version, in the order they were asked: the job rows, each with its payload and step. */
export function activeJobs(db, version) {
  return db.all(`SELECT * FROM jobs WHERE status IN ('queued', 'running', 'paused') AND type IN (${KINDS}) AND json_extract(payload_json, '$.contentId') = ? ORDER BY rowid`, version.content_id)
    .map(({ payload_json: payload, ...job }) => ({ ...job, payload: parseJson(payload, {}), step: STEP_OF[job.type] }))
    .filter((job) => isOf(job, version));
}

/** The cloud batch that makes this version, or null. Its jobs name only the batch; once it was sent it names the version it was sent with. */
export function cloudBatch(db, version) {
  const holds = (batch) => parseJson(batch.content_ids_json, []).includes(version.content_id)
    && [undefined, version.id].includes(parseJson(batch.sent_json, []).find((s) => s.contentId === version.content_id)?.versionId);
  return db.all("SELECT * FROM cloud_batches WHERE status NOT IN ('done', 'failed') ORDER BY rowid DESC").find(holds) ?? null;
}
