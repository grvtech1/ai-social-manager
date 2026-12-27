// App v5 Settings: everything the search can find. The fields come from the same cards the screen draws, with the same words, so the list cannot
// miss one; the live parts (stop, accounts, keys, voice and photo, jobs) are added by hand because they are not fields. Pure.
import { settings as W } from '../../strings/en.settings.js';
import { accounts as ACC } from '../../strings/en.accounts.js';
import { ALSO, OLD_NAMES, OPS_WORDS, find as FIND } from '../../strings/en.find.js';
import { ai as AI } from '../../strings/en.ai.js';
import { keys as KEYS } from '../../strings/en.keys.js';
import { operations as OPS } from '../../strings/en.operations.js';
import { personal as PER } from '../../strings/en.personal.js';
import { safety as SAF } from '../../strings/en.safety.js';
import { series as SER } from '../../strings/en.series.js';
import { PART_IDS as ACCOUNT_PARTS } from './accounts.model.js';
import { SWITCHES } from './ai.model.js';
import { switchWords } from './ai.words.js';
import { KEY_SLOTS } from './keys.model.js';
import { PART_IDS as OPS_PARTS } from './ops.model.js';
import { CARD_IDS } from './personal.model.js';
import { SERIES_PART } from './series.model.js';
import { CARDS, DRAWER } from './settings.model.js';
import { cardTitle, fieldWords, optionLabel } from './settings.view.js';

/** The settings that change most often, as short cuts on top of the screen. */
export const QUICK = Object.freeze(['publishing.postTimes.youtube', 'publishing.mode', 'publishing.platforms', 'production.voice.provider', 'production.captions.style', 'production.sfx.enabled']);

const field = (card, def) => {
  const { label, hint = '' } = fieldWords(def.path);
  return Object.freeze({ id: def.path, path: def.path, group: card.group, label, hint, place: `${W.groups[card.group]}, ${cardTitle(card)}`,
    also: ALSO[def.path], choices: (def.options ?? []).map((v) => optionLabel(def.path, v)).join(' '), more: def.level === 'more', often: QUICK.includes(def.path), showIf: def.showIf });
};

// `live` names the part of the page that knows how to bring it into view (find.page.js).
const part = (group, live, name, label, hint = '', extra = {}) => Object.freeze({ id: `part:${live}:${name}`, group, live, part: name, label, hint, place: W.groups[group], choices: '', more: false, ...extra });
const ACCOUNT_LABELS = Object.freeze({ ...ACC.platforms.names, 'facebook-switch': ACC.fb.title, phone: ACC.phone.title, telegram: ACC.telegram.title });
const RISO_ON = Object.freeze({ showIf: Object.freeze({ path: 'risoReels.enabled', in: Object.freeze([true]) }) }); // that card is on the page only then

// The sections themselves, by their name, what is inside and the name they had before.
const SECTIONS = DRAWER.flatMap((d) => d.groups.map((id) => part(id, 'group', `section-${id}`, W.groups[id], W.inside[id], { place: W.drawer[d.id], also: OLD_NAMES[id], section: true })));

const PARTS = [
  part('safety', 'group', 'estop', SAF.estop.title, SAF.estop.scopeOff),
  part('safety', 'group', 'pauses', SAF.pauses.title, SAF.pauses.sub),
  part('ai', 'group', 'main', AI.main.title, AI.main.sub),
  ...Object.keys(SWITCHES).map((id) => part('ai', 'group', id, switchWords(id).title, switchWords(id).hint)),
  ...ACCOUNT_PARTS.map((id) => part('accounts', 'accounts', id, ACCOUNT_LABELS[id], FIND.accounts)),
  ...KEY_SLOTS.map(({ name }) => part('accounts', 'keys', name, KEYS.names[name].label, KEYS.names[name].hint)),
  ...CARD_IDS.map((id) => part('personal', 'personal', id, PER[id].title, PER[id].sub)),
  part('system', 'series', SERIES_PART, SER.title, SER.sub),
  ...OPS_PARTS.map((id) => part('operations', 'operations', id, OPS.parts[id], '', { also: OPS_WORDS[id], ...(['riso', 'takes'].includes(id) ? RISO_ON : {}) })),
];

export const INDEX = Object.freeze([...CARDS.flatMap((c) => c.defs.map((d) => field(c, d))), ...PARTS, ...SECTIONS]);
