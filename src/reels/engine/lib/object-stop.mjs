// object-stop.mjs - the rules of a compare3d / gauge3d beat, in one place (as lib/repair-seat.mjs for repair3d): the shot lint, the reel lint and the cue bridge all use them.
// SHOT-OBJECT = the data: every number on screen has a value, a unit and a source, and the value stands in its exact source text WITH its sign ("-18" is not "18"). Nothing is filled in:
// a missing field refuses the object. SHOT-STOP = the stop (params.stopT, reel seconds) is on the frame grid, at least MOVE_S after the beat start and HOLD_S before the last frame, and the beat lists
// a sound event on the stop frame (the bridge pins it). The two times are read as text from the template's `export const` lines (node cannot import a template: engine/ imports).
// Whether the source text really is on the page is the app's proof check, not this file's: here there is only the spec.
import fs from 'node:fs';
import path from 'node:path';
import { TEMPLATE_DIR } from './templates.mjs';
import { matchesShotTemplate } from './shot-profile.mjs';
import { specFps, specDuration } from './spec.mjs';
import { isObject } from './specpaths.mjs';
import { numberTokens, signedNumbers } from './source-numbers.mjs';

const OBJECTS = ['compare3d', 'gauge3d'];
const EPS = 1e-6;                                       // the tolerance of the templates' stopFrame, in frames
const MAX = { label: 16, shown: 13, source: 50 };       // characters that fit the text rows of the two templates
const PREFIX = ['₹', '$', '€', '£'];
export const MAX_RATIO = 75;                            // templates/compare3d.js: PLOT_H 300 px / HAIRLINE 4 px (a test compares the two)

/** 'compare3d' | 'gauge3d' when the beat's scene file is that template as it ships, else null */
export function objectOf(S, b) {
  const file = S.raw.scenes?.[b?.scene];
  if (typeof file !== 'string') return null;
  try { const name = matchesShotTemplate(fs.readFileSync(S.rel(file), 'utf8')); return OBJECTS.includes(name) ? name : null; } catch { return null; }
}

/** a value as the templates show it (the same function as in templates/compare3d.js and gauge3d.js; test/object-stop.test.mjs compares them) */
export function shown(value, unit) {
  const [int, frac] = String(Math.abs(value)).split('.');
  const n = int.replace(/\B(?=(\d{3})+$)/g, ',') + (frac ? `.${frac}` : ''), sign = value < 0 ? '−' : '';
  return PREFIX.includes(unit) ? `${sign}${unit}${n}` : `${sign}${n}${unit === '%' ? '' : ' '}${unit}`;
}

// numbers a source line may carry without proof: page numbers, dates and years (they say where the number is from). A year-like number written with the shown unit ("2000 kWh") is a quantity, not a year: it needs proof
const MONTH = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)', END = '(?![\\d.,]*\\d|\\s*%)';
const REFERENCE = new RegExp(`\\b(?:pages?|pp?)\\.?\\s*\\d+(?:\\s*[-–]\\s*\\d+)?${END}|\\b\\d{1,2}\\s+(?=${MONTH}\\b)|\\b${MONTH}\\s+\\d{1,2}${END}|(?<![\\p{L}\\d.,₹$€£¥+±-])(?:19|20)\\d{2}${END}`, 'giu');

const unitAfter = (s, at, unit) => typeof unit === 'string' && unit.trim() !== '' && s.slice(at).toLowerCase().replace(/^\s+/, '').startsWith(unit.trim().toLowerCase());
/** the source line without its references; a year that stands before the shown unit stays in */
const withoutReferences = (source, unit) => source.replace(REFERENCE, (m, at, whole) => (/^\d{4}$/.test(m) && unitAfter(whole, at + m.length, unit) ? m : ' '));

const filled = (v) => typeof v === 'string' && v.trim() !== '';
/** the sourced numbers of an object: [field prefix, { value, text }] */
const numbersOf = (name, p) => (name === 'compare3d' ? [['a.', p.a], ['b.', p.b]] : [['', p], ...(p.start === undefined ? [] : [['start.', p.start]])]).map(([k, n]) => [k, isObject(n) ? n : {}]);
const labelsOf = (name, p) => (name === 'compare3d' ? [['a.label', p.a?.label], ['b.label', p.b?.label]] : [['label', p.label]]);

