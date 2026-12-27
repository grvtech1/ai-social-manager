// App v5 (UI3 parity, slice A): the Settings screen's pure side. It draws the SAME field definitions as the older screens
// (public/v2/features/settings/settings-b.fields.js: voice, brand and rules, 138 fields) and uses their edit store and save patch, so the two
// looks cannot disagree about what a field is, which values it takes or what a save sends. This file only lays the fields out in groups.
// Pure: no DOM, no network.
import { FIELDS, TAB_ORDER } from '../../../v2/features/settings/settings-b.fields.js';
import { createEditStore, buildPatch, valueNow, isShown, parseControl, formatControl, isLaptopHost } from '../../../v2/features/settings/settings-b.logic.js';
import { settings as W } from '../../strings/en.settings.js';
import { AI_CARDS, switchOf } from './ai.model.js';
import { partOf } from './accounts.model.js';
import { slotOf as keySlotOf } from './keys.model.js';
import { partOf as personalPartOf } from './personal.model.js';
import { partOf as opsPartOf } from './ops.model.js';
import { SYSTEM_CARDS, parseSystem } from './system.model.js';
import { SERIES_PART } from './series.model.js';

export { createEditStore, buildPatch, valueNow, isShown, formatControl };

/** The drawer: three dividers and the sections behind each, in the order he needs them (a video, posting it, the app itself). The ids are the addresses. */
export const DRAWER = Object.freeze([
  Object.freeze({ id: 'videos', groups: Object.freeze(['brand', 'voice', 'reel-engine', 'personal']) }),
  Object.freeze({ id: 'posting', groups: Object.freeze(['accounts', 'rules', 'safety']) }),
  Object.freeze({ id: 'app', groups: Object.freeze(['ai', 'system', 'operations']) }),
]);
export const GROUP_IDS = Object.freeze(DRAWER.flatMap((d) => d.groups));

/** The groups that open with a live part drawn by its own file (the stop and the pauses; the AI chooser and instant switches; the accounts and phone access; the voice, photo and memory; the jobs, backups and clean-up): the page leaves a slot for it. */
export const LIVE_GROUPS = Object.freeze(['safety', 'ai', 'accounts', 'personal', 'operations']);

/** The switches that change what EVERY video does: the page says so under each (strings: allVideos). */
export const GLOBAL_SWITCHES = Object.freeze(['engineReels.enabled', 'engineReels.shotPromotion', 'production.sfx.enabled']);

const MOVED = Object.freeze(['production.coldOpen']); // drawn with the sound settings, not with Video
const LOOK_TABS = Object.freeze(['captions', 'video']); // tabs of the older Voice and video section that decide how a video looks
const NOT_VOICE = Object.freeze(['reel', 'sound', ...LOOK_TABS]);
const NOT_LOOK = Object.freeze(TAB_ORDER.voice.filter((tab) => !LOOK_TABS.includes(tab)));
const older = new Map(Object.values(FIELDS).flatMap((tabs) => Object.values(tabs).flat()).map((d) => [d.path, d]));

const card = (group, section, tab, defs) => Object.freeze({ id: `${section}-${tab}`, group, section, tab, defs: Object.freeze([...defs]) });
const cardsOf = (group, section, skip = []) => TAB_ORDER[section]
  .filter((tab) => !skip.includes(tab))
  .map((tab) => card(group, section, tab, FIELDS[section][tab].filter((d) => !MOVED.includes(d.path))));

/** One card per older tab: { id, group, section, tab, defs }. `section` and `tab` are the older names (they give the card its title); `group` is where it stands now. */
export const CARDS = Object.freeze([
  ...cardsOf('brand', 'voice', NOT_LOOK),
  ...cardsOf('brand', 'brand'),
  ...cardsOf('voice', 'voice', NOT_VOICE).toSpliced(1, 0, card('voice', 'voice', 'sound', [...FIELDS.voice.sound, ...MOVED.map((p) => older.get(p))])),
  card('reel-engine', 'voice', 'reel', FIELDS.voice.reel),
  ...AI_CARDS,
  ...SYSTEM_CARDS,
  ...cardsOf('rules', 'rules'),
]);

/** [{ id, cards }] in menu order. */
export const GROUPS = Object.freeze(GROUP_IDS.map((id) => Object.freeze({ id, cards: Object.freeze(CARDS.filter((c) => c.group === id)) })));

const GROUP_OF_FIELD = new Map(CARDS.flatMap((c) => c.defs.map((d) => [d.path, c.group])));
const DEF_OF = new Map(CARDS.flatMap((c) => c.defs.map((d) => [d.path, older.get(d.path) ?? d])));

/** The definition of a field this screen draws (the older one, or the AI group's own, made from the older AI list), else null (an odd name never reaches a lookup). */
export const defOf = (path) => (typeof path === 'string' && GROUP_OF_FIELD.has(path) ? DEF_OF.get(path) : null);

/**
 * Which group opens and which field to bring into view, from the router's parts: #/settings/<group>?field=<path>.
 * A field this screen draws opens its own group whatever the group part says; no group (or an unknown one) is the start of the page: group null.
 * In the Accounts group `field` names a part of it (a platform, the Facebook switch, phone access, Telegram) or one of its 24 key slots, from fixed
 * lists: it only scrolls there.
 */
