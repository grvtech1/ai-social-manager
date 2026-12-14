// A reserved lane for publishing (W0.4 F1). One worker runs one job at a time, so on 12 Nov a 44 min script job kept three
// due posts waiting past their grace and they were missed. The lane is a second worker that takes only these job types; the
// main worker never takes them. Publishes still run one at a time with each other (one lane), so upload spacing and the
// "one post of a video per platform" hold keep working.
import { createWorker } from './worker.js';

export const PUBLISH_LANE_TYPES = Object.freeze(['publish.post', 'publish.verify', 'publish.reconcile']);

/** The same surface as one worker (start, stop, status, liveJobIds, requestCancel), made of the main worker and the lane. */
export function createWorkerWithPublishLane(options) {
  const main = createWorker({ ...options, excludeTypes: PUBLISH_LANE_TYPES });
  const lane = createWorker({ ...options, types: PUBLISH_LANE_TYPES });
  return {
    workerId: main.workerId,
    liveJobIds: () => [...main.liveJobIds(), ...lane.liveJobIds()],
    requestCancel: (jobId) => main.requestCancel(jobId) || lane.requestCancel(jobId),
    start() { main.start(); lane.start(); },
    async stop(timeoutMs) { await Promise.all([main.stop(timeoutMs), lane.stop(timeoutMs)]); },
    status: () => ({ ...main.status(), lane: lane.status() }),
  };
}
