// App v5 (UI3 parity, slice A): the Settings screen's pure side. It draws the SAME field definitions as the older screens
// (public/v2/features/settings/settings-b.fields.js: voice, brand and rules, 141 fields) and uses their edit store and save patch, so the two
// looks cannot disagree about what a field is, which values it takes or what a save sends. This file only lays the fields out in groups.
// Pure: no DOM, no network.
import { FIELDS, TAB_ORDER } from '../../../v2/features/settings/settings-b.fields.js';
import { createEditStore, buildPatch, valueNow, isShown, parseControl, formatControl, isLaptopHost } from '../../../v2/features/settings/settings-b.logic.js';
import { settings as W } from '../../strings/en.settings.js';

export { createEditStore, buildPatch, valueNow, isShown, formatControl };

/** The groups, in the order of the menu: Safety first (the stop and the pauses), then the Reel engine and sound, then the older sections in their older order. */
export const GROUP_IDS = Object.freeze(['safety', 'reel-engine', 'brand', 'voice', 'rules']);

/** The groups that open with a live part drawn by its own file (the stop and the pauses are not fields): the page leaves a slot for it. */
export const LIVE_GROUPS = Object.freeze(['safety']);

/** The switches that change what EVERY video does: the page says so under each (strings: allVideos). */
export const GLOBAL_SWITCHES = Object.freeze(['engineReels.enabled', 'engineReels.shotPromotion', 'production.sfx.enabled']);

const MOVED = Object.freeze(['production.coldOpen']); // drawn with the sound settings, not with Video
const WITH_REEL = Object.freeze(['reel', 'sound']); // tabs of the older Voice and video section that open the first group
const older = new Map(Object.values(FIELDS).flatMap((tabs) => Object.values(tabs).flat()).map((d) => [d.path, d]));

const card = (group, section, tab, defs) => Object.freeze({ id: `${section}-${tab}`, group, section, tab, defs: Object.freeze([...defs]) });
const cardsOf = (group, section, skip = []) => TAB_ORDER[section]
  .filter((tab) => !skip.includes(tab))
  .map((tab) => card(group, section, tab, FIELDS[section][tab].filter((d) => !MOVED.includes(d.path))));

/** One card per older tab: { id, group, section, tab, defs }. `section` and `tab` are the older names (they give the card its title). */
export const CARDS = Object.freeze([
  card('reel-engine', 'voice', 'reel', FIELDS.voice.reel),
  card('reel-engine', 'voice', 'sound', [...FIELDS.voice.sound, ...MOVED.map((p) => older.get(p))]),
  ...cardsOf('brand', 'brand'),
  ...cardsOf('voice', 'voice', WITH_REEL),
  ...cardsOf('rules', 'rules'),
]);

/** [{ id, cards }] in menu order. */
export const GROUPS = Object.freeze(GROUP_IDS.map((id) => Object.freeze({ id, cards: Object.freeze(CARDS.filter((c) => c.group === id)) })));

const GROUP_OF_FIELD = new Map(CARDS.flatMap((c) => c.defs.map((d) => [d.path, c.group])));

/** The older definition of a field this screen draws, else null (so an unknown or odd name never reaches a lookup). */
export const defOf = (path) => (typeof path === 'string' && GROUP_OF_FIELD.has(path) ? older.get(path) : null);

/**
 * Which group opens and which field to bring into view, from the router's parts: #/settings/<group>?field=<path>.
 * A field this screen draws opens its own group whatever the group part says; an unknown group opens the first one.
 */
export function resolveTarget(rest = [], params = {}) {
  const field = typeof params?.field === 'string' && GROUP_OF_FIELD.has(params.field) ? params.field : null;
  const named = Array.isArray(rest) && GROUP_IDS.includes(rest[0]) ? rest[0] : null;
  return { group: field ? GROUP_OF_FIELD.get(field) : named ?? GROUP_IDS[0], field };
}

/** The address of a field of this screen; '#/settings' for anything else. */
export const fieldHref = (path) => (typeof path === 'string' && GROUP_OF_FIELD.has(path) ? `#/settings/${GROUP_OF_FIELD.get(path)}?field=${encodeURIComponent(path)}` : '#/settings');

/**
 * The screen's state from the server's answer: { data: { settings, memory, problems }, hostname }.
 * `readOnly` is a hint for the page (a phone cannot change settings); the server is the real gate and still refuses.
 */
export function openModel({ data, hostname }) {
  return Object.freeze({
    store: createEditStore({ settings: data?.settings, memory: data?.memory }),
    readOnly: !isLaptopHost(hostname),
    problems: Array.isArray(data?.problems) ? data.problems : [],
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
  const parsed = parseControl(AS_TEXT.has(def.kind) ? 'text' : def.kind, raw, def);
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
