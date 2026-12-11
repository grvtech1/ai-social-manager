// Real screen: a shot.render job captures the page that says the line and keeps a small picture of it (local, no D:, no network
// beyond the page itself). The job is src/jobs/shot-render-job.js; its state is read from the job rows.
import { lookSamples } from '../history.js';
import { availableFrom, enqueueShot, rowsStatus } from './shared.js';
import { renderScreen } from './screen-render.js';

export const screen = Object.freeze({
  look: 'screen',
  makes: true,
  instant: false,
  available: availableFrom('screen'),
  start: (ctx, shot, opts) => {
    const job = enqueueShot(ctx.db, shot, opts);
    return Object.freeze({ runRef: job.id, state: 'queued', job });
  },
  status: (db, shot) => rowsStatus(db, shot),
  samples: (db) => lookSamples(db, 'screen'),
  // What the job runs: -> { from } (the picture's file).
  render: renderScreen,
});
