// The rules a reel plan must satisfy (engine BAR.md + AUTHORING.md), checked on the finished plan.
// reel-plan.js builds plans so that these rules hold by construction; this module is the independent
// check that proves it (and the guard for a plan someone edits by hand). Pure: no clock, no I/O after
// the contract file is read once. Numbers come from docs/RECIPES-CONTRACT.json (`bar`).
// Rule ids: COVERAGE, ANCHOR, HEADLINE, CHIPSPOIL, NUMBERSRC, PARAMS, EVENTRATE, GAPSPAN, LIGHTSHARE,
// THEMEFLIP, FLIPDENSITY (errors) and CTA_MISSING (warning).
import fs from 'node:fs';

let contractCache = null;
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };

export function loadContract() {
  contractCache ??= deepFreeze(JSON.parse(fs.readFileSync(new URL('../../docs/RECIPES-CONTRACT.json', import.meta.url), 'utf8')));
  return contractCache;
}

const r3 = (x) => Math.round(x * 1000) / 1000;
// A spoken word without case or edge punctuation, to compare a plan word with a heard word.
export const bare = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}.,-]/gu, '').replace(/[.,]+$/, '');
export const normNumber = (s) => String(s).replace(/,/g, '').replace(/\.$/, '');

// Numbers a viewer reads: 2 digits or more, or a decimal (BAR "numbers on screen"). "1,500" -> "1500".
export function numbersOnScreen(text) {
  return (String(text).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(normNumber).filter((n) => n.includes('.') || n.length >= 2);
}

export const parseRecipeRef = (ref) => {
  const m = typeof ref === 'string' ? /^([A-Za-z][A-Za-z0-9]*)@(\d+)$/.exec(ref) : null;
  return m ? { id: m[1], version: m[2] } : null;
};

// ---- the contract's small param-schema language ----
const TYPES = {
  string: [(x) => typeof x === 'string', 'a string'], number: [(x) => typeof x === 'number' && Number.isFinite(x), 'a number'],
  integer: [Number.isInteger, 'an integer'], boolean: [(x) => typeof x === 'boolean', 'true or false'],
  array: [Array.isArray, 'a list'], object: [(x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x), 'an object'],
};

function checkSchema(schema, v, path) {
  const [ok, what] = TYPES[schema.type];
  if (!ok(v)) return [`${path} must be ${what}`];
  const e = [];
  if (schema.enum && !schema.enum.includes(v)) e.push(`${path} must be one of ${schema.enum.join(', ')}`);
  if (typeof v === 'string') {
    if (schema.minLength !== undefined && v.length < schema.minLength) e.push(`${path} needs at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && v.length > schema.maxLength) e.push(`${path} is longer than ${schema.maxLength} characters`);
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) e.push(`${path} does not match the pattern ${schema.pattern}`);
  }
  if (typeof v === 'number') {
    if (schema.minimum !== undefined && v < schema.minimum) e.push(`${path} is below ${schema.minimum}`);
    if (schema.maximum !== undefined && v > schema.maximum) e.push(`${path} is above ${schema.maximum}`);
  }
  if (Array.isArray(v)) {
    if (schema.minItems !== undefined && v.length < schema.minItems) e.push(`${path} needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && v.length > schema.maxItems) e.push(`${path} has more than ${schema.maxItems} items`);
    if (schema.items) v.forEach((x, i) => e.push(...checkSchema(schema.items, x, `${path}[${i}]`)));
  }
  if (schema.type === 'object') {
    const props = schema.properties ?? {};
    for (const k of schema.required ?? []) if (!(k in v)) e.push(`${path}.${k} is required`);
    for (const [k, x] of Object.entries(v)) {
      if (props[k]) e.push(...checkSchema(props[k], x, `${path}.${k}`));
      else if (schema.additionalProperties !== true) e.push(`${path}.${k} is not allowed`);
    }
  }
  return e;
}

export function validateParams(contract, ref, params) {
  const r = parseRecipeRef(ref);
  if (!r) return [`"${ref}" is not a recipe id@version`];
  const recipe = contract.recipes[r.id];
  if (!recipe) return [`unknown recipe ${r.id}`];
  const version = recipe.versions[r.version];
  return version ? checkSchema(version.params, params, 'params') : [`${r.id} has no version ${r.version}`];
}

// ---- plan statistics ----
export function planStats(plan, bar) {
  const duration = plan.duration;
  const points = plan.beats.flatMap((b) => [b.from, ...(b.events ?? [])]).sort((a, b) => a - b);
  const counted = points.reduce((acc, t) => (acc.length && t - acc.at(-1) < bar.minChangeGapSec ? acc : [...acc, t]), []);
  const edges = [...points, duration];
  const gaps = edges.slice(1).map((t, i) => ({ at: edges[i], len: t - edges[i] }));
  let minInWindow = null;
  for (let s = 0; s + bar.rollingWindowSec <= duration + 1e-9; s += 1) {
    const n = counted.filter((t) => t >= s && t < s + bar.rollingWindowSec).length;
    minInWindow = minInWindow === null ? n : Math.min(minInWindow, n);
  }
  const light = plan.beats.filter((b) => b.theme === 'paper').reduce((sum, b) => sum + (b.to - b.from), 0);
  return {
    beats: plan.beats.length, changes: counted.length, changesPerMin: Math.round((counted.length / duration) * 600) / 10,
    minChangesIn16s: minInWindow, maxGapSec: r3(Math.max(0, ...gaps.map((g) => g.len))), gaps,
    lightShare: r3(light / duration), darkBeats: plan.beats.filter((b) => b.theme === 'dark').length,
  };
}

const issue = (rule, message, beat, severity = 'error') => ({ rule, severity, ...(beat ? { beat } : {}), message });
const linesOf = (plan, timeline, b) => timeline.caps[b.line - 1]?.words;
const mid = (b) => (b.from + b.to) / 2;

function coverageRules({ plan, timeline }) {
  const out = [];
  const ids = new Set();
  plan.beats.forEach((b, i) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(b.id) || ids.has(b.id)) out.push(issue('COVERAGE', `Beat id "${b.id}" is not unique or not file-safe`, b.id));
    ids.add(b.id);
    if (!(b.to > b.from)) out.push(issue('COVERAGE', `Beat ${b.id} has no length`, b.id));
    const prev = plan.beats[i - 1];
    if (i === 0 ? Math.abs(b.from) > 1e-6 : Math.abs(b.from - prev.to) > 1e-6) out.push(issue('COVERAGE', `Beat ${b.id} does not start where the one before ends`, b.id));
    const chapter = plan.chapters.find((c) => mid(b) >= c.a - 1e-6 && mid(b) < c.b + 1e-6);
    if (!chapter || chapter.id !== b.chapter) out.push(issue('COVERAGE', `Beat ${b.id} says chapter "${b.chapter}" but its time is in "${chapter?.id}"`, b.id));
  });
  if (!plan.beats.length || Math.abs(plan.beats.at(-1).to - plan.duration) > 1e-6) out.push(issue('COVERAGE', 'The beats do not end at the end of the reel'));
  const segs = Object.entries(timeline.segs);
  const same = segs.length === plan.chapters.length && segs.every(([id, [a, b]], i) => plan.chapters[i].id === id && Math.abs(plan.chapters[i].a - a) <= 0.02 && Math.abs(plan.chapters[i].b - b) <= 0.02);
  if (!same) out.push(issue('COVERAGE', 'The chapters must be the timeline segments (within 0.02 s)'));
  return out;
}

