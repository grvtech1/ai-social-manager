// Your face: ready at once, no job. The picture is a frame of his take (/api/takes/:id/frame) found by the read model (frames.js);
// a remake of it only says "ready".
import { availableFrom, readyStatus } from './shared.js';

export const face = Object.freeze({
  look: 'face',
  makes: true,
  instant: true,
  available: availableFrom('face'),
  start: () => Object.freeze({ runRef: null, state: 'ready', job: null }),
  status: () => readyStatus(),
  samples: () => Object.freeze([]),
});
