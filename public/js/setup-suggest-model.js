// R5 P5b: the Settings switch "Suggest edits (beta)" (settings.aiEdit.proposals). Pure: no DOM, nothing it is given is changed.
import { SUGGEST_SWITCH as W } from './strings.js';

/**
 * The switch from the settings: off unless the field is exactly true. It cannot be turned ON while AI Edit uses the Main AI (the
 * server refuses suggestions there); when it is already on it stays free to turn off, and the reason is still shown.
 */
export function suggestSwitchState(settings) {
  const ai = settings?.aiEdit;
  const checked = ai?.proposals === true;
  const main = ai?.ai === 'main';
  return { checked, disabled: main && !checked, reason: main ? W.needsFree : '' };
}

/** What the save sends: that one field, nothing else (the usual PUT /api/settings merges it). */
export const suggestPayload = (checked) => ({ aiEdit: { proposals: Boolean(checked) } });