function anchorAndHeadlineRules({ plan, timeline, bar }) {
  const out = [];
  for (const b of plan.beats) {
    const heard = linesOf(plan, timeline, b);
    if (!heard) { out.push(issue('ANCHOR', `Beat ${b.id} names line ${b.line}, which does not exist`, b.id)); continue; }
    if (!heard.some((w) => w.w === b.anchor?.w && w.t === b.anchor?.t) || b.anchor.t < b.from - 1e-6 || b.anchor.t >= b.to) out.push(issue('ANCHOR', `Beat ${b.id}: the anchor must be a word spoken inside the beat`, b.id));
    const words = b.headline?.words ?? [];
    const first = heard.findIndex((w) => w.t === words[0]?.t && w.w === words[0]?.w);
    const run = first >= 0 && words.every((w, i) => heard[first + i]?.w === w.w && heard[first + i]?.t === w.t);
    const breaks = words.flatMap((w, i) => (w.br ? [i] : []));
    const lineSizes = breaks.length === 1 ? [breaks[0] + 1, words.length - breaks[0] - 1] : [words.length];
    const problems = [
      [words.length < bar.headlineWordsMin || words.length > bar.headlineWordsMax, `${words.length} words (need ${bar.headlineWordsMin}-${bar.headlineWordsMax})`],
      [!run, 'the words are not a consecutive run of one caption unit with the spoken times'],
      [words.filter((w) => w.key).length !== 1, 'a headline needs exactly one key word'],
      [breaks.length > 1 || lineSizes.some((n) => n < 2), 'at most two lines and no one-word line'],
      [words.some((w) => w.t < b.from - 1e-6 || w.t >= b.to), 'a headline word is spoken outside the beat'],
    ];
    for (const [bad, why] of problems) if (bad) out.push(issue('HEADLINE', `Beat ${b.id}: ${why}`, b.id));
  }
  return out;
}

