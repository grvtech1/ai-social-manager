// What every shot maker (adapter) shares (P1D D3): the shot as a checked value, the answer "can this look be made", the state of a
// shot read from the job rows (src/looks/shot-rows.js, so the screen and the remake answer say the same), and the one place that
// queues a shot job. Everything returns new frozen objects.
import { AppError, invalid } from '../../core/errors.js';
import { enqueue } from '../../jobs/queue.js';
import { isLook } from '../catalog.js';
import { lookSamples } from '../history.js';
import { pictureCheck, previewsRoot } from '../preview-files.js';
import { heavyQueue, shotsOf } from '../shot-rows.js';

const ID = /^[\w-]{1,80}$/;
const HASH = /^[\w-]{1,128}$/;
export const SHOT_JOB = 'shot.render';
const NOT_KNOWN = Object.freeze({ available: false, reason: 'This look is not known.', fix: 'Choose one of the looks in the list.' });

/** `shot` = { contentId, versionId, lineId, look, textHash } as a new frozen object; 422 when it is not one. */
export function checkedShot(shot) {
  const s = shot && typeof shot === 'object' ? shot : {};
  const ok = [s.contentId, s.versionId, s.lineId].every((v) => typeof v === 'string' && ID.test(v)) && typeof s.textHash === 'string' && HASH.test(s.textHash) && isLook(s.look);
  if (!ok) throw invalid('That shot cannot be made.');
  return Object.freeze({ contentId: s.contentId, versionId: s.versionId, lineId: s.lineId, look: s.look, textHash: s.textHash });
}

/** ctx.availability = looksAvailability's answer: { [look]: { available: true | false | null, reason, fix } }. */
export const availableFrom = (look) => (ctx) => {
  const entry = ctx?.availability?.[look];
  if (!entry || typeof entry !== 'object') return NOT_KNOWN;
  return Object.freeze({ available: entry.available === true ? true : entry.available === null ? null : false, reason: String(entry.reason ?? ''), fix: String(entry.fix ?? '') });
};

export const status = (over = {}) => Object.freeze({ state: 'none', progress: null, position: null, ahead: Object.freeze([]), previewUrl: null, seconds: null, error: null, ...over });

/** A look with nothing to wait for: it is ready at once, and the page draws it (the read model of shot-rows.js finds the picture). */
export const readyStatus = () => status({ state: 'ready' });

/** The state of one shot from its job rows: none, queued, making, paused, ready, failed. */
export function rowsStatus(db, shot) {
  const hasPicture = pictureCheck({ root: previewsRoot(), contentId: shot.contentId, versionId: shot.versionId });
  const [made] = shotsOf(db, { contentId: shot.contentId, versionId: shot.versionId, lines: [{ lineId: shot.lineId, look: shot.look, frame: null, textHash: shot.textHash }], queue: heavyQueue(db), minutesFor: () => null, hasPicture });
  if (!made) return status();
  const { state, progress, position, ahead, previewUrl, seconds, error } = made;
  return status({ state, progress, position, ahead, previewUrl, seconds, error });
}

/**
 * Queues one shot.render job. Each remake of a line and look has its own key, so a repeat is a new job, not the old one.
 * `fresh` (the server's own word, never the browser's): the shot was made before, so the job captures the page anew.
 */
export function enqueueShot(db, shot, { seconds = null, fresh = false } = {}) {
  return db.tx(() => {
    const prefix = `shot:${shot.versionId}:${shot.lineId}:${shot.look}:`;
    const made = db.get('SELECT COUNT(*) AS n FROM jobs WHERE substr(idempotency_key, 1, ?) = ?', prefix.length, prefix).n;
    const payload = { ...shot, ...(typeof seconds === 'number' && seconds > 0 ? { seconds } : {}), ...(fresh === true ? { fresh: true } : {}) };
    return enqueue(db, { type: SHOT_JOB, payload, maxAttempts: 1, idempotencyKey: `${prefix}${made + 1}` });
  });
}

/** The adapter of a look that has no shot maker yet (D5 to D7): it says so, plainly, and makes nothing. */
export function notYet(look) {
  const unavailable = () => new AppError('look_unavailable', 'This look cannot be made on this screen yet.', {
    status: 409, hint: 'Choose another look for now.', details: { look, reason: 'This look cannot be made on this screen yet.', fix: 'Choose another look for now.' },
  });
  return Object.freeze({
    look, makes: false, available: availableFrom(look), samples: (db) => lookSamples(db, look),
    start: () => { throw unavailable(); },
    status: () => status(),
  });
}