export function resolveTarget(rest = [], params = {}) {
  const field = typeof params?.field === 'string' && GROUP_OF_FIELD.has(params.field) ? params.field : null;
  const named = Array.isArray(rest) && GROUP_IDS.includes(rest[0]) ? rest[0] : null;
  if (!field && params?.field === SERIES_PART) return { group: 'system', field: SERIES_PART }; // the Series list card of the System group (a part, not a setting)
  if (!field && switchOf(params?.field)) return { group: 'ai', field: params.field }; // a switch of the AI group that saves at once
  if (!field && named === 'accounts') return { group: 'accounts', field: partOf(params?.field) ?? keySlotOf(params?.field) };
  if (!field && named === 'personal') return { group: 'personal', field: personalPartOf(params?.field) }; // a card of the Personalization group: it only scrolls there
  if (!field && named === 'operations') return { group: 'operations', field: opsPartOf(params?.field) }; // a card of the Operations group, from a fixed list
  return { group: field ? GROUP_OF_FIELD.get(field) : named, field };
}

/** Does this section have settings that wait for Save? The start (null) does; Accounts, Your voice and photo, Stop and pause, and Backups and repairs work at once. */
export const waitsForSave = (group) => group === null || CARDS.some((c) => c.group === group && c.defs.length > 0);
/** The section a change stands in (the main AI and its model are no fields of a card, but stand in AI). */
export const groupOf = (path) => GROUP_OF_FIELD.get(path) ?? (String(path).startsWith('ai.') ? 'ai' : null);

/** The address of a field of this screen; '#/settings' for anything else. */
export const fieldHref = (path) => {
  const group = switchOf(path) ? 'ai' : typeof path === 'string' ? GROUP_OF_FIELD.get(path) : null;
  return group ? `#/settings/${group}?field=${encodeURIComponent(path)}` : '#/settings';
};

/** The address of a key slot in the Accounts group (it only scrolls there and puts focus on the field); the group itself for a name that is not a slot. */
export const keyHref = (name) => (keySlotOf(name) ? `#/settings/accounts?field=${encodeURIComponent(name)}` : '#/settings/accounts');

/**
 * The screen's state from the server's answer: { data: { settings, memory, problems }, hostname }.
 * `readOnly` is a hint for the page (a phone cannot change settings); the server is the real gate and still refuses.
 */
export function openModel({ data, hostname }) {
  return Object.freeze({
    store: createEditStore({ settings: data?.settings, memory: data?.memory }),
    readOnly: !isLaptopHost(hostname),
    problems: Array.isArray(data?.problems) ? data.problems : [],
    aiPause: data?.aiPause ?? null, // the main AI that is skipped for now: the AI group says so
  });
}

const AS_TEXT = new Set(['select', 'seg', 'textarea']);

/**
 * A tick list keeps the saved order: the older parse puts picks in the option order, so ticking a box off and on would "change" a list that
 * holds the same picks. Saved picks keep their saved place; a new pick goes after them, in the option order.
 */
function keepSavedOrder(picked, saved) {
  if (!Array.isArray(saved)) return picked;
  const kept = saved.filter((v) => picked.includes(v));
  return [...kept, ...picked.filter((v) => !kept.includes(v))];
}

/** What a control's raw value becomes: { value, error } (error is a key the view turns into words, or null). `saved` = the saved value, for tick lists. */
export function parseFor(def, raw, saved) {
  const own = parseSystem(def, raw); // System: whole numbers, the list of hours and the two topic lists have the server's own limits
  if (own) return own;
  const parsed = parseControl(AS_TEXT.has(def.kind) ? 'text' : def.kind, raw, def);
  if (def.trim && typeof parsed.value === 'string') return { ...parsed, value: parsed.value.trim() }; // the AI text boxes drop a stray space (an address)
  return def.kind === 'multi' ? { ...parsed, value: keepSavedOrder(parsed.value, saved) } : parsed;
}

/**
 * Fields that wait on another choice, are hidden now, and hold an invalid edit. The save would refuse them and focus a box nobody can see,
 * so the page drops these edits (the saved value comes back) as soon as the field is hidden.
 */
export function hiddenErrors(store) {
  const valueOf = (p) => valueNow(store, p);
  const bad = new Set(store.errors().map((e) => e.path));
  return CARDS.flatMap((c) => c.defs).filter((d) => d.showIf && bad.has(d.path) && !isShown(d, valueOf)).map((d) => d.path);
}

/** The server's refusal in plain words: the refusals that name a file, a rule or a token get their own sentence; any other answer keeps its words. */
export function refusalText(err) {
  if (err?.code === 'laptop_only') return W.refusal.laptop;
  if (err?.code === 'local_only') return W.refusal.local;
  if (err?.code === 'csrf' || err?.code === 'bad_origin') return W.refusal.stale; // a page opened before the app restarted: "reload", never "CSRF"
  const text = String(err?.message ?? '').trim();
  if (!text) return W.refusal.other;
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
