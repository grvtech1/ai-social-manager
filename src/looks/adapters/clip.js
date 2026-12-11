// AI clip: a PREVIEW run on the Kaggle account chosen for AI clips (src/cloud/ai-clips.js). The run makes the clip and keeps it; it
// attaches nothing (the clip goes into the video with Next: Post). The state of a shot is the newest ai_clip_runs row of its line
// (src/looks/clip-rows.js). One run per video at a time and a Kaggle sign-in are checked by queueAiClips; no account is ever switched.
import { queueAiClips } from '../../cloud/ai-clips.js';
import { clipRowState } from '../clip-rows.js';
import { lookSamples } from '../history.js';
import { availableFrom, status } from './shared.js';

export const clip = Object.freeze({
  look: 'clip',
  makes: true,
  instant: false,
  available: availableFrom('clip'),
  start: (ctx, shot) => {
    const run = queueAiClips(ctx.db, ctx.settings, ctx.secrets, shot.contentId, [{ sceneId: shot.lineId }], { preview: true });
    return Object.freeze({ runRef: run.id, state: 'queued', job: Object.freeze({ id: run.id, status: run.status }) });
  },
  status: (db, shot) => {
    const { state, seconds, error } = clipRowState(db, shot);
    return status({ state, seconds, error });
  },
  samples: (db) => lookSamples(db, 'clip'),
});
