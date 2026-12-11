// Text card: ready at once, no job. The page draws the card from the words of the line, so there is nothing to make or keep.
import { availableFrom, readyStatus } from './shared.js';

export const text = Object.freeze({
  look: 'text',
  makes: true,
  instant: true,
  available: availableFrom('text'),
  start: () => Object.freeze({ runRef: null, state: 'ready', job: null }),
  status: () => readyStatus(),
  samples: () => Object.freeze([]),
});
