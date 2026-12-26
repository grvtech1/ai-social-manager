// Reading for the paper reel desk: the switch, the reel, its jobs, the video's script, the takes and how far a render is.
import { nextStep, reelFacts } from './step.model.js';

export const plainError = (err) => [err?.message, err?.hint].filter(Boolean).join(' ') || String(err);

/** The settings' switch; false = every riso call would be refused. Throws only when the settings cannot be read. */
export async function readSwitch(calls) {
  const { settings } = await calls.settings();
  return Object.freeze({ on: settings?.risoReels?.enabled === true, seeds: settings?.risoReels?.defaultSeeds?.length ?? 8 });
}

const PROGRESS = /progress (\d+)\/(\d+)\s*$/;

/** The newest "progress 40/900" line of the render job, or null. */
async function progressOf(calls, jobId) {
  if (!jobId) return null;
  const { events } = await calls.job(jobId).catch(() => ({ events: [] }));
  const found = [...(events ?? [])].reverse().map((e) => PROGRESS.exec(e.message ?? '')).find(Boolean);
  return found ? Object.freeze({ done: Number(found[1]), total: Number(found[2]) }) : null;
}

/** read(previous) -> the fresh answers. The script and the takes are read again only when what they belong to changed. */
export function createDeskReader(calls, id) {
  return async function read(previous) {
    const [detail, jobs] = await Promise.all([calls.episode(id), calls.jobs()]);
    const facts = reelFacts(detail, jobs);
    const contentId = detail.video?.contentId ?? detail.episode.content_id ?? null;
    // Status is only a help for the slips: a reel is shown without it.
    const status = previous.status ?? await calls.status().catch(() => null);
    const video = previous.video && previous.video.item?.id === contentId ? previous.video
      : contentId ? await calls.video(contentId).catch(() => null) : null;
    const pickId = facts.pickNow && ['done', 'accepted'].includes(facts.pickNow.status) ? facts.pickNow.id : null;
    const takes = !pickId ? null : previous.pickId === pickId && previous.takes ? previous.takes
      : await calls.takes(pickId).then((a) => a.takes, () => null);
    const next = nextStep(detail, jobs);
    const progress = next.progress ? await progressOf(calls, next.jobId ?? detail.steps.find((s) => s.id === next.stepId)?.job_id) : null;
    return Object.freeze({ detail, jobs, status, video, pickId, takes, progress });
  };
}
