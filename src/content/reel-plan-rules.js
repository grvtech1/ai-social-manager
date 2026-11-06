// The rules a reel plan must satisfy (engine BAR.md + AUTHORING.md + lint.mjs / lint-v11.mjs), checked on the finished plan.
// reel-plan.js builds plans so that these rules hold by construction; this module is the independent
// check that proves it (and the guard for a plan someone edits by hand). Pure: no clock, no I/O after
// the contract file is read once. Numbers come from docs/RECIPES-CONTRACT.json (`bar`).
// Every finding has `rule` (ours), `severity` and `engineCode` (the code the engine lint gives the same fault, or null).
// Rules: COVERAGE ANCHOR HEADLINE CHIPSPOIL CHIPS NUMBERSRC PAYOFF NAMEDSRC STALEHEAD PARAMS EVENTRATE GAPSPAN
// LIGHTSHARE THEMEFLIP FLIPDENSITY TRACKER (errors); CTA_MISSING CHIP_UNSAID TRACKER_UNMATCHED TRACKER_ORDER QUOTEPUT OPINION (warnings).
// Verified against lint-spec v1.2-p0 without --probe (6 plans, 800 fuzz inputs); the probe rules and a render are not covered.
import fs from 'node:fs';

let contractCache = null;
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const own = (o, k) => Boolean(o) && typeof o === 'object' && Object.hasOwn(o, k);

export function loadContract() {
  contractCache ??= deepFreeze(JSON.parse(fs.readFileSync(new URL('../../docs/RECIPES-CONTRACT.json', import.meta.url), 'utf8')));
  return contractCache;
}

const r3 = (x) => Math.round(x * 1000) / 1000;
// A spoken word without case or edge punctuation: the engine's own `norm` (lint-v11.mjs).
export const bare = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}.,-]/gu, '').replace(/^[.,-]+|[.,-]+$/g, '');
// "1,500" -> "1500", "2.3x" -> "2.3", "1.5k" -> "1.5", "12%" -> "12".
export const normNumber = (s) => String(s).replace(/,/g, '').replace(/[A-Za-z%]+$/, '').replace(/\.$/, '');

