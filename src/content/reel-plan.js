// Reel-type planner: a numbered script + the word timeline + sources + a reel type -> plan.json (beats with
// recipe ids, anchors, chips, tracker, CTA, light/dark rhythm). Pure: same input -> byte-identical output.
// The plan is lint-clean by construction (reel-plan-rules.js checks it independently and the result is
// returned as `plan.lint`). It never turns generated imagery into proof: a number is shown only from a
// real source that covers its line (same rule as shot-plan.js). Verified against lint-spec v1.2-p0 without --probe
// (6 plans, 800 fuzz inputs); the probe rules and a render are not covered.
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { canonicalJson, sha256 } from '../core/util.js';
import { bare, checkPlan, chipEarliest, debounce, engineDigits, isPayoffWord, loadContract, normNumber, numbersOnScreen, recipeOf, sourceNumbers, spokenIn } from './reel-plan-rules.js';

const r3 = (x) => Math.round(x * 1000) / 1000;
const pad2 = (n) => String(n).padStart(2, '0');
const clip = (s, n) => (s.length > n ? s.slice(0, n).trim() : s);

// ---- script ----
export function parseScript(markdown) {
  const rows = String(markdown).replace(/\r/g, '').split('\n');
  const title = rows.map((r) => /^##\s+(?!#)(.+)$/.exec(r)?.[1]).find(Boolean);
  if (!title) throw invalid('The script needs a "## title" line');
  const units = []; const lines = [];
  for (const row of rows) {
    if (/^###\s+/.test(row)) { units.push({ title: row.replace(/^###\s+/, '').trim(), lines: 0 }); continue; }
    const m = /^(\d+)\.\s+(.*)$/.exec(row.trim());
    if (!m) continue;
    if (!units.length) units.push({ title: '', lines: 0 });
    const raw = m[2];
    const text = raw.replace(/\[OPINION[^\]]*\]\s*/i, '').replace(/★/g, '').replace(/\*([^*]+)\*/g, '$1').replace(/\s+/g, ' ').trim();
    lines.push({ n: lines.length + 1, text, unit: units.length, star: raw.includes('★'), opinion: /\[OPINION/i.test(raw) });
    units[units.length - 1] = { ...units[units.length - 1], lines: units.at(-1).lines + 1 };
  }
  if (!lines.length) throw invalid('The script needs numbered lines like "1. text"');
  return { title: title.trim(), units, lines };
}

// ---- input ----
const num = z.number();
const id = z.string().regex(/^[a-z0-9-]{1,40}$/);
const timelineSchema = z.looseObject({
  dur: num.positive(), segs: z.record(z.string(), z.tuple([num, num])),
  caps: z.array(z.looseObject({ a: num.min(0), b: num.positive(), words: z.array(z.looseObject({ t: num.min(0), w: z.string().min(1).max(100) })).min(2).max(300) })).min(1).max(400),
});
const sourceNumber = z.strictObject({
  n: z.string().regex(/^\d[\d,]*(\.\d+)?[A-Za-z%]{0,3}$/).max(12), unit: z.string().max(12).optional(),
  say: z.string().min(1).max(60).optional(), sayIndex: z.number().int().min(0).max(5).optional(),
}).refine((x) => x.sayIndex === undefined || x.sayIndex < (x.say ?? '').split(/\s+/).filter(Boolean).length, { message: 'sayIndex must point at a word inside the say phrase' });
const sourceSchema = z.strictObject({
  id, label: z.string().min(1).max(60), lines: z.array(z.number().int().min(1)).min(1),
  names: z.array(z.string().min(1).max(40)).default([]), origin: z.enum(['real', 'generated']),
  numbers: z.array(sourceNumber).max(50),
});
const dataSchema = z.strictObject({
  derived: z.array(z.string().max(12)).default([]),
  tracker: z.strictObject({ title: z.string().max(40).optional(), icon: z.string().max(20).optional(), slots: z.array(z.string().max(12)).max(5).optional() }).default({}),
  hints: z.record(z.string().regex(/^\d+$/), z.strictObject({ recipe: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,29}$/), params: z.record(z.string(), z.any()) })).default({}),
}).default({ derived: [], tracker: {}, hints: {} });
const inputSchema = z.strictObject({
  type: z.enum(['stat', 'news', 'launch', 'hack']), script: z.string().min(1).max(100000),
  timeline: timelineSchema, sources: z.array(sourceSchema).max(100).default([]), data: dataSchema,
});

