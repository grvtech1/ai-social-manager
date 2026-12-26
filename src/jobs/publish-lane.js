// A reserved lane for publishing (W0.4 F1). One worker runs one job at a time, so on 12 Nov a 44 min script job kept three
// due posts waiting past their grace and they were missed. The lane is a second worker that takes only these job types; the
// main worker never takes them. Publishes still run one at a time with each other (one lane), so upload spacing and the
// "one post of a video per platform" hold keep working.
// A third, small worker does the same for the short jobs a person is waiting for: replies, keyword DMs and picture posts
// waited behind a render (up to 150 min). It is not the publish lane: a DM run waits between messages and would hold a
// planned video. One job at a time, so picture posts and DMs never run beside each other.
import { createWorker } from './worker.js';

export const PUBLISH_LANE_TYPES = Object.freeze(['publish.post', 'publish.verify', 'publish.reconcile']);
export const SIDE_LANE_TYPES = Object.freeze(['community.send_reply', 'community.keyword_dm', 'imagepost.publish', 'imagepost.publish_facebook']);

/** The same surface as one worker (start, stop, status, liveJobIds, requestCancel), made of the main worker and the two lanes. */
export function createWorkerWithPublishLane(options) {
  const main = createWorker({ ...options, excludeTypes: [...PUBLISH_LANE_TYPES, ...SIDE_LANE_TYPES] });
  const lane = createWorker({ ...options, types: PUBLISH_LANE_TYPES });
  const side = createWorker({ ...options, types: SIDE_LANE_TYPES });
  const all = [main, lane, side];
  return {
    workerId: main.workerId,
    liveJobIds: () => all.flatMap((w) => w.liveJobIds()),
    requestCancel: (jobId) => all.some((w) => w.requestCancel(jobId)),
    start() { for (const w of all) w.start(); },
    async stop(timeoutMs) { await Promise.all(all.map((w) => w.stop(timeoutMs))); },
    status: () => ({ ...main.status(), lane: lane.status(), side: side.status() }),
  };
}
