// Music and sound on the Edit screen (pure): what is set now, in words, and the commands of a tune, the fades, the effect sounds and the pauses.
import { STRINGS } from '../../strings/en.js';
import { CS } from '../../strings/en.capsound.js';
import { levelText } from './controls.model.js';

const E = STRINGS.edit;
const lower = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const LEVELS = Object.freeze({ voice: E.mixVoice, music: E.mixMusic, sfx: E.mixSfx });

/** The levels he moved, in words: "music 2 steps quieter"; [] = as made. */
export const movedLevels = (mix) => Object.keys(LEVELS).filter((k) => mix[k] !== 0).map((k) => `${lower(LEVELS[k])} ${levelText(mix[k], k)}`);

/** The line of the sound slip under the player: "No music" or the tune, and the levels he moved. */
export const soundLine = ({ on, tune = '', mix }) => [on.music ? tune || CS.inVideo : CS.noMusic, ...movedLevels(mix)].join(', ');
