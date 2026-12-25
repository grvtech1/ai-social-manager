// What approving does about AI clips, in one place: the storyboard answer says it and onStoryboardApproved does it, so the
// words on the plan and the action can never differ.
//   busy    a clip run (preview or real) is still going: nothing starts, the video follows when it is back
//   render  a finished real run made clips for THIS script: the video is made with what is there (`without` points have none)
//   ask     points may take a clip and none was made for this script: approving asks for them (also after a failed, cancelled or preview run)
//   none    nothing to ask for and no clips made
import { aiClipChoices, clipRuns } from '../cloud/ai-clips.js';
const ACTIVE = new Set(['queued', 'uploading', 'processing', 'running', 'importing']);

const isPreview = (run) => run.tasks.some((t) => t?.preview === true);

export function clipPlan(db, settings, contentId, pkg) {
  const points = aiClipChoices(db, settings, contentId).points.filter((p) => p.suggested && !p.blocked);
  const runs = clipRuns(db, contentId);
  if (runs.some((r) => ACTIVE.has(r.status))) return { mode: 'busy', list: points, points: points.length, askedBefore: true };
  const clipped = new Set(pkg.scenes.filter((s) => s.broll?.kind === 'ai').map((s) => s.id));
  const made = runs.some((r) => r.status === 'done' && !isPreview(r) && r.tasks.some((t) => clipped.has(t?.sceneId)));
  if (made) return { mode: 'render', list: points, points: points.length, without: points.length, askedBefore: true };
  return { mode: points.length ? 'ask' : 'none', list: points, points: points.length, askedBefore: runs.length > 0 };
}