function chipRules({ plan, timeline }) {
  const out = [];
  for (const b of plan.beats) {
    for (const c of b.chips ?? []) {
      const spoken = (linesOf(plan, timeline, b) ?? []).filter((w) => bare(w.w) === bare(c.word)).map((w) => w.t);
      if (!spoken.length) out.push(issue('CHIPSPOIL', `Beat ${b.id}: the chip word "${c.word}" is not spoken in this line`, b.id));
      else if (c.at + 0.0005 < Math.min(...spoken)) out.push(issue('CHIPSPOIL', `Beat ${b.id}: chip "${c.v}" shows ${r3(Math.min(...spoken) - c.at)} s before its spoken word`, b.id));
      if (c.at < b.from - 1e-6 || c.at > b.to + 1e-6) out.push(issue('CHIPSPOIL', `Beat ${b.id}: chip "${c.v}" is outside its beat`, b.id));
    }
  }
  return out;
}

// Params that are names, code or a source label (its year is part of the label), not claims.
const SKIP_KEYS = new Set(['sourceId', 'host', 'command', 'keyword', 'target', 'camera', 'subject', 'attribution']);
const strings = (v, key = '') => {
  if (SKIP_KEYS.has(key)) return [];
  if (typeof v === 'string') return [v];
  if (typeof v === 'number') return [String(v)];
  if (Array.isArray(v)) return v.flatMap((x) => strings(x));
  return v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => strings(x, k)) : [];
};

// Every number on screen must come from a REAL source that covers the beat's line, or be listed as derived.
// Generated imagery or generated numbers are never proof (same rule as shot-plan.js).
function numberRules({ plan, sources }) {
  const out = [];
  const derived = new Set((plan.derived ?? []).map(normNumber));
  const numbersOf = (list, line) => new Set(list.filter((s) => s.lines.includes(line)).flatMap((s) => s.numbers.map((n) => normNumber(n.n))));
  const real = sources.filter((s) => s.origin !== 'generated');
  const generated = sources.filter((s) => s.origin === 'generated');
  for (const b of plan.beats) {
    const ok = numbersOf(real, b.line);
    const onlyGenerated = numbersOf(generated, b.line);
    const shown = [...(b.headline?.words ?? []).map((w) => w.w), ...(b.chips ?? []).map((c) => c.v), ...strings(b.params)];
    for (const n of new Set(shown.flatMap(numbersOnScreen))) {
      if (ok.has(n) || derived.has(n)) continue;
      out.push(issue('NUMBERSRC', onlyGenerated.has(n)
        ? `Beat ${b.id}: ${n} comes only from generated imagery, which is never proof`
        : `Beat ${b.id}: ${n} is on screen but has no source and is not listed as derived`, b.id));
    }
  }
  const everywhere = new Set(real.flatMap((s) => s.numbers.map((n) => normNumber(n.n))));
  for (const slot of plan.tracker?.slots ?? []) {
    for (const n of numbersOnScreen(slot.n)) if (!everywhere.has(n) && !derived.has(n)) out.push(issue('NUMBERSRC', `Tracker shows ${n} without a source or a derived entry`, slot.beat));
  }
  return out;
}

