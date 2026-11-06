// R4-V2 P7-S1: field values for the Settings forms (AI, System). Pure: no DOM, no imports of the page. A control gives text; this file turns it
// into the value the settings API expects, says in a plain sentence when it is wrong, and counts what changed (the number on the save bar).
// The shapes of a field spec: { path: 'budget.dailyUsd', type: 'text'|'number'|'lines'|'select'|'switch'|'time', min?, max?, numeric?, options?, max? (text length) }.
import { STRINGS } from '../../strings/en.js';

const V = STRINGS.settingsA.values;
const C = STRINGS.settingsA;
const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const fail = (error) => ({ ok: false, error });
const TEXT_MAX = 500;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The summary (state) of a folded group follows the field inside it: { fold: id, text } for the fields that show in a summary, else null.
 * A wrong value (not a number) returns null: the summary keeps the last good words.
 */
export function foldState(path, value) {
  if (path === 'ai.freeFallbacks') return { fold: 'ai-free', text: value ? C.common.on : C.common.off };
  if (path === 'cloud.enabled') return { fold: 'sys-kaggle-set', text: value ? C.common.on : C.common.off };
  if (path === 'budget.dailyUsd' && typeof value === 'number' && Number.isFinite(value)) return { fold: 'ai-spend', text: C.ai.fold.daily.replace('{n}', value) };
  return null;
}

/** A dotted path read from an object; undefined as soon as a step is missing. */
export const getPath = (obj, path) => String(path).split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);

/** One value per line: trimmed, blank lines dropped. */
export const parseLines = (text) => String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** A list as lines of text (what a textarea shows). */
export const linesText = (list) => (Array.isArray(list) ? list.join('\n') : '');

function parseNumber(spec, raw) {
  if (String(raw ?? '').trim() === '') return fail(V.needNumber);
  const n = Number(raw);
  if (!Number.isFinite(n)) return fail(V.needNumber);
  const hasMin = typeof spec.min === 'number';
  const hasMax = typeof spec.max === 'number';
  if ((hasMin && n < spec.min) || (hasMax && n > spec.max)) {
    return fail(hasMin && hasMax ? fill(V.range, { min: spec.min, max: spec.max }) : hasMin ? fill(V.atLeast, { min: spec.min }) : fill(V.atMost, { max: spec.max }));
  }
  return { ok: true, value: n };
}

function parseLinesField(spec, raw) {
  const lines = parseLines(raw);
  if (!spec.numeric) return { ok: true, value: lines };
  const numbers = lines.map(Number);
  return numbers.every((n) => Number.isFinite(n)) ? { ok: true, value: numbers } : fail(V.needNumbers);
}

/** { ok: true, value } or { ok: false, error } for the text a control holds. */
export function parseField(spec, raw) {
  switch (spec.type) {
    case 'number': return parseNumber(spec, raw);
    case 'lines': return parseLinesField(spec, raw);
    case 'switch': return { ok: true, value: raw === true || raw === 'true' };
    case 'select': return (spec.options ?? []).some((o) => o.value === raw) ? { ok: true, value: raw } : fail(V.pickOne);
    case 'time': return TIME_RE.test(String(raw ?? '').trim()) ? { ok: true, value: String(raw).trim() } : fail(V.needTime);
    default: {
      const text = String(raw ?? '').trim();
      const limit = spec.max ?? TEXT_MAX;
      return text.length > limit ? fail(fill(V.tooLong, { max: limit })) : { ok: true, value: text };
    }
  }
}

/** The text a control shows for a stored value. */
export function formatField(spec, value) {
  if (spec.type === 'lines') return linesText(value);
  return value === null || value === undefined ? '' : String(value);
}

/** The paths whose value is not what it was: typing a change and typing it back is no change. */
export function changedPaths(specs, before, after) {
  // A value the settings do not have yet equals an empty control: nothing, an empty text, no lines, or an off switch is "not set" in both.
  const norm = (spec, v) => {
    if (spec.type === 'switch') return Boolean(v);
    return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0) ? null : v;
  };
  return specs.filter((s) => JSON.stringify(norm(s, getPath(before, s.path))) !== JSON.stringify(norm(s, getPath(after, s.path)))).map((s) => s.path);
}

/** [{ path, value }] -> a nested object for PUT /api/settings. The input is not changed. */
export function buildPatch(entries) {
  const root = {};
  for (const { path, value } of entries) {
    const keys = String(path).split('.');
    let cur = root;
    keys.slice(0, -1).forEach((k) => { cur = cur[k] ??= {}; });
    cur[keys.at(-1)] = value;
  }
  return root;
}

/** raws = { path: text }. Returns { values: { path: typed }, errors: { path: sentence } }. */
export function validateAll(specs, raws) {
  const values = {};
  const errors = {};
  for (const spec of specs) {
    const r = parseField(spec, raws[spec.path]);
    if (r.ok) values[spec.path] = r.value;
    else errors[spec.path] = r.error;
  }
  return { values, errors };
}