function checkTimeline(t, bar) {
  const segs = Object.entries(t.segs);
  if (!segs.length) throw invalid('The timeline needs at least one segment (timeline.segs) for the chapter strip');
  if (t.dur > bar.maxDurationSec) throw invalid(`The reel is longer than ${bar.maxDurationSec} s`);
  const end = t.caps.at(-1).b;
  if (t.dur < end - 0.05 || t.dur > end + bar.maxTrailAfterLastCaptionSec) throw invalid(`The timeline length (${t.dur} s) must end within ${bar.maxTrailAfterLastCaptionSec} s after the last caption unit (${end} s)`);
  for (const [sid, [a, b]] of segs) if (!(a >= 0 && b > a && b <= t.dur + 0.02)) throw invalid(`Segment "${sid}" must satisfy 0 <= a < b <= the reel length`);
}

const RESERVED_SEGS = ['__proto__', 'constructor', 'prototype'];

function readInput(raw, bar) {
  const segNames = raw?.timeline?.segs && typeof raw.timeline.segs === 'object' ? Object.keys(raw.timeline.segs) : [];
  const reserved = segNames.find((n) => RESERVED_SEGS.includes(n));
  if (reserved) throw invalid(`The segment name "${reserved}" is reserved: name the chapter something else`);
  const p = inputSchema.safeParse(raw);
  if (!p.success) {
    const why = p.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    throw invalid(`The reel plan input is invalid (${why})`, p.error.issues.map(({ path, message }) => ({ path, message })));
  }
  const input = p.data;
  const script = parseScript(input.script);
  const { caps } = input.timeline;
  caps.forEach((c, i) => {
    if ((i && c.a < caps[i - 1].b - 1e-6) || c.words.some((w, k) => k && w.t < c.words[k - 1].t)) throw invalid('Caption units and their words must be in time order and must not overlap');
  });
  checkTimeline(input.timeline, bar);
  if (script.lines.length !== caps.length) throw invalid(`The script has ${script.lines.length} numbered lines but the timeline has ${caps.length} caption units: they must match one to one`);
  const ids = input.sources.map((s) => s.id);
  const twice = ids.find((x, i) => ids.indexOf(x) !== i);
  if (twice) throw invalid(`Source ids must be unique (${twice} is used twice)`);
  for (const s of input.sources) for (const n of s.lines) if (n > caps.length) throw invalid(`Source "${s.id}" names line ${n}, but the script has ${caps.length} lines`);
  return { input, script };
}

// ---- beats: split every caption unit into 2-3.5 s beats on word boundaries ----
function splitCap(cap, end, bar) {
  const { words } = cap;
  const span = end - cap.a;
  let n = Math.max(1, Math.round(span / 2.8));
  if (span / n > bar.beatSecMax) n += 1;
  n = Math.min(n, Math.max(1, Math.floor(words.length / 2)));
  const starts = [0];
  for (let k = 1; k < n; k += 1) {
    const lo = starts.at(-1) + 2; const hi = words.length - 2 * (n - k);
    const target = cap.a + (k * span) / n;
    let best = -1;
    for (let j = lo; j <= hi; j += 1) if (best < 0 || Math.abs(words[j].t - target) < Math.abs(words[best].t - target)) best = j;
    if (best < 0) break;
    starts.push(best);
  }
  return starts.map((s, k) => {
    const next = starts[k + 1];
    const edge = (j) => r3(words[j].t - Math.min(0.2, (words[j].t - words[j - 1].t) / 2));
    return { from: k === 0 ? cap.a : edge(s), to: next === undefined ? end : edge(next), words: words.slice(s, next) };
  });
}