/** what the object writes on screen apart from its source line, for the reel lint's check against the sources file */
export function objectTexts(name, params) {
  const p = isObject(params) ? params : {};
  return [...labelsOf(name, p).map(([, v]) => v), p.unit, ...numbersOf(name, p).map(([, n]) => (Number.isFinite(n.value) ? shown(n.value, p.unit) : ''))].filter(filled);
}

function lintNumbers(name, p, bad) {
  for (const [k, n] of numbersOf(name, p)) {
    if (typeof n.value !== 'number' || !Number.isFinite(n.value) || /e/.test(String(n.value))) bad(`params.${k}value must be a plain number, got ${JSON.stringify(n.value ?? null)}: no value, no object`);
    if (!filled(n.text)) bad(`params.${k}text must be the exact source text the value comes from`);
    else if (Number.isFinite(n.value)) {
      const has = signedNumbers(n.text, p.unit);
      if (!has.includes(n.value)) bad(`params.${k}value ${n.value} is not in params.${k}text ("${n.text.slice(0, 60)}" has ${has.join(', ') || 'no number'})`);
      if (filled(p.unit) && shown(n.value, p.unit).length > MAX.shown) bad(`params.${k}value with its unit, "${shown(n.value, p.unit)}", is longer than ${MAX.shown} characters`);
    }
  }
}

function lintWords(name, p, bad) {
  for (const k of ['unit', 'source', 'sourceId']) if (!filled(p[k])) bad(`params.${k} is missing: a number on screen needs a value, a unit and a source`);
  if (filled(p.source) && p.source.length > MAX.source) bad(`params.source is longer than ${MAX.source} characters`);
  const proven = numbersOf(name, p).flatMap(([, n]) => numberTokens(n.text ?? '', p.unit)).map((n) => n.value).filter((v) => v !== null);
  const loose = (v) => numberTokens(v).filter((n) => !proven.includes(n.value)).map((n) => n.value ?? 'one that cannot be read for sure');      // with their signs, names ("Rs500", "GPT-5") included
  if (filled(p.source) && loose(withoutReferences(p.source, p.unit)).length) bad(`params.source has a number that is not in the source text: ${loose(withoutReferences(p.source, p.unit)).join(', ')} (a year, a date or a page number is fine)`);
  if (filled(p.unit) && loose(p.unit).length) bad(`params.unit has a number that is not in the source text: ${loose(p.unit).join(', ')}`);
  for (const [k, v] of labelsOf(name, p)) {
    if (!filled(v)) bad(`params.${k} is missing: a number needs a name`);
    else if (v.length > MAX.label) bad(`params.${k} is longer than ${MAX.label} characters`);
    else if (loose(v).length) bad(`params.${k} has a number that is not in the source text: ${loose(v).join(', ')}`);
  }
}

function lintRange(p, bad) {
  const r = p.range, held = [0, p.value, p.start?.value].filter(Number.isFinite);
  if (!(Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[0] < r[1] && held.every((v) => v >= r[0] && v <= r[1]))) bad(`params.range must be [min, max] and hold zero, the start and the value, got ${JSON.stringify(r ?? null)}`);
}

function lintCrop(S, p, bad) {
  const assets = isObject(S.raw.assets) ? S.raw.assets : {}, file = typeof p.shot === 'string' && Object.hasOwn(assets, p.shot) ? assets[p.shot] : null;
  if (typeof file !== 'string' || !fs.existsSync(S.rel(file))) bad(`params.shot must be a key of spec.assets whose file exists (the crop of the source page), got ${JSON.stringify(p.shot ?? null)}`);
  for (const k of ['a', 'b']) {
    const m = p.marks?.[k];
    if (!(Array.isArray(m) && m.length === 4 && m.every(Number.isFinite) && m[0] >= 0 && m[1] >= 0 && m[2] > 0 && m[3] > 0 && m[0] + m[2] <= 1 + EPS && m[1] + m[3] <= 1 + EPS)) bad(`params.marks.${k} must be [x, y, w, h] inside the crop (parts 0 to 1), got ${JSON.stringify(m ?? null)}`);
  }
  if (p.a?.value === 0 && p.b?.value === 0) bad('params.a.value and params.b.value are both 0: there is nothing to compare');
  const [a, b] = [p.a?.value, p.b?.value];
  if (Number.isFinite(a) && Number.isFinite(b) && (a || b)) {
    const span = Math.max(0, a, b) - Math.min(0, a, b), small = Math.min(...[a, b].filter((v) => v !== 0).map(Math.abs));
    if (small * MAX_RATIO < span - 1e-9) bad(`params.a.value ${a} and params.b.value ${b} are too small to draw at their true ratio (more than ${MAX_RATIO} : 1, the smaller bar would be under 4 px): the bars would lie, use another object`);
  }
}