// Numbers a viewer reads: 2 digits or more, or a decimal (engine numbersIn + isIndex).
export function numbersOnScreen(text) {
  return (String(text).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(normNumber).filter((n) => n.includes('.') || n.length >= 2);
}

export const parseRecipeRef = (ref) => {
  const m = typeof ref === 'string' ? /^([A-Za-z][A-Za-z0-9]*)@(\d+)$/.exec(ref) : null;
  return m ? { id: m[1], version: m[2] } : null;
};
export const recipeOf = (contract, id) => (own(contract.recipes, id) ? contract.recipes[id] : null);

// ---- the contract's small schema language (params and plan.json) ----
const TYPES = {
  string: [(x) => typeof x === 'string', 'a string'], number: [(x) => typeof x === 'number' && Number.isFinite(x), 'a number'],
  integer: [Number.isInteger, 'an integer'], boolean: [(x) => typeof x === 'boolean', 'true or false'],
  array: [Array.isArray, 'a list'], object: [(x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x), 'an object'],
  null: [(x) => x === null, 'null'],
};

function checkSchema(schema, v, path) {
  const types = [schema.type].flat();
  if (!types.some((t) => TYPES[t][0](v))) return [`${path} must be ${types.map((t) => TYPES[t][1]).join(' or ')}`];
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
  if (TYPES.object[0](v) && types.includes('object')) {
    const props = schema.properties ?? {};
    for (const k of schema.required ?? []) if (!own(v, k)) e.push(`${path}.${k} is required`);
    for (const k of Object.keys(v)) {
      if (own(props, k)) e.push(...checkSchema(props[k], v[k], `${path}.${k}`));
      else if (schema.additionalProperties !== true) e.push(`${path}.${k} is not allowed`);
    }
  }
  return e;
}

export const validateSchema = (schema, value) => checkSchema(schema, value, 'plan');

export function validateParams(contract, ref, params) {
  const r = parseRecipeRef(ref);
  if (!r) return [`"${ref}" is not a recipe id@version`];
  const recipe = recipeOf(contract, r.id);
  if (!recipe) return [`unknown recipe ${r.id}`];
  return own(recipe.versions, r.version) ? checkSchema(recipe.versions[r.version].params, params, 'params') : [`${r.id} has no version ${r.version}`];
}

// The engine's digits() of a string: "1,500" -> "1500", only numbers with 2 digits or a decimal count (lint-v11.mjs CHIPSPOIL).
export const engineDigits = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((t) => t.replace(/,/g, '')).filter((d) => d.length > 1 || d.includes('.'));

// The earliest time a chip may show, by the engine's own search: for each number of the chip, the FIRST spoken word that holds
// its digits anywhere in [a - 0.5, b + 4] across ALL caption units; the chip may show at most 0.3 s before it. -Infinity = no limit.
export function chipEarliest(timeline, chipText, a, b) {
  const words = timeline.caps.flatMap((c) => c.words);
  const limits = engineDigits(chipText).map((n) => words.find((w) => w.t >= a - 0.5 && w.t <= b + 4 && engineDigits(w.w).includes(n))).filter(Boolean).map((w) => w.t - 0.3);
  return limits.length ? Math.max(...limits) : -Infinity;
}

// ---- spoken words, payoff words (engine lint-v11.mjs) ----
const UNITS = new Set(['guna', 'doguni', 'teguni', 'gigawatt', 'megawatt', 'terawatt', 'kilowatt', 'watt-hour', 'watt', 'crore', 'lakh', 'hazaar', 'million', 'billion', 'trillion', 'percent', 'prashat']);
export const spokenIn = (timeline, a, b) => timeline.caps.flatMap((c) => c.words).filter((w) => w.t >= a - 0.02 && w.t < b).map((w) => ({ w: bare(w.w), t: w.t, raw: w.w }));
export const isPayoffWord = (w) => /\d/.test(w) || UNITS.has(w);

// Changes closer than minGap count once (engine changeClusterS).
export const debounce = (times, minGap) => [...times].sort((a, b) => a - b).reduce((acc, t) => (acc.length && t - acc.at(-1) < minGap ? acc : [...acc, t]), []);

// ---- plan statistics (same definition as the engine's changePoints: the first beat start is no change; tracker landings are) ----
export function planStats(plan, bar) {
  const duration = plan.duration;
  const slots = (plan.tracker?.slots ?? []).map((s) => s.at);
  const changes = [...plan.beats.slice(1).map((b) => b.from), ...plan.beats.flatMap((b) => b.events ?? []), ...slots].sort((a, b) => a - b);
  const counted = debounce(changes, bar.minChangeGapSec);
  const edges = [0, ...changes, duration];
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

const ENGINE = { NUMBERSRC: 'NUMBER', EVENTRATE: 'CHANGES', LIGHTSHARE: 'LIGHT', GAPSPAN: 'GAPSPAN', THEMEFLIP: 'THEMEFLIP', FLIPDENSITY: 'FLIPDENSITY', HEADLINE: 'HEADLINE', CHIPSPOIL: 'CHIPSPOIL', PAYOFF: 'PAYOFF', NAMEDSRC: 'NAMEDSRC', STALEHEAD: 'STALEHEAD', TRACKER: 'TRACKER' };
const issue = (rule, message, beat, severity = 'error', engineCode = ENGINE[rule] ?? null) => ({ rule, severity, engineCode, ...(beat ? { beat } : {}), message });
const heardLine = (timeline, b) => timeline.caps[b.line - 1]?.words;
const mid = (b) => (b.from + b.to) / 2;

function coverageRules({ plan, timeline }) {
  const out = [];
  const ids = new Set();
  plan.beats.forEach((b, i) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(b.id) || ids.has(b.id)) out.push(issue('COVERAGE', `Beat id "${b.id}" is not unique or not file-safe`, b.id, 'error', 'SPEC'));
    ids.add(b.id);
    if (!(b.to > b.from) || b.to - b.from < plan.bar.minBeatSec) out.push(issue('COVERAGE', `Beat ${b.id} is shorter than ${plan.bar.minBeatSec} s`, b.id, 'error', 'ORDER'));
    const prev = plan.beats[i - 1];
    if (i === 0 ? Math.abs(b.from) > 1e-6 : Math.abs(b.from - prev.to) > 1e-6) out.push(issue('COVERAGE', `Beat ${b.id} does not start where the one before ends`, b.id, 'error', 'GAP'));
    const chapter = plan.chapters.find((c) => mid(b) >= c.a - 1e-6 && mid(b) < c.b + 1e-6);
    if (!chapter || chapter.id !== b.chapter) out.push(issue('COVERAGE', `Beat ${b.id} says chapter "${b.chapter}" but its time is in "${chapter?.id}"`, b.id, 'error', 'CHAPTER'));
    const lens = [b.events?.length, b.eventWords?.length, b.eventKinds?.length];
    if (new Set(lens).size !== 1) out.push(issue('COVERAGE', `Beat ${b.id}: events, eventWords and eventKinds are parallel lists and must have the same length`, b.id, 'error', 'SPEC'));
  });
  if (!plan.beats.length || Math.abs(plan.beats.at(-1).to - plan.duration) > 1e-6) out.push(issue('COVERAGE', 'The beats do not end at the end of the reel', undefined, 'error', 'GAP'));
  const segs = Object.entries(timeline.segs);
  const same = segs.length === plan.chapters.length && segs.every(([id, [a, b]], i) => plan.chapters[i].id === id && Math.abs(plan.chapters[i].a - a) <= 0.02 && Math.abs(plan.chapters[i].b - b) <= 0.02);
  if (!same) out.push(issue('COVERAGE', 'The chapters must be the timeline segments (within 0.02 s)', undefined, 'error', 'CHAPTER'));
  plan.chapters.forEach((c, i) => {
    if (i && Math.abs(c.a - plan.chapters[i - 1].b) > 0.02) out.push(issue('COVERAGE', `Chapter ${c.id} must start where ${plan.chapters[i - 1].id} ends (chapters run back to back)`, undefined, 'error', 'CHAPTER'));
  });
  return out;
}