// ---- chips: a sourced number with a unit, shown on its spoken word (a Hinglish `say` phrase may have several words) ----
function lineChips(line, cap, sources) {
  const chips = [];
  for (const s of sources.filter((x) => x.origin === 'real' && x.lines.includes(line))) {
    for (const entry of s.numbers.filter((x) => x.unit)) {
      const phrase = entry.say ? entry.say.split(/\s+/).map(bare) : null;
      const at = phrase
        ? cap.words.findIndex((_, i) => phrase.every((p, k) => bare(cap.words[i + k]?.w ?? '') === p))
        : cap.words.findIndex((w) => normNumber(bare(w.w)) === normNumber(entry.n));
      if (at < 0) continue; // the voice never says it: no chip, so nothing is given away (the rules report CHIP_UNSAID)
      const v = ['x', '%'].includes(entry.unit) ? `${entry.n}${entry.unit}` : `${entry.n} ${entry.unit}`;
      // A number said in words AND as digits in this line: the chip goes on the digit word (the engine measures CHIPSPOIL from it).
      const digitWord = cap.words.find((w) => engineDigits(w.w).some((d) => engineDigits(v).includes(d)));
      const word = digitWord ?? cap.words[at + (phrase ? entry.sayIndex ?? 0 : 0)];
      chips.push({ v, n: entry.n, u: entry.unit, s: s.label, sourceId: s.id, at: word.t, word: bare(word.w) });
    }
  }
  return chips.sort((a, b) => a.at - b.at);
}

// ---- headline: 2-7 words, a consecutive run of one caption unit, one key word ----
function pickKey(words, chips, sourced, names) {
  const aliases = new Set(chips.map((c) => c.word));
  const weight = (w) => {
    const digits = numbersOnScreen(w.w);
    if (digits.length) return digits.every((d) => sourced.has(d)) ? 100 : -1000;
    if (aliases.has(bare(w.w))) return 95;
    return names.some((nm) => nm.split(' ').includes(bare(w.w))) ? 60 : 10 + Math.min(bare(w.w).length, 12);
  };
  return words.reduce((best, w, i) => (weight(w) > weight(words[best]) ? i : best), 0);
}

// The window with the fewest broken text rules wins (unsourced number 1000, stale 100, named source 10, payoff 5,
// key word 3); then whole clauses (start after a comma or full stop, end on one: never the tail "hai, AI ka"); then a length
// near 5 with the key near the end. Payoff words left out are listed in spokenOnly.
function pickHeadline(b, key, ctx) {
  const { words } = b;
  const { bar, sourced, names, spoken } = ctx;
  const edge = (w) => /[,.;:!?]$/.test(w);
  const said = spoken.map((x) => x.w).join(' ');
  const payoff = spoken.some((x) => isPayoffWord(x.w) && !numbersOnScreen(x.raw).some((d) => !sourced.has(d)));
  const stale = b.to - b.from >= bar.staleCheckMinBeatSec && spoken.length;
  const score = (s, len) => {
    const win = words.slice(s, s + len);
    const text = win.map((w) => bare(w.w)).join(' ');
    const bad = win.filter((w) => numbersOnScreen(w.w).some((d) => !sourced.has(d))).length * 1000
      + (stale && spoken.at(-1).t - win.at(-1).t > bar.staleHeadlineSec ? 100 : 0)
      + names.filter((nm) => said.includes(nm) && !text.includes(nm)).length * 10
      + (payoff && !win.some((w) => isPayoffWord(bare(w.w))) ? 5 : 0) + (s <= key && key < s + len ? 0 : 3);
    const startsClause = s === 0 ? !ctx.prevWord || edge(ctx.prevWord.w) : edge(words[s - 1].w);
    const endsClause = edge(win.at(-1).w) || (s + len === words.length && ctx.lastOfCap);
    const clauseMiss = (startsClause ? 0 : 1) + (endsClause ? 0 : 1) + (edge(win[0].w) ? 2 : 0);
    return [bad, clauseMiss, Math.abs(len - 5), s <= key && key < s + len ? Math.abs(key - s - (len - 2)) : 99, s];
  };
  const less = (x, y) => { const i = x.findIndex((v, k) => v !== y[k]); return i >= 0 && x[i] < y[i]; };
  let best = null;
  for (let len = Math.min(bar.headlineWordsMax, words.length); len >= bar.headlineWordsMin; len -= 1) {
    for (let s = 0; s + len <= words.length; s += 1) {
      const sc = score(s, len);
      if (!best || less(sc, best.sc)) best = { s, len, sc };
    }
  }
  return best;
}