function paramsRules({ plan, contract }) {
  const out = [];
  const allowed = contract.reelTypes[plan.type]?.recipes ?? [];
  for (const b of plan.beats) {
    for (const e of validateParams(contract, b.recipe, b.params)) out.push(issue('PARAMS', `Beat ${b.id}: ${e}`, b.id));
    const r = parseRecipeRef(b.recipe);
    if (!r || !contract.recipes[r.id]) continue;
    if (!allowed.includes(r.id)) out.push(issue('PARAMS', `Beat ${b.id}: recipe ${r.id} is not used in a ${plan.type} reel`, b.id));
    if (!contract.recipes[r.id].themes.includes(b.theme)) out.push(issue('PARAMS', `Beat ${b.id}: the ${b.theme} theme is not allowed for recipe ${r.id}`, b.id));
  }
  return out;
}

function paceRules({ plan, bar }, stats) {
  const out = [];
  if (stats.changesPerMin < bar.minChangesPerMin) out.push(issue('EVENTRATE', `${stats.changesPerMin} visible changes per minute (need ${bar.minChangesPerMin})`));
  const need = (bar.minChangesPerMin * bar.rollingWindowSec) / 60;
  if (stats.minChangesIn16s !== null && stats.minChangesIn16s < need) out.push(issue('EVENTRATE', `Only ${stats.minChangesIn16s} changes in the quietest ${bar.rollingWindowSec} s (need ${Math.ceil(need)})`));
  for (const g of stats.gaps.filter((x) => x.len > bar.maxSpanWithoutChangeSec + 1e-9)) {
    const b = plan.beats.find((x) => g.at >= x.from - 1e-6 && g.at < x.to) ?? plan.beats.at(-1);
    out.push(issue('GAPSPAN', `${r3(g.len)} s without a change from ${r3(g.at)} s (max ${bar.maxSpanWithoutChangeSec})`, b?.id));
  }
  return out;
}

function themeRules({ plan, bar }, stats) {
  const out = [];
  if (stats.lightShare < bar.lightShareMin || stats.lightShare > bar.lightShareMax) out.push(issue('LIGHTSHARE', `${Math.round(stats.lightShare * 100)} percent of the reel is light (need ${Math.round(bar.lightShareMin * 100)}-${Math.round(bar.lightShareMax * 100)})`));
  const flips = [];
  plan.beats.forEach((b, i) => {
    if (b.theme !== 'paper' && b.theme !== 'dark') out.push(issue('THEMEFLIP', `Beat ${b.id}: theme must be paper or dark`, b.id));
    if (i === 0 || b.theme === plan.beats[i - 1].theme) return;
    flips.push(b.from);
    if (b.in?.type !== 'crossfade' && b.in?.hard !== true) out.push(issue('THEMEFLIP', `Beat ${b.id}: a light/dark change needs a crossfade`, b.id));
    if (flips.filter((t) => t > b.from - bar.flipWindowSec).length > bar.maxFlipsInWindow) out.push(issue('FLIPDENSITY', `Beat ${b.id}: more than ${bar.maxFlipsInWindow} light/dark changes in ${bar.flipWindowSec} s`, b.id));
  });
  return out;
}

function ctaRules({ plan }) {
  if (!plan.cta) return [issue('CTA_MISSING', 'No "Comment KEYWORD" end card was found', undefined, 'warn')];
  const b = plan.beats.find((x) => x.id === plan.cta.beat);
  return b?.recipe.startsWith('keywordCTA@') && b.params.keyword === plan.cta.keyword ? [] : [issue('PARAMS', 'The CTA beat must be a keywordCTA with the same keyword', plan.cta.beat)];
}

export function checkPlan(plan, { timeline, sources = [], contract = loadContract() }) {
  const ctx = { plan, timeline, sources, contract, bar: contract.bar };
  const stats = planStats(plan, contract.bar);
  const issues = [
    ...coverageRules(ctx), ...anchorAndHeadlineRules(ctx), ...chipRules(ctx), ...numberRules(ctx),
    ...paramsRules(ctx), ...paceRules(ctx, stats), ...themeRules(ctx, stats), ...ctaRules(ctx),
  ];
  const { gaps, ...publicStats } = stats;
  return { ok: !issues.some((i) => i.severity === 'error'), issues, stats: publicStats };
}
