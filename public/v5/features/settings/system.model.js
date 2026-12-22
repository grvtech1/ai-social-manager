// App v5 (UI3 Settings slice B3): Settings > System, the pure side. The group draws the SAME 31 field definitions as the older System screen
// (public/v2/features/settings/system.model.js: backups, Kaggle, AI clips, research, reports and the Series (Riso) switch) and uses the same limits,
// so the two looks cannot disagree about what a field is or what a save sends. The buttons of those screens (back up now, Kaggle checks, the Series
// engine pack) are not fields: they stay under Operations, and a card that has such buttons says so in one plain line.
// Nothing here changes a setting by itself: Series (Riso) is a switch like the others, off unless it is saved as exactly true.
// Pure: no DOM, no network.
import { SYSTEM_FIELDS } from '../../../v2/features/settings/system.model.js';
import { system as S } from '../../strings/en.system.js';

const KIND = Object.freeze({ number: 'number', time: 'time', text: 'text', select: 'select', switch: 'switch', lines: 'lines' });

function defFor(spec) {
  return Object.freeze({
    path: spec.path,
    kind: KIND[spec.type],
    key: spec.key, // finds its name and hint in the older words
    ...(spec.options ? { options: Object.freeze(spec.options.map((o) => o.value)) } : {}),
    ...(spec.min !== undefined ? { min: spec.min } : {}),
    ...(spec.max !== undefined ? { max: spec.max } : {}),
    ...(spec.numeric ? { numeric: true } : {}), // a list that must hold numbers (when to measure a post)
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
  id: `system-${tab}`, group: 'system', section: 'system', tab,
  title: S.cards[tab].title, sub: S.cards[tab].sub,
  ...(S.cards[tab].ops ? { ops: S.cards[tab].ops } : {}), // "Actions for this are under Operations": only where the older panel mixed fields and buttons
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

/**
 * A list of numbers, one on each line (the older screen's rule): blank lines are dropped, every other line must be a number.
 * Returns { value, error }: error is 'numbers' (a key the view turns into words) or null. An empty list passes: the server decides how many it wants.
 */
export function parseNumbers(raw) {
  const lines = String(raw ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const numbers = lines.map(Number);
  return numbers.every((n) => Number.isFinite(n)) ? { value: numbers, error: null } : { value: raw, error: 'numbers' };
}
