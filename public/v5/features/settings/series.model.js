// App v5 (UI3 Settings B3, System): the Series list card, the pure side. The list of video series (src/core/settings.js: `series`, 1 to 20 items, each with a
// code, a name, a kind, a format, a length in seconds and "needs a demo") is not one of the 204 settings the screen draws as fields: it is a list, saved
// on its own as { series: [...] } (the older System screen saves it the same way, from a box of text). This file decides what the page may show and send:
//   - the list is read field by field: only the six known fields with the right kinds of value are kept; anything damaged is "not known", never a guess;
//   - the checks are the app's own limits and may be no stricter (test/v5-settings-series-model.test.js asks the app's own check about every edge);
//   - the request is one PUT of the whole list under one key, with nothing else of the settings in it;
//   - the words of a refusal come from the place the app names (item and field) and from this file's own checks, never from the app's own text.
// Pure: no DOM, no network, no timers.
import { series as S } from '../../strings/en.series.js';

export const SERIES_PART = 'series';
/** The address that opens the System group at this card. It only scrolls there: nothing is read or changed by it. */
export const seriesHref = '#/settings/system?field=series';

/** The app's own limits (src/core/settings.js, seriesSchema). Held to the app's own check by test/v5-settings-series-model.test.js. */
export const LIMITS = Object.freeze({
  items: Object.freeze({ min: 1, max: 20 }),
  id: Object.freeze({ min: 2, max: 40 }),
  name: Object.freeze({ min: 2, max: 60 }),
  format: Object.freeze({ max: 40 }),
  seconds: Object.freeze({ min: 10, max: 180 }),
});
export const PILLARS = Object.freeze(['tutorial', 'news', 'experiment']);
export const FIELD_NAMES = Object.freeze(['id', 'name', 'pillar', 'format', 'durationSeconds', 'needsDemo']);

const ID_RULE = /^[a-z0-9-]{2,40}$/;
const FIELD_SET = new Map(FIELD_NAMES.map((f) => [f, f]));
const PATH = /^series\.(0|[1-9]\d*)\.([A-Za-z]+)$/;
const MOST_NAMED = 3;
const NAME_SHOWN = 40;

const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(vars, key) ? String(vars[key]) : whole));
/** How many characters a text has, counted as the app counts them (code points: an emoji is one, though a browser counts it as two). */
const chars = (s) => [...s].length;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isItem = (x) => isObject(x) && typeof x.id === 'string' && typeof x.name === 'string' && PILLARS.includes(x.pillar) && typeof x.format === 'string'
  && typeof x.durationSeconds === 'number' && Number.isFinite(x.durationSeconds) && typeof x.needsDemo === 'boolean';
const project = (x) => ({ id: x.id, name: x.name, pillar: x.pillar, format: x.format, durationSeconds: x.durationSeconds, needsDemo: x.needsDemo });

/** The saved list from the app's `settings.series`, or null when it is not a list the app could hold (a damaged answer is "not known"). */
export function readSeries(answer) {
  if (!Array.isArray(answer) || answer.length < LIMITS.items.min || answer.length > LIMITS.items.max || !answer.every(isItem)) return null;
  return Object.freeze(answer.map((x) => Object.freeze(project(x))));
}

/** The list as a draft the page edits: every item gets its own name for the page (uid, from `nextUid()`) and its length as text, as it is typed. */
export const draftOf = (list, nextUid) => Object.freeze(list.map((x) => Object.freeze({ uid: nextUid(), ...project(x), durationSeconds: String(x.durationSeconds) })));

/** A new, empty item for the end of the list. It is not valid until a code and a name are filled in. */
export const blankItem = (uid) => Object.freeze({ uid, id: '', name: '', pillar: 'tutorial', format: '', durationSeconds: '40', needsDemo: false });

const numberOf = (raw) => {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  return text === '' ? Number.NaN : Number(text);
};

/** The list the app would get from a draft: the six fields of each item (no uid), the length as a number (NaN when it is not one). */
export const listOf = (draft) => Object.freeze(draft.map((d) => Object.freeze({ ...project(d), durationSeconds: numberOf(d.durationSeconds) })));

/** Is this the same list, item for item, field for field, in the same order? A length that is not a number is never the same as anything. */
export const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
  && a.every((x, i) => FIELD_NAMES.every((f) => x[f] === b[i][f]));

/** What a length typed as text says: null when it is a whole number from 10 to 180, else the rule (number, whole, low, high). A fraction is "whole" before the range, as the app says it. */
function secondsRule(raw) {
  const n = numberOf(raw);
  if (!Number.isFinite(n)) return 'number';
  if (!Number.isInteger(n)) return 'whole';
  if (n < LIMITS.seconds.min) return 'low';
  return n > LIMITS.seconds.max ? 'high' : null;
}

