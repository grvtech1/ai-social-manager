// The shot makers (P1D D3): one adapter for each look of the catalog.
//   adapter = { look, makes, available(ctx), start(ctx, shot, opts?) -> { runRef, state, job }, status(db, shot), samples(db) }
//   shot    = { contentId, versionId, lineId, look, textHash }
//   status  -> frozen { state: 'none'|'queued'|'making'|'paused'|'ready'|'failed', progress, position, ahead, previewUrl, seconds, error: { message, fix } | null }
// Your face and Text card are instant (no job). Real screen is a shot.render job. AI clip is a preview run of ai-clips.js (D5).
// Paper drawing is one riso run for the whole video (its state is the riso stills step). 3D has no maker yet (D7): it says
// "cannot be made on this screen yet" and makes nothing. availability.js SHOT_ADAPTERS lists `makes` looks.
import { LOOK_KEYS } from './catalog.js';
import { face } from './adapters/face.js';
import { text } from './adapters/text.js';
import { screen } from './adapters/screen.js';
import { clip } from './adapters/clip.js';
import { riso } from './adapters/riso.js';
import { checkedShot, notYet } from './adapters/shared.js';

export const ADAPTERS = Object.freeze({ face, text, screen, clip, riso, '3d': notYet('3d') });

export const adapterFor = (look) => (typeof look === 'string' && Object.hasOwn(ADAPTERS, look) ? ADAPTERS[look] : null);

/** The looks that have a shot maker today. */
export const makesNow = () => Object.freeze(LOOK_KEYS.filter((key) => ADAPTERS[key].makes));

/** Starts a shot: instant looks answer ready, a heavy one queues a job. 422 for a value that is not a shot. */
export function startShot(ctx, shot, opts = {}) {
  const checked = checkedShot(shot);
  return adapterFor(checked.look).start(ctx, checked, opts);
}

export function shotStatus(db, shot) {
  const checked = checkedShot(shot);
  return adapterFor(checked.look).status(db, checked);
}