function headlineWords(words, s, len, key) {
  const brAt = len >= 4 ? Math.ceil(len / 2) - 1 : -1;
  return words.slice(s, s + len).map((w, i) => ({ w: w.w, t: w.t, ...(s + i === key ? { key: true } : {}), ...(i === brAt ? { br: true } : {}) }));
}

// ---- recipes ----
const CTA_RE = /\b[Cc]omment\s+(?:mein\s+|me\s+)?([A-Z][A-Z0-9]{1,15})\b/;
const HOST_RE = /\b([a-z0-9-]+\.(?:com|ai|io|dev|in|app|org|net|co))\b/i;
const PROP_BY_WORD = { bijli: 'bulb', watt: 'gauge', megawatt: 'gauge', gigawatt: 'gauge', terawatt: 'gauge', data: 'server', centers: 'server', phone: 'phone', laptop: 'laptop', computer: 'laptop', chip: 'chip', cloud: 'cloud', battery: 'battery', duniya: 'globe', india: 'globe' };
const latest = (contract, rid) => `${rid}@${recipeOf(contract, rid) ? Math.max(...Object.keys(recipeOf(contract, rid).versions).map(Number)) : 1}`;
const side = (c) => ({ value: c.n, unit: c.u, label: clip(c.s.split(',')[0], 24), sourceId: c.sourceId });
const heroParams = (key, heard, index) => ({
  subject: clip(bare(key.w).replace(/[^\p{L}]/gu, '') || 'scene', 40), camera: ['push', 'orbit', 'rise'][index % 3],
  prop: heard.map((w) => PROP_BY_WORD[w]).find(Boolean) ?? 'abstract',
});
// A checklist step label: the first words of the line, without any word that holds a digit (no number can go unsourced).
const stepLabel = (text) => clip(text.replace(/[`*]/g, '').split(/\s+/).filter((w) => !/\d/.test(w)).slice(0, 5).join(' '), 40) || 'step';

function chooseRecipe(c) {
  const { contract, allowed, text, chips, headline, key, names, prev, index, sourced } = c;
  const use = (rid, params) => (allowed.includes(rid) ? { recipe: latest(contract, rid), params } : null);
  const clean = (s) => numbersOnScreen(s).every((n) => sourced.has(n));
  const host = HOST_RE.exec(text)?.[1];
  const code = /`([^`]{1,80})`/.exec(text)?.[1];
  const headlineText = clip(headline.map((w) => w.w).join(' '), 120);
  const name = names.find((s) => s.names.some((nm) => ` ${c.heard} `.includes(` ${nm.toLowerCase()} `)));
  const items = c.unitLines.slice(-6).map((l) => ({ text: stepLabel(l.text), at: l.at }));
  const repeat = prev.length >= 2 && prev.slice(-2).every((p) => p === 'hero3d');
  return (c.hint && { recipe: latest(contract, c.hint.recipe), params: c.hint.params })
    || (c.ctaKeyword && use('keywordCTA', { keyword: c.ctaKeyword, disclosure: true }))
    || (host && clean(host) && use('browserCursor', { host: host.toLowerCase(), action: /\b(click|dabao|press|tap)\b/i.test(text) ? 'click' : 'type' }))
    || (code && clean(code) && use('terminal', { command: code }))
    || (c.type === 'hack' && c.unitTotal >= 3 && use('checklist', { items, active: items.length - 1 }))
    || (chips.length >= 2 && use('compare', { left: side(chips[0]), right: side(chips[1]) }))
    || (chips.length === 1 && use('bigNumber', { value: chips[0].n, unit: chips[0].u, sourceId: chips[0].sourceId }))
    || (name && use('quoteCard', { text: headlineText, attribution: clip(name.label, 60), sourceId: name.id, mode: 'paraphrase' }))
    || (repeat && use('quoteCard', { text: headlineText, mode: 'paraphrase' }))
    || use('hero3d', heroParams(key, c.heardList, index));
}

// Drawn terminals are dark-only. Keep them while the forced dark time fits the dark target; the rest become a hero3d beat.
function capForcedDark(built, contract, total, heroOf) {
  const budget = contract.bar.darkTargetShare * total;
  let used = 0;
  return built.map((b, i) => {
    if (!b.recipe.startsWith('terminal@')) return b;
    used += b.to - b.from;
    return used <= budget ? b : { ...b, recipe: latest(contract, 'hero3d'), params: heroOf(b, i) };
  });
}

// ---- rhythm: light/dark by error diffusion toward the dark target, with a crossfade on every change ----
const DARK_PREFERRED = new Set(['bigNumber', 'compare', 'hero3d', 'terminal']);
function assignThemes(beats, contract) {
  const { bar } = contract;
  const themesOf = (b) => recipeOf(contract, b.recipe.split('@')[0])?.themes ?? ['paper', 'dark'];
  const forced = beats.filter((b) => themesOf(b).length === 1);
  const forcedDark = forced.filter((b) => themesOf(b)[0] === 'dark').reduce((sum, b) => sum + (b.to - b.from), 0);
  const total = beats.at(-1).to;
  const optional = total - forced.reduce((sum, b) => sum + (b.to - b.from), 0);
  // Diffuse the dark time left after the beats that must be dark over the free beats.
  const ratio = optional > 0 ? Math.max(0, bar.darkTargetShare * total - forcedDark) / optional : 0;
  const dwell = Math.min(bar.minThemeDwellSec, 0.12 * total); // a very short reel gets shorter runs
  return beats.reduce((s, b, i) => {
    const rid = b.recipe.split('@')[0];
    const themes = themesOf(b);
    const dur = b.to - b.from;
    const free = themes.length > 1;
    const deficit = ratio * (s.opt + dur) - s.optDark;
    const wantDark = i > 0 && deficit >= dur * (DARK_PREFERRED.has(rid) ? 0.4 : 0.5) && s.dark + dur <= bar.darkCeilingShare * b.to;
    const prev = s.out.at(-1)?.theme ?? 'paper';
    // A free beat that follows a free beat keeps the theme until it has lasted minThemeDwellSec: runs, not flicker.
    const held = i > 0 && s.prevFree && b.from - s.since < dwell && themes.includes(prev);
    const want = !free ? themes[0] : held ? prev : wantDark ? 'dark' : 'paper';
    // Never a 4th change inside flipWindowSec when staying is allowed (a drawn terminal can force one; the rules report it).
    const crowded = s.flips.filter((t) => t >= b.from - bar.flipWindowSec).length >= bar.maxFlipsInWindow;
    const theme = free && want !== prev && crowded && themes.includes(prev) ? prev : want;
    const changes = i > 0 && theme !== prev;
    return {
      since: changes ? b.from : s.since, prevFree: free, flips: changes ? [...s.flips, b.from] : s.flips,
      dark: s.dark + (theme === 'dark' ? dur : 0), opt: s.opt + (free ? dur : 0), optDark: s.optDark + (free && theme === 'dark' ? dur : 0),
      out: [...s.out, { theme, ...(changes ? { in: { type: 'crossfade', dur: bar.crossfadeSec } } : {}) }],
    };
  }, { dark: 0, opt: 0, optDark: 0, since: 0, prevFree: false, flips: [], out: [] }).out;
}

// ---- events: content first (the anchor word, each chip), then fillers on content-word onsets only until the target
// rate is reached and no span is longer than plannedMaxSpanSec. Parallel lists say which word / kind changes. ----
function planEvents(beats, slotTimes, bar) {
  const pts = beats.map((b) => {
    const marks = [{ t: b.anchor.t, kind: 'anchor', word: b.anchor.w }, ...b.chips.map((c) => ({ t: c.at, kind: 'chip', word: c.word }))]
      .filter((m) => m.t > b.from + 0.45 && m.t < b.to - 0.45).sort((x, y) => x.t - y.t || (x.kind === 'chip' ? -1 : 1));
    return marks.reduce((acc, m) => (m.t - (acc.at(-1)?.t ?? b.from) >= 0.45 ? [...acc, m] : acc), []);
  });
  const all = () => debounce([...beats.slice(1).map((x) => x.from), ...pts.flatMap((p) => p.map((m) => m.t)), ...slotTimes], bar.minChangeGapSec);
  const total = beats.at(-1).to;
  const need = Math.ceil((bar.minChangesPerMin * bar.rollingWindowSec) / 60);
  // The first start of the quietest rolling window, or -1 when every window already has enough changes.
  const sparse = () => {
    const t = all();
    let worst = { n: Infinity, s: -1 };
    for (let s = 0; s + bar.rollingWindowSec <= total + 1e-9; s += 1) {
      const n = t.filter((x) => x >= s && x < s + bar.rollingWindowSec).length;
      if (n < worst.n) worst = { n, s };
    }
    return worst.n < need ? worst.s : -1;
  };
  // The longest quiet gap, optionally only where it overlaps the window [lo, hi).
  const biggest = (lo = -Infinity, hi = Infinity) => beats.reduce((best, b, i) => {
    const edges = [b.from, ...pts[i].map((m) => m.t), b.to];
    return edges.slice(1).reduce((acc, q, k) => (q - edges[k] > acc.len && q > lo && edges[k] < hi ? { len: q - edges[k], i, p: edges[k], q } : acc), best);
  }, { len: 0 });
  const rate = () => (all().length * 60) / total;
  for (let guard = 0; guard < 4 * beats.length + 400; guard += 1) {
    const quiet = sparse();
    const global = biggest();
    const spanTooLong = global.len > bar.plannedMaxSpanSec;
    if (!spanTooLong && quiet < 0 && rate() >= bar.targetChangesPerMin) break;
    // Spans are fine but one rolling window is too quiet: add the change inside that window.
    const inWindow = !spanTooLong && quiet >= 0;
    const g = inWindow ? biggest(quiet, quiet + bar.rollingWindowSec) : global;
    if (g.len < bar.eventStepSec) break;
    const mid = inWindow ? (Math.max(g.p, quiet) + Math.min(g.q, quiet + bar.rollingWindowSec)) / 2 : (g.p + g.q) / 2;
    const word = beats[g.i].words.filter((w) => bare(w.w).length >= 4 && w.t > g.p + 0.6 && w.t < g.q - 0.6).sort((x, y) => Math.abs(x.t - mid) - Math.abs(y.t - mid) || x.t - y.t)[0];
    if (!word && g.len < 1.2) break;
    pts[g.i] = [...pts[g.i], word ? { t: word.t, kind: 'word', word: bare(word.w) } : { t: r3((g.p + g.q) / 2), kind: 'fill', word: null }].sort((x, y) => x.t - y.t);
  }
  return pts.map((p) => ({ events: p.map((m) => r3(m.t)), eventWords: p.map((m) => m.word), eventKinds: p.map((m) => m.kind) }));
}

function chapterOf(chapters, b) {
  const m = (b.from + b.to) / 2;
  return (chapters.find((c) => m >= c.a && m < c.b) ?? chapters.at(-1)).id;
}

function buildTracker(beats, data, type, bar) {
  const chips = beats.flatMap((b) => b.chips.map((c) => ({ ...c, beat: b.id })));
  const wanted = data.tracker.slots;
  const picked = wanted ? wanted.map((n) => chips.find((c) => normNumber(c.n) === normNumber(n))).filter(Boolean) : chips.filter((c, i) => chips.findIndex((x) => x.n === c.n) === i).slice(0, bar.maxTrackerSlots);
  const slots = [...new Set(picked)].sort((a, b) => a.at - b.at).map((c) => ({ beat: c.beat, at: c.at, n: c.n, u: c.u, sourceId: c.sourceId }));
  if (!slots.length) return null;
  return { title: data.tracker.title ?? `// ${type} meter`, ...(data.tracker.icon ? { icon: data.tracker.icon } : {}), ...(wanted ? { requested: wanted } : {}), slots };
}

export function planReel(raw) {
  const contract = loadContract();
  const { bar } = contract;
  const { input, script } = readInput(raw, bar);
  const { type, timeline, sources, data } = input;
  const allowed = contract.reelTypes[type].recipes;
  const chapters = Object.entries(timeline.segs).sort((a, b) => a[1][0] - b[1][0]).map(([sid, [a, b]], i) => ({ id: sid, a, b, label: `// ${pad2(i + 1)} - ${sid}` }));
  const derived = new Set(data.derived.map(normNumber));
  const namedSources = [...new Set(sources.flatMap((s) => s.names))].sort();
  const names = namedSources.map((n) => n.split(/\s+/).map(bare).join(' '));
  const unitLines = script.units.map((_, u) => script.lines.filter((l) => l.unit === u + 1).map((l) => ({ n: l.n, text: l.text, at: timeline.caps[l.n - 1].a })));

  const raws = timeline.caps.flatMap((cap, i) => {
    const line = i + 1;
    const end = i + 1 < timeline.caps.length ? timeline.caps[i + 1].a : timeline.dur;
    const covering = sources.filter((s) => s.origin === 'real' && s.lines.includes(line));
    const sourced = new Set([...derived, ...covering.flatMap(sourceNumbers)]);
    const chips = lineChips(line, cap, sources);
    const cta = CTA_RE.exec(script.lines[i].text)?.[1];
    const parts = splitCap(cap, end, bar).map((p, k) => (i === 0 && k === 0 ? { ...p, from: 0 } : p));
    // Place each chip in the beat of its word. Digits spoken just after that beat (the engine looks 4 s ahead) hold the chip
    // back; if that does not fit in the beat, try the later beats of the line, else drop it (the rules warn CHIP_UNSAID).
    const slot = (c) => parts.findIndex((p, k) => c.at >= p.from && (c.at < p.to || (k === parts.length - 1 && c.at <= p.to)));
    const placed = chips.flatMap((c) => {
      for (let k = slot(c); k >= 0 && k < parts.length; k += 1) {
        const at = Math.max(c.at, Math.ceil(chipEarliest(timeline, c.v, parts[k].from, parts[k].to) * 1000) / 1000);
        if (at === c.at || at <= parts[k].to - 0.05) return [{ k, chip: { ...c, at } }];
      }
      return [];
    });
    return parts.map((p, k) => ({ ...p, line, cap, chips: placed.filter((x) => x.k === k).map((x) => x.chip).sort((a, b) => a.at - b.at).slice(0, bar.maxChipsPerBeat), sourced, names: covering, cta, first: k === 0, last: k === parts.length - 1 }));
  });

  const built = raws.reduce((acc, r, index) => {
    const lineInfo = script.lines[r.line - 1];
    const keyIdx = pickKey(r.words, r.chips, r.sourced, r.names.flatMap((s) => s.names.map((n) => n.toLowerCase())));
    const spoken = spokenIn(timeline, r.from, r.to);
    const win = pickHeadline(r, keyIdx, { bar, sourced: r.sourced, names, spoken, prevWord: r.cap.words[r.cap.words.indexOf(r.words[0]) - 1], lastOfCap: r.last });
    const headline = headlineWords(r.words, win.s, win.len, keyIdx);
    const key = r.words[keyIdx];
    const ctaWord = r.cta && r.cap.words.find((w) => bare(w.w) === r.cta.toLowerCase());
    const units = unitLines[lineInfo.unit - 1];
    const choice = chooseRecipe({
      contract, allowed, type, text: lineInfo.text, chips: r.chips, headline, key, names: r.names, index, sourced: r.sourced, prev: acc.map((b) => b.recipe.split('@')[0]),
      heard: r.words.map((w) => bare(w.w)).join(' '), heardList: r.words.map((w) => bare(w.w)), unitLines: units.filter((l) => l.n <= r.line), unitTotal: units.length,
      hint: r.first ? data.hints[String(r.line)] : undefined, ctaKeyword: ctaWord ? r.cta : null,
    });
    const payoff = spoken.filter((x) => isPayoffWord(x.w));
    const spokenOnly = payoff.length && !headline.some((w) => isPayoffWord(bare(w.w))) ? [...new Set(payoff.map((p) => p.raw))] : null;
    const beat = { id: `b${pad2(index + 1)}`, opinion: lineInfo.opinion, from: r.from, to: r.to, line: r.line, recipe: choice.recipe, params: choice.params, anchor: { w: key.w, t: key.t }, headline: { words: headline }, chips: r.chips, words: r.words, key };
    return [...acc, { ...beat, spokenOnly, ctaAt: ctaWord && ctaWord.t >= r.from && ctaWord.t < r.to ? { keyword: r.cta, at: ctaWord.t } : null }];
  }, []);

  const capped = capForcedDark(built, contract, timeline.dur, (b, i) => heroParams(b.key, b.words.map((w) => bare(w.w)), i));
  const themes = assignThemes(capped, contract);
  const tracker = buildTracker(capped, data, type, bar);
  const evs = planEvents(capped, (tracker?.slots ?? []).map((s) => s.at), bar);
  const beats = capped.map((b, i) => ({
    id: b.id, from: b.from, to: b.to, chapter: chapterOf(chapters, b), line: b.line, recipe: b.recipe, params: b.params, anchor: b.anchor, headline: b.headline,
    chips: b.chips, ...(b.spokenOnly ? { spokenOnly: b.spokenOnly } : {}), ...(b.opinion ? { opinion: true } : {}), ...themes[i], ...evs[i],
  }));
  const ctaHit = capped.find((b) => b.ctaAt);
  const plan = {
    version: 1, contract: contract.contract, contractSha: sha256(canonicalJson(contract)), type, title: script.title, inputSha: sha256(canonicalJson(input)), duration: timeline.dur,
    chapters, derived: data.derived, namedSources, beats, tracker,
    cta: ctaHit ? { keyword: ctaHit.ctaAt.keyword, at: ctaHit.ctaAt.at, beat: ctaHit.id, disclosure: true } : null,
  };
  return { ...plan, lint: checkPlan(plan, { timeline, sources, contract }) };
}

export function requireCleanPlan(raw) {
  const plan = planReel(raw);
  if (!plan.lint.ok) {
    const errors = plan.lint.issues.filter((i) => i.severity === 'error');
    throw invalid(`The reel plan breaks ${errors.length} rule(s): ${errors.slice(0, 3).map((e) => e.message).join('; ')}`, errors);
  }
  return plan;
}
