// What the tests of the finished video share: the jobs of a video, one turn of the worker, and stand-ins for the join and the render that
// file what the real ones file (no FFmpeg). The real run is test/make-video-real-run.test.js.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { editorJoinReady } from '../src/content/editor-source.js';
import { currentVersion } from '../src/content/store.js';
import { claimNext, complete, fail, getJob } from '../src/jobs/queue.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { parseJson } from '../src/core/util.js';
import { fakeRenderAndQc } from './helpers.js';
import { madeAsset } from './joined-clip-helpers.js';

const NONE = { has: () => false, get: async () => null };

/** The jobs of a video, oldest first, without what differs on every run. */
export const jobsOf = (db, contentId) => db.all("SELECT type, status, payload_json, idempotency_key AS key, max_attempts AS tries FROM jobs WHERE json_extract(payload_json, '$.contentId') = ? ORDER BY rowid", contentId)
  .map(({ payload_json: payload, ...job }) => ({ ...job, payload: parseJson(payload, {}) }));
export const kindsOf = (db, contentId) => jobsOf(db, contentId).map((j) => `${j.type} ${j.status}`);

/** The join of his takes as it ends: the clip of this version is on file, then what follows is queued. */
export async function joined({ db, contentId, editorVersionId, takeIds = [] }) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `joined-${editorVersionId}.mp4`);
  fs.writeFileSync(file, 'made up');
  const segments = takeIds.map((takeId) => ({ sceneId: 'hook', takeId, in: 0, out: 1 }));
  const id = madeAsset(db, contentId, `ast_join_${editorVersionId}`, 'presenter_video', { file, meta: { editorVersionId, joinedFrom: { engine: 'points', segments } } });
  return { assetId: id, job: editorJoinReady(db, contentId, editorVersionId, id) };
}

/** The app's own handlers with those stand-ins. `over`: { _join, _renderContent, secrets, settings }. */
export function handlersFor({ db, settings }, { secrets = NONE, ...over } = {}) {
  const rendered = async ({ contentId }) => fakeRenderAndQc(db, contentId, currentVersion(db, contentId).id);
  return createHandlers({ db, secrets, getSettings: () => settings, _join: joined, _renderContent: rendered, ...over });
}

/** One turn of the worker: the next job runs and is closed as the worker closes it. */
export async function runNext(db, handlers) {
  const job = claimNext(db, 'test', 60_000);
  if (!job) return null;
  try {
    complete(db, job.id, (await handlers[job.type](job.payload, { job, log: () => {}, heartbeat: () => {} })) ?? null);
  } catch (error) {
    fail(db, job.id, error);
  }
  return getJob(db, job.id);
}
