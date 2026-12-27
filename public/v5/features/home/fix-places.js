// Home, the setup list: where a line is put right in this look, by the id of the check (src/ops/preflight.js; the app sends no place).
// null = the app has no screen for it, the line gets "Check again". Pure.
import { home as W } from '../../strings/en.home.js';

const at = (href, label) => Object.freeze({ href, label });
const account = (platform) => at(`#/settings/accounts?field=${platform}`, W.setup.places.accounts);

const PLACES = new Map([
  ['disk', at('#/settings/operations?field=cleanup', W.setup.places.operations)],
  ['kaggle', at('#/settings/operations?field=cloud', W.setup.places.operations)],
  ['token-youtube', account('youtube')],
  ['token-instagram', account('instagram')],
  ['token-facebook', account('facebook')],
  ['ai', at('#/settings/ai', W.setup.places.ai)],
  ['zonos', at('#/settings/personal', W.setup.places.personal)],
  ['whisper', at('#/settings/personal?field=ready', W.setup.places.personal)],
]);

export const placeOf = (id) => PLACES.get(id) ?? null;

const STEPS = new Map([
  ['brand', '#/settings/brand?field=brand.name'],
  ...['youtube', 'instagram', 'facebook', 'phone'].map((part) => [part, account(part).href]),
  ['voice', '#/settings/voice?field=production.voice.provider'],
]);
/** Where one of the six setup steps (home.model.js setupDone) is done. */
export const stepHref = (id) => STEPS.get(id);

// Only a technician can do these (they are folders and programs named in a file of the app): they say so and are not his points.
const TECHNICIAN = new Set(['whisper', 'zonos']);
export const hisRows = (rows) => rows.filter((r) => !TECHNICIAN.has(r.id));

// The app's own line for these names its place in a way this look does not have.
const OWN_FIX = new Map([['ai', W.setup.aiFix]]);
/** The one way to do it, in plain words. */
export function fixWords(row) {
  if (TECHNICIAN.has(row.id)) return W.setup.technician;
  if (row.id === 'disk' && row.level === 'block') return W.setup.diskFix;
  return OWN_FIX.get(row.id) ?? row.fix;
}
/** What he gets when it is done, where the app's line does not say it. */
export const gainWords = (row) => (row.id === 'disk' && row.level !== 'block' ? '' : W.setup.gain[row.id] ?? '');
