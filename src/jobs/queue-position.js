// Where one job stands in the one worker's queue (P1D D3): the running job first, then every job the worker may take now, of any
// kind and in the order claimNext takes them (heavyQueue of src/looks/shot-rows.js, so the Make screen and the remake answer
// always agree). A job that is paused (it waits for D: or the disk) holds no place; another video's job is only "a job": its ids
// stay out of the answer.
//   queuePosition(db, jobId) -> frozen { position: 1.. | null, ahead: [{ type, contentId, lineId }] }
import { heavyQueue } from '../looks/shot-rows.js';

const NOWHERE = Object.freeze({ position: null, ahead: Object.freeze([]) });

const aheadOf = (job, contentId) => Object.freeze(job.contentId && job.contentId === contentId
  ? { type: job.type, contentId: job.contentId, lineId: job.lineId }
  : { type: job.type, contentId: '', lineId: null });

export function queuePosition(db, jobId) {
  if (typeof jobId !== 'string' || !jobId) return NOWHERE;
  const queue = heavyQueue(db);
  const at = queue.findIndex((job) => job.id === jobId);
  if (at < 0) return NOWHERE;
  const own = queue[at].contentId;
  return Object.freeze({ position: at + 1, ahead: Object.freeze(queue.slice(0, at).map((job) => aheadOf(job, own))) });
}