function headlineRules({ plan, timeline }) {
  const out = [];
  const { bar } = plan;
  for (const b of plan.beats) {
    const heard = heardLine(timeline, b);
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

// PAYOFF / NAMEDSRC / STALEHEAD exactly as lint-v11.mjs defines them (errors here; beat.spokenOnly declares a deliberate leave-out).
function textRules({ plan, timeline }) {
  const out = [];
  const { bar } = plan;
  for (const b of plan.beats) {
    const spoken = spokenIn(timeline, b.from, b.to);
    const hw = b.headline?.words ?? [];
    const hwNorm = hw.map((x) => bare(x.w));
    const payoff = spoken.filter((x) => isPayoffWord(x.w));
    const declared = new Set((b.spokenOnly ?? []).map(bare));
    const hasPay = hwNorm.some((h) => isPayoffWord(h) || payoff.some((p) => p.w === h));
    const open = payoff.filter((p) => !declared.has(p.w));
    if (open.length && !hasPay) out.push(issue('PAYOFF', `Beat ${b.id}: says ${[...new Set(open.map((p) => p.raw))].slice(0, 4).join(', ')} but the headline has none of them (put one in the headline or list them in spokenOnly)`, b.id));
    if (b.to - b.from >= bar.staleCheckMinBeatSec && spoken.length && hw.length && spoken.at(-1).t - hw.at(-1).t > bar.staleHeadlineSec) {
      out.push(issue('STALEHEAD', `Beat ${b.id}: the headline's last word is ${r3(spoken.at(-1).t - hw.at(-1).t)} s before the voice stops (max ${bar.staleHeadlineSec})`, b.id));
    }
    const said = spoken.map((x) => x.w).join(' ');
    const head = hwNorm.join(' ');
    for (const name of plan.namedSources ?? []) {
      const n = name.split(/\s+/).map(bare).join(' ');
      if (said.includes(n) && !head.includes(n)) out.push(issue('NAMEDSRC', `Beat ${b.id}: "${name}" is spoken but not in the headline`, b.id));
    }
  }
  return out;
}

function chipRules({ plan, timeline }) {
  const out = [];
  for (const b of plan.beats) {
    if ((b.chips ?? []).length > plan.bar.maxChipsPerBeat) out.push(issue('CHIPS', `Beat ${b.id}: ${b.chips.length} chips (max ${plan.bar.maxChipsPerBeat})`, b.id));
    for (const c of b.chips ?? []) {
      const spoken = (heardLine(timeline, b) ?? []).filter((w) => bare(w.w) === bare(c.word)).map((w) => w.t);
      if (!spoken.length) out.push(issue('CHIPSPOIL', `Beat ${b.id}: the chip word "${c.word}" is not spoken in this line`, b.id));
      else if (c.at + 0.0005 < Math.min(...spoken)) out.push(issue('CHIPSPOIL', `Beat ${b.id}: chip "${c.v}" shows ${r3(Math.min(...spoken) - c.at)} s before its spoken word`, b.id));
      if (c.at < b.from - 1e-6 || c.at > b.to + 1e-6) out.push(issue('CHIPSPOIL', `Beat ${b.id}: chip "${c.v}" is outside its beat`, b.id));
      const earliest = chipEarliest(timeline, c.v, b.from, b.to);
      if (c.at < earliest - 1e-6) out.push(issue('CHIPSPOIL', `Beat ${b.id}: chip "${c.v}" shows ${r3(earliest + 0.3 - c.at)} s before its digits are spoken (the engine looks from 0.5 s before to 4 s after the beat)`, b.id));
    }
  }
  return out;
}

const leaves = (v) => {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(leaves);
  return v && typeof v === 'object' ? Object.values(v).flatMap(leaves) : [];
};
// Numbers a source puts in the sources file: its list, plus the numbers inside its id and label (the file lists both).
export const sourceNumbers = (s) => [...s.numbers.map((n) => normNumber(n.n)), ...numbersOnScreen(`${s.id} ${s.label}`)];

// The engine NUMBER lint reads EVERY string of a beat: headline, chip v and s, all of params, tracker n.
// A number must come from a REAL source that covers the beat's line, or be listed as derived. Generated imagery is never proof.
function numberRules({ plan, sources }) {
  const out = [];
  const derived = new Set((plan.derived ?? []).map(normNumber));
  const numbersOf = (list, line) => new Set(list.filter((s) => s.lines.includes(line)).flatMap(sourceNumbers));
  const real = sources.filter((s) => s.origin !== 'generated');
  const generated = sources.filter((s) => s.origin === 'generated');
  for (const b of plan.beats) {
    const ok = numbersOf(real, b.line);
    const onlyGenerated = numbersOf(generated, b.line);
    const shown = [...(b.headline?.words ?? []).map((w) => w.w), ...(b.chips ?? []).flatMap((c) => [c.v, c.s]), ...leaves(b.params)];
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
    const recipe = r && recipeOf(contract, r.id);
    if (!recipe) continue;
    if (!allowed.includes(r.id)) out.push(issue('PARAMS', `Beat ${b.id}: recipe ${r.id} is not used in a ${plan.type} reel`, b.id));
    if (!recipe.themes.includes(b.theme)) out.push(issue('PARAMS', `Beat ${b.id}: the ${b.theme} theme is not allowed for recipe ${r.id}`, b.id));
    const times = r.id === 'checklist' ? (b.params?.items ?? []).map((x) => x?.at) : (b.params?.bars ?? []).map((x) => x?.at);
    for (const t of times) {
      if (typeof t === 'number' && t > b.to + 1e-6) out.push(issue('PARAMS', `Beat ${b.id}: an item ticks at ${t}, after the beat ends (a step from a later line is a spoiler)`, b.id));
      if (typeof t === 'number' && r.id !== 'checklist' && t < b.from - 1e-6) out.push(issue('PARAMS', `Beat ${b.id}: a bar starts before its beat`, b.id));
    }
    if (r.id === 'quoteCard' && b.params?.attribution && b.params?.mode === 'verbatim') out.push(issue('QUOTEPUT', `Beat ${b.id}: a verbatim quote of "${b.params.attribution}": check the words against the sources file`, b.id, 'warn'));
  }
  return out;
}

function paceRules({ plan }, stats) {
  const out = [];
  const { bar } = plan;
  if (stats.changesPerMin < bar.minChangesPerMin) out.push(issue('EVENTRATE', `${stats.changesPerMin} visible changes per minute (need ${bar.minChangesPerMin})`));
  const need = (bar.minChangesPerMin * bar.rollingWindowSec) / 60;
  if (stats.minChangesIn16s !== null && stats.minChangesIn16s < need) out.push(issue('EVENTRATE', `Only ${stats.minChangesIn16s} changes in the quietest ${bar.rollingWindowSec} s (need ${Math.ceil(need)})`));
  for (const g of stats.gaps.filter((x) => x.len > bar.maxSpanWithoutChangeSec + 1e-9)) {
    const b = plan.beats.find((x) => g.at >= x.from - 1e-6 && g.at < x.to) ?? plan.beats.at(-1);
    out.push(issue('GAPSPAN', `${r3(g.len)} s without a change from ${r3(g.at)} s (max ${bar.maxSpanWithoutChangeSec})`, b?.id));
  }
  return out;
}

function themeRules({ plan }, stats) {
  const out = [];
  const { bar } = plan;
  if (stats.lightShare < bar.lightShareMin || stats.lightShare > bar.lightShareMax) out.push(issue('LIGHTSHARE', `${Math.round(stats.lightShare * 100)} percent of the reel is light (need ${Math.round(bar.lightShareMin * 100)}-${Math.round(bar.lightShareMax * 100)})`));
  const flips = [];
  plan.beats.forEach((b, i) => {
    if (b.theme !== 'paper' && b.theme !== 'dark') out.push(issue('THEMEFLIP', `Beat ${b.id}: theme must be paper or dark`, b.id));
    if (i === 0 || b.theme === plan.beats[i - 1].theme) return;
    flips.push(b.from);
    if (b.in?.type !== 'crossfade' && b.in?.hard !== true) out.push(issue('THEMEFLIP', `Beat ${b.id}: a light/dark change needs a crossfade`, b.id));
    // Engine: the 4th change inside flipWindowSec (edge included) is an error.
    if (flips.length > bar.maxFlipsInWindow && b.from - flips.at(-(bar.maxFlipsInWindow + 1)) <= bar.flipWindowSec + 1e-9) out.push(issue('FLIPDENSITY', `Beat ${b.id}: more than ${bar.maxFlipsInWindow} light/dark changes in ${bar.flipWindowSec} s`, b.id));
  });
  return out;
}

function trackerRules({ plan }) {
  const out = [];
  if (!plan.tracker) return out;
  const { slots, requested } = plan.tracker;
  if (slots.length < 1 || slots.length > plan.bar.maxTrackerSlots) out.push(issue('TRACKER', `The tracker needs 1-${plan.bar.maxTrackerSlots} slots, not ${slots.length}`));
  slots.forEach((s, i) => {
    if (!(s.at >= 0 && s.at <= plan.duration)) out.push(issue('TRACKER', `Tracker slot ${i} has no valid time`, s.beat));
    if (i && s.at < slots[i - 1].at) out.push(issue('TRACKER', `Tracker slot ${i} lands before slot ${i - 1}`, s.beat));
  });
  const have = slots.map((s) => normNumber(s.n));
  const asked = (requested ?? []).map(normNumber);
  for (const n of asked.filter((x) => !have.includes(x))) out.push(issue('TRACKER_UNMATCHED', `Tracker slot ${n} was asked for but no sayable chip has that number`, undefined, 'warn'));
  if (asked.filter((x) => have.includes(x)).join() !== have.filter((x) => asked.includes(x)).join()) out.push(issue('TRACKER_ORDER', 'The tracker slots are in time order, which differs from the order asked for', undefined, 'warn'));
  return out;
}

function chipUnsaidRules({ plan, sources }) {
  const out = [];
  for (const s of sources.filter((x) => x.origin !== 'generated')) {
    for (const num of s.numbers.filter((x) => x.unit)) {
      const shown = plan.beats.some((b) => s.lines.includes(b.line) && b.chips.some((c) => c.sourceId === s.id && normNumber(c.n) === normNumber(num.n)));
      if (!shown) out.push(issue('CHIP_UNSAID', `Number ${num.n} ${num.unit} (${s.id}, lines ${s.lines.join(', ')}) has no chip: the voice never says it, its digits are spoken too close after the beat, or its beat already has ${plan.bar.maxChipsPerBeat} chips. Add \`say\` to the source if it is spoken in words`, undefined, 'warn'));
    }
  }
  return out;
}

function opinionRules({ plan }) {
  const lines = [...new Set(plan.beats.filter((b) => b.opinion).map((b) => b.line))];
  return lines.map((n) => issue('OPINION', `Line ${n} is an opinion and needs his OK before the video is made`, plan.beats.find((b) => b.line === n && b.opinion).id, 'warn'));
}

function ctaRules({ plan }) {
  if (!plan.cta) return [issue('CTA_MISSING', 'No "Comment KEYWORD" end card was found', undefined, 'warn')];
  const b = plan.beats.find((x) => x.id === plan.cta.beat);
  return b?.recipe.startsWith('keywordCTA@') && b.params.keyword === plan.cta.keyword ? [] : [issue('PARAMS', 'The CTA beat must be a keywordCTA with the same keyword', plan.cta.beat)];
}

export function checkPlan(plan, { timeline, sources = [], contract = loadContract() }) {
  const view = { ...plan, bar: contract.bar };
  const ctx = { plan: view, timeline, sources, contract };
  const stats = planStats(plan, contract.bar);
  const issues = [
    ...coverageRules(ctx), ...headlineRules(ctx), ...textRules(ctx), ...chipRules(ctx), ...numberRules(ctx), ...paramsRules(ctx),
    ...paceRules(ctx, stats), ...themeRules(ctx, stats), ...trackerRules(ctx), ...chipUnsaidRules(ctx), ...opinionRules(ctx), ...ctaRules(ctx),
  ];
  const { gaps, ...publicStats } = stats;
  return { ok: !issues.some((i) => i.severity === 'error'), issues, stats: publicStats };
}
