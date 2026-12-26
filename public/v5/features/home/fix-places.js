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
  ['whisper', at('#/settings/personal?field=machine', W.setup.places.personal)],
]);

export const placeOf = (id) => PLACES.get(id) ?? null;

// The app's own line for these names its place in a way this look does not have.
const OWN_FIX = new Map([['ai', W.setup.aiFix]]);
export const fixWords = (row) => OWN_FIX.get(row.id) ?? row.fix;
