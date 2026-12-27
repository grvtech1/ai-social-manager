// App v5 (UI3 Settings slice B3): Settings > System, the pure side. The group draws the SAME 31 field definitions as the older System screen
// (public/v2/features/settings/system.model.js: backups, Kaggle, AI clips, research, reports and the Series (Riso) switch) and uses the same limits,
// so the two looks cannot disagree about what a field is or what a save sends. The buttons of those screens (back up now, Kaggle checks, the Series
// engine pack) are not fields: they stand in Backups and repairs, and a card that has such buttons leads there.
// Nothing here changes a setting by itself: Series (Riso) is a switch like the others, off unless it is saved as exactly true.
// Pure: no DOM, no network. The older field list imported below loads the older strings for its own messages; this file uses none of those words
// (a field's words come through system.words.js, the card words from strings/en.system.js).
import { SYSTEM_FIELDS } from '../../../v2/features/settings/system.model.js';
import { system as S } from '../../strings/en.system.js';

const KIND = Object.freeze({ number: 'number', time: 'time', text: 'text', select: 'select', switch: 'switch', lines: 'lines' });

// The limits of the three lists, the server's own (src/core/settings.js; test/v5-settings-system-limits.test.js holds them to it): when to measure a post is
// 1 to 6 whole hours from 1 to 2160; the two topic lists have at most 100 and 50 lines of at most 80 and 120 characters. The page may refuse only what the
// server refuses, so these are never stricter than the server's.
const SNAPSHOT_LIMITS = Object.freeze({ entryMin: 1, entryMax: 2160, itemsMin: 1, itemsMax: 6 });
const LIMITS = new Map([
  ['analytics.snapshotAgesHours', SNAPSHOT_LIMITS],
  ['research.excludeTopics', Object.freeze({ itemsMax: 100, lineMax: 80 })],
  ['research.competitors', Object.freeze({ itemsMax: 50, lineMax: 120 })],
]);

function defFor(spec) {
  return Object.freeze({
    path: spec.path,
    kind: KIND[spec.type],
    key: spec.key, // finds its name and hint in the older words
    ...(spec.options ? { options: Object.freeze(spec.options.map((o) => o.value)) } : {}),
    ...(spec.min !== undefined ? { min: spec.min } : {}),
    ...(spec.max !== undefined ? { max: spec.max } : {}),
    ...(spec.numeric ? { numeric: true } : {}), // a list that must hold numbers (when to measure a post)
    ...(spec.type === 'number' ? { int: true } : {}), // every System number is a whole number on the server (a test asks the server about each one)
    ...(LIMITS.has(spec.path) ? { limits: LIMITS.get(spec.path) } : {}), // how many lines, how long, which numbers
    ...(spec.type === 'text' ? { trim: true } : {}), // the folder box drops a stray space
  });
}

/** The 31 definitions, in the older screen's own order (backups, Kaggle, AI clips, research, reports, Series). */
export const SYSTEM_DEFS = Object.freeze(Object.values(SYSTEM_FIELDS).flat().map(defFor));

// One card per older panel. The older screen keeps these panels on two tabs (Backup and Kaggle settings, Research and reports); here they are one group.
const PANELS = Object.freeze([
  ['backup', SYSTEM_FIELDS.backup], ['cloud', SYSTEM_FIELDS.kaggle], ['clips', SYSTEM_FIELDS.clips],
  ['research', SYSTEM_FIELDS.research], ['reports', SYSTEM_FIELDS.reports], ['riso', SYSTEM_FIELDS.riso],
]);
const DEF_OF = new Map(SYSTEM_DEFS.map((d) => [d.path, d]));

const cardOf = ([tab, specs]) => Object.freeze({
  id: `system-${tab}`, group: tab === 'riso' ? 'reel-engine' : 'system', // the switch of the paper reels stands with the other drawn reels
  section: 'system', tab,
  title: S.cards[tab].title, sub: S.cards[tab].sub,
  ...(S.cards[tab].ops ? { ops: S.cards[tab].ops, opsPart: S.cards[tab].part } : {}), // a link to its row in Backups and repairs: only where the older panel mixed fields and buttons
  defs: Object.freeze(specs.map((s) => DEF_OF.get(s.path))),
});

