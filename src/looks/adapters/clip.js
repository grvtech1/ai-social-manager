// AI clip: a PREVIEW run on the Kaggle account chosen for AI clips (src/cloud/ai-clips.js). The run makes the clip and keeps it; it
// attaches nothing (the clip goes into the video with Next: Check). The state of a shot is the newest ai_clip_runs row of its line
// (src/looks/clip-rows.js). One run per video at a time and a Kaggle sign-in are checked by queueAiClips; no account is ever switched.
import { queueAiClips } from '../../cloud/ai-clips.js';
import { AppError } from '../../core/errors.js';
import { clipRowState, clipRunActive } from '../clip-rows.js';
import { lookSamples } from '../history.js';
import { availableFrom, status } from './shared.js';
import { refuseWhileApproved } from '../../content/approval-step.js';

const ONE_AT_A_TIME = 'One AI clip is made at a time for this video. It starts when the one being made is done.';

export const clip = Object.freeze({
  look: 'clip',
  makes: true,
  instant: false,
  available: availableFrom('clip'),
  // opts.written = what the clip shows, as he wrote it on the Make screen; without it the shot written with the script is used.
  start: (ctx, shot, opts = {}) => {
    refuseWhileApproved(ctx.db, shot.contentId);
    if (clipRunActive(ctx.db, shot.contentId)) throw new AppError('clip_run_active', ONE_AT_A_TIME, { status: 409, hint: 'Wait for the clip being made, then make this one.' });
    const point = { sceneId: shot.lineId, ...(typeof opts.written === 'string' && opts.written.trim() ? { shot: opts.written } : {}) };
    const run = queueAiClips(ctx.db, ctx.settings, ctx.secrets, shot.contentId, [point], { preview: true });
    return Object.freeze({ runRef: run.id, state: 'queued', job: Object.freeze({ id: run.id, status: run.status }) });
  },
  status: (db, shot) => {
    const { state, seconds, error, previewUrl } = clipRowState(db, shot);
    return status({ state, seconds, error, previewUrl });
  },
  samples: (db) => lookSamples(db, 'clip'),
});