const times = new Map();
function seconds(name, key) {
  const id = `${name} ${key}`;
  if (!times.has(id)) {
    const m = new RegExp(`^export const ${key} = ([0-9.]+);`, 'm').exec(fs.readFileSync(path.join(TEMPLATE_DIR, `${name}.js`), 'utf8'));
    if (!m) throw new Error(`templates/${name}.js: "export const ${key} = <seconds>;" not found (lib/object-stop.mjs reads the time from that line)`);
    times.set(id, Number(m[1]));
  }
  return times.get(id);
}
const holdFrames = (name, fps) => Math.ceil(seconds(name, 'HOLD_S') * fps - EPS), moveFrames = (name, fps) => Math.ceil(seconds(name, 'MOVE_S') * fps - EPS);

/** the earliest stop (s, on the frame grid) that shows the whole motion after a beat start at `startS` */
export const earliestStop = (name, startS, fps) => (Math.ceil(startS * fps - EPS) + moveFrames(name, fps)) / fps;

/** the latest stop (s, on the frame grid) that leaves the finished object its hold before `endS`: the clamp for a caller that picks the stop */
export const latestStop = (name, endS, fps) => (Math.round(endS * fps) - 1 - holdFrames(name, fps)) / fps;

/** the index in b.events of the first sound event on the stop frame, or -1 */
export function stopIndex(S, b) {
  const stop = b.params?.stopT, fps = specFps(S);
  if (!Number.isFinite(stop) || !Array.isArray(b.events)) return -1;
  const frame = Math.ceil(stop * fps - EPS);
  return b.events.findIndex((e) => Number.isFinite(e) && Math.abs(e * fps - frame) <= EPS);
}

function lintStop(S, b, name, endS, bad) {
  const stop = b.params.stopT, fps = specFps(S);
  if (!(typeof stop === 'number' && stop > b.a && stop < b.b)) { bad(`params.stopT must be a time strictly inside the beat (${b.a}, ${b.b}), got ${JSON.stringify(stop ?? null)}`); return; }
  const nearest = Math.round(stop * fps), last = latestStop(name, endS, fps), first = earliestStop(name, b.a, fps);
  if (Math.abs(stop * fps - nearest) > EPS) { bad(`the stop time ${stop} s is not on a frame (${fps} fps): use ${nearest / fps} s (frame ${nearest})`); return; }
  if (nearest < Math.round(first * fps)) bad(`the motion needs ${moveFrames(name, fps)} frames before the stop: the earliest stop is ${first} s (frame ${Math.round(first * fps)})`);
  if (nearest > Math.round(last * fps)) bad(`the finished object must hold ${holdFrames(name, fps)} frames after the stop: the latest stop is ${last} s (frame ${Math.round(last * fps)})`);
  if (stopIndex(S, b) < 0) bad(`no sound event at the stop time ${nearest / fps} s: add ${nearest / fps} to events`);
}

/** the rules of object beat b on template `name`, reported with E(code, msg, beatId). endS = where the beat's frames end (a shot: the spec duration; a reel beat: its b) */
export function lintObject(S, b, name, E, { endS = specDuration(S) } = {}) {
  const say = (code) => (msg) => E(code, `beat ${b.id}: ${msg}`, b.id), bad = say('SHOT-OBJECT'), p = b.params;
  if (!isObject(p)) { bad('params must be an object with the value, unit and source'); return; }
  lintNumbers(name, p, bad);
  lintWords(name, p, bad);
  if (name === 'gauge3d') lintRange(p, bad); else lintCrop(S, p, bad);
  lintStop(S, b, name, endS, say('SHOT-STOP'));
}