/** The cards of the System group in the older order. Every field shows at once: the older screen folds nothing away and nothing waits on another field. */
export const SYSTEM_CARDS = Object.freeze(PANELS.map(cardOf));

const PATHS = new Set(SYSTEM_DEFS.map((d) => d.path));
const list = (paths) => Object.freeze([...paths]);

/**
 * The kinds of System field, each listed once so a test can hold every list to the facts:
 *  editable      every field changes with the Save bar on a laptop;
 *  conditional   a field that waits on another choice (the older System screen has none; the Series engine pack is a conditional part, under Operations);
 *  laptopPath    a field that names a folder on this laptop (the server checks it is a local drive, and a phone cannot save settings at all);
 *  hardLocalOnly a field the server refuses to change over the web (its local-only list: the Series folders and programs, which have no field here);
 *  gated         the Series (Riso) master switch: off by default, and the engine pack part of the older screen shows only while it is on.
 * A phone sees every field as words; no single field is disabled on a laptop.
 */
export const FIELD_CLASSES = Object.freeze({
  editable: list(SYSTEM_DEFS.map((d) => d.path)),
  conditional: list(SYSTEM_DEFS.filter((d) => d.showIf).map((d) => d.path)),
  laptopPath: list(SYSTEM_DEFS.filter((d) => d.kind === 'text').map((d) => d.path)),
  hardLocalOnly: list([]),
  gated: list(['risoReels.enabled']),
});

/** The kinds of one System field, from the lists above; nothing for a name that is not one of the 31. */
export function classOf(path) {
  if (typeof path !== 'string' || !PATHS.has(path)) return Object.freeze([]);
  return Object.freeze(Object.entries(FIELD_CLASSES).filter(([, paths]) => paths.includes(path)).map(([name]) => name));
}

const linesOf = (raw) => String(raw ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean); // blank lines are dropped, each line is trimmed (what the page sends)

/**
 * A list of whole numbers, one on each line (when to measure a post): every line a whole number in the entry range, and as many lines as the limits
 * allow. Returns { value, error }: error is a key the view turns into words (numbers, whole, entryRange, itemsFew, itemsMany) or null.
 */
export function parseNumbers(raw, limits = SNAPSHOT_LIMITS) {
  const numbers = linesOf(raw).map(Number);
  const refuse = (error) => ({ value: raw, error });
  if (!numbers.every((n) => Number.isFinite(n))) return refuse('numbers');
  if (!numbers.every((n) => Number.isInteger(n))) return refuse('whole');
  if (numbers.some((n) => n < limits.entryMin || n > limits.entryMax)) return refuse('entryRange');
  if (numbers.length < limits.itemsMin) return refuse('itemsFew');
  if (numbers.length > limits.itemsMax) return refuse('itemsMany');
  return { value: numbers, error: null };
}

/** A list of text lines (a character is counted as the app counts it: an emoji is one): at most `itemsMax` lines of at most `lineMax` characters (an empty list is fine). Error keys: lineLong, linesMany. */
export function parseLines(raw, limits) {
  const value = linesOf(raw);
  if (value.some((line) => [...line].length > limits.lineMax)) return { value, error: 'lineLong' };
  return value.length > limits.itemsMax ? { value, error: 'linesMany' } : { value, error: null };
}

/** A whole number in the field's range: a fraction is refused first (as the server does), then the range. Error keys: number, whole, range. */
export function parseWhole(raw, def) {
  const text = String(raw ?? '').trim();
  const n = text === '' ? NaN : Number(text);
  if (!Number.isFinite(n)) return { value: raw, error: 'number' };
  if (!Number.isInteger(n)) return { value: n, error: 'whole' };
  return n < def.min || n > def.max ? { value: n, error: 'range' } : { value: n, error: null };
}

/** What a System field's own limits make of its text, or null for a field with no limit of this kind (the older rules then apply). */
export function parseSystem(def, raw) {
  if (def.numeric) return parseNumbers(raw, def.limits);
  if (def.kind === 'lines' && def.limits?.lineMax !== undefined) return parseLines(raw, def.limits);
  return def.int ? parseWhole(raw, def) : null;
}