/** The problems of one draft item, in field order: [{ field, rule }]. Rules are keys of strings/en.series.js `rules`. */
export function checkItem(item) {
  const found = [];
  const add = (field, rule) => found.push(Object.freeze({ field, rule }));
  if (typeof item?.id !== 'string' || !ID_RULE.test(item.id)) add('id', 'id');
  if (typeof item?.name !== 'string' || chars(item.name) < LIMITS.name.min) add('name', 'nameShort');
  else if (chars(item.name) > LIMITS.name.max) add('name', 'nameLong');
  if (!PILLARS.includes(item?.pillar)) add('pillar', 'pillar');
  if (typeof item?.format !== 'string' || chars(item.format) > LIMITS.format.max) add('format', 'formatLong');
  const seconds = secondsRule(item?.durationSeconds);
  if (seconds) add('durationSeconds', seconds);
  if (typeof item?.needsDemo !== 'boolean') add('needsDemo', 'demo');
  return Object.freeze(found);
}

const countRule = (n) => (n < LIMITS.items.min ? 'few' : n > LIMITS.items.max ? 'many' : null);

/** The whole draft: { problems: [{ index, uid, field, rule }] in list order, count: 'few' | 'many' | null (how many items it has) }. */
export function checkDraft(draft) {
  const problems = draft.flatMap((item, index) => checkItem(item).map((p) => Object.freeze({ index, uid: item.uid, field: p.field, rule: p.rule })));
  return Object.freeze({ problems: Object.freeze(problems), count: countRule(draft.length) });
}

const ruleOf = (item, field) => checkItem(item).find((p) => p.field === field)?.rule ?? 'other';

/**
 * What the app's refusal names, from the PATHS it names (strings such as "series.2.durationSeconds"): { items: [{ index, uid, field, rule }], count }.
 * Only a place that is on the draft and a field from the fixed list is kept; anything else (an odd path, a prototype word, a place past the end) names nothing.
 * The rule comes from this file's own check of that field, never from the app's words.
 */
export function problemsOf(paths, draft) {
  const seen = new Set();
  const items = [];
  let count = null;
  for (const path of Array.isArray(paths) ? paths : []) {
    if (typeof path !== 'string') continue;
    if (path === 'series') { count = countRule(draft.length) ?? count; continue; }
    const m = PATH.exec(path);
    const index = m ? Number(m[1]) : -1;
    const field = m ? FIELD_SET.get(m[2]) : undefined;
    if (!field || index >= draft.length || seen.has(`${index}.${field}`)) continue;
    seen.add(`${index}.${field}`);
    items.push(Object.freeze({ index, uid: draft[index].uid, field, rule: ruleOf(draft[index], field) }));
  }
  items.sort((a, b) => a.index - b.index || FIELD_NAMES.indexOf(a.field) - FIELD_NAMES.indexOf(b.field));
  return Object.freeze({ items: Object.freeze(items), count });
}

/** "Series 3" or, with a name, `Series 3 ("Prompt Before vs. After")` (a long name is cut). */
export function itemWords(draft, index) {
  const name = typeof draft[index]?.name === 'string' ? draft[index].name.trim() : '';
  if (!name) return fill(S.itemTitle, { n: index + 1 });
  return fill(S.itemNamed, { n: index + 1, name: chars(name) > NAME_SHOWN ? `${[...name].slice(0, NAME_SHOWN).join('')}…` : name });
}

const ruleWords = (rule) => {
  const limit = rule === 'nameShort' ? { min: LIMITS.name.min } : rule === 'nameLong' ? { max: LIMITS.name.max }
    : rule === 'formatLong' ? { max: LIMITS.format.max } : rule === 'low' ? { min: LIMITS.seconds.min } : rule === 'high' ? { max: LIMITS.seconds.max } : {};
  return fill(Object.hasOwn(S.rules, rule) ? S.rules[rule] : S.rules.other, limit);
};

const countWords = (count) => (count === 'few' ? fill(S.said.atLeast, { n: LIMITS.items.min }) : fill(S.said.atMost, { n: LIMITS.items.max }));

/** A refusal in plain words: the size of the list first, then each item and field with its rule (three at most), and how many more there are. */
export function refusalText(found, draft) {
  const lines = [
    ...(found.count ? [countWords(found.count)] : []),
    ...found.items.map((p) => `${itemWords(draft, p.index)}: ${S.fields[p.field].label}: ${ruleWords(p.rule)}.`),
  ];
  if (!lines.length) return S.said.refused;
  const shown = lines.slice(0, MOST_NAMED);
  if (lines.length > MOST_NAMED) shown.push(fill(S.said.more, { n: lines.length - MOST_NAMED }));
  return shown.join(' ');
}

/** The one sentence for the size of the list ("The list needs at least 1 series."), for a press of Add or Remove that cannot be done. */
export const sizeWords = countWords;

/** The request that saves a list: one PUT of the whole list under one key, the six fields of each item and nothing else. */
export const requestOf = (list) => Object.freeze({ method: 'PUT', path: '/api/settings', body: Object.freeze({ series: list.map(project) }) });
