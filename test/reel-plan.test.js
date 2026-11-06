import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planReel, requireCleanPlan, parseScript } from '../src/content/reel-plan.js';
import { checkPlan, loadContract, validateParams, parseRecipeRef, numbersOnScreen } from '../src/content/reel-plan-rules.js';

// ---- helpers: a synthetic script, its word timeline and sources (no audio, no files) ----
const STEP = 0.33; // seconds per spoken word
const GAP = 0.4; // pause between two lines

function synthTimeline(lines, step = STEP) {
  let t = 0;
  const caps = lines.map((l, i) => {
    const words = l.text.replace(/[`*]/g, '').split(/\s+/).filter(Boolean).map((w) => { const x = { t: Math.round(t * 1000) / 1000, w }; t += step; return x; });
    const cap = { a: words[0].t, b: Math.round(t * 1000) / 1000, text: l.text, unit: `u${String(i).padStart(2, '0')}`, words };
    t += GAP;
    return cap;
  });
  const segs = {};
  for (const [i, l] of lines.entries()) {
    const seg = segs[l.seg] ?? [caps[i].a, caps[i].b];
    segs[l.seg] = [seg[0], caps[i].b];
  }
  const dur = Math.round((caps.at(-1).b + 0.5) * 1000) / 1000;
  const ids = Object.keys(segs);
  ids.forEach((id, k) => { segs[id] = [k === 0 ? 0 : segs[id][0], k === ids.length - 1 ? dur : segs[ids[k + 1]][0]]; });
  return { fps: 30, dur, vo_end: dur - 0.5, segs, caps };
}
const scriptOf = (title, lines) => {
  let seg = null; let n = 0;
  return `## ${title}\n\n${lines.map((l) => { const head = l.seg !== seg ? `### unit ${(seg = l.seg)} - ${l.seg}\n\n` : ''; return `${head}${++n}. ${l.text}`; }).join('\n')}\n`;
};
const src = (id, label, lines, numbers, names = []) => ({ id, label, lines, numbers, names });

const STAT_LINES = [
  { seg: 'hook', text: 'Ek AI sawaal kitni bijli khata hai, kabhi socha hai tumne?' },
  { seg: 'hook', text: 'Google ke mutabiq ek sawaal sirf 0.24 watt-hour leta hai.' },
  { seg: 'data', text: 'Sam Altman ne ChatGPT ke liye 0.34 watt-hour bataya.' },
  { seg: 'data', text: 'Data centers ne 2024 mein 415 terawatt-hour bijli kha li.' },
  { seg: 'data', text: 'Ye 2030 tak lagbhag doguni ho sakti hai, aur sabse bada kaaran AI hai.' },
  { seg: 'data', text: 'India mein 375 megawatt se 1,500 megawatt tak ye chaar guna ho gaya.' },
  { seg: 'data', text: 'Sam Altman ne ye bhi kaha ki ye number badal sakta hai, dhyan rakhna.' },
  { seg: 'data', text: 'Toh phir problem ek sawaal nahi, roz ke arabon sawaal hain, yaad rakhna.' },
  { seg: 'end', text: 'Tumhe kya lagta hai, ye bijli AI ke laayak hai?' },
  { seg: 'end', text: 'Comment mein BIJLI likho, saare sources DM mein mil jayenge.' },
];
const STAT_SOURCES = [
  src('google-2025', 'Google, Aug 2025', [2], [{ n: '0.24', unit: 'Wh' }]),
  src('altman-2025', 'Sam Altman, Jun 2025', [3, 7], [{ n: '0.34', unit: 'Wh' }], ['Sam Altman']),
  src('iea-2025', 'IEA, Energy and AI, 2025', [4, 5], [{ n: '2024' }, { n: '415', unit: 'TWh' }, { n: '2030' }, { n: '945', unit: 'TWh', say: 'doguni' }]),
  src('meity-2026', 'IT Ministry (MeitY), 2026', [6], [{ n: '375', unit: 'MW' }, { n: '1,500', unit: 'MW' }]),
];
const LAUNCH_LINES = [
  { seg: 'hook', text: 'Ek naya AI tool aaya hai jo tumhara kaam aasaan karega, dekho kaise.' },
  { seg: 'how', text: 'Pehle tum cursor.com khol ke click karo, aur account banao.' },
  { seg: 'how', text: 'Phir project folder chuno, aur settings mein jaao, bas itna.' },
  { seg: 'how', text: 'Ye tool 50 percent kam time leta hai, ye maine khud naapa.' },
  { seg: 'how', text: 'Dekho result kitna saaf aur kitna tez hai, bilkul alag hai.' },
  { seg: 'how', text: 'Isme `npm install cursor-cli` chalao, bas ek line chahiye.' },
  { seg: 'end', text: 'Comment mein TOOL likho, link DM mein mil jayega.' },
];
const LAUNCH_SOURCES = [src('vendor-2026', 'Vendor docs, 2026', [4], [{ n: '50', unit: '%' }])];
const HACK_LINES = [
  { seg: 'hook', text: 'Ye ek chhota hack hai jo tumhara git ka time bachayega, dhyan se suno.' },
  { seg: 'steps', text: 'Pehle apna branch naam sahi rakho, taaki sab samjhein.' },
  { seg: 'steps', text: 'Phir har kaam ke baad chhota commit karo, bina ruke.' },
  { seg: 'steps', text: 'Aakhir mein push karo aur pull request kholo, bas.' },
  { seg: 'fix', text: 'Ek line chalao `git commit --amend` aur galti theek ho jayegi.' },
  { seg: 'fix', text: 'Ye din mein kitni baar kaam aata hai, tum khud dekhna.' },
  { seg: 'end', text: 'Comment mein GIT likho, cheat sheet DM mein mil jayegi.' },
];

const inputOf = (type, title, lines, sources, data = {}, step = STEP) => ({ type, script: scriptOf(title, lines), timeline: synthTimeline(lines, step), sources, data });
const STAT = inputOf('stat', 'Stat reel', STAT_LINES, STAT_SOURCES);
const NEWS = inputOf('news', 'News reel', STAT_LINES, STAT_SOURCES);
const LAUNCH = inputOf('launch', 'Launch reel', LAUNCH_LINES, LAUNCH_SOURCES);
const HACK = inputOf('hack', 'Hack reel', HACK_LINES, []);
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const rulesOf = (res) => res.issues.filter((i) => i.severity === 'error').map((i) => i.rule);
const verify = (plan, input = STAT, sources = input.sources) => checkPlan(plan, { timeline: input.timeline, sources });
const withBeat = (plan, id, patch) => ({ ...plan, beats: plan.beats.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
const mapBeats = (plan, f) => ({ ...plan, beats: plan.beats.map(f) });

// ---- script parser ----
test('parseScript reads title, units and numbered lines and strips markup', () => {
  const s = parseScript('## Ek AI sawaal\n\n### unit 1 - HOOK\n\n1. Pehli *line* hai. ★\n2. [OPINION — needs his OK] Meri raay.\n\n### unit 2 - END\n\n3. Comment mein BIJLI likho.\n');
  assert.equal(s.title, 'Ek AI sawaal');
  assert.deepEqual(s.lines.map((l) => [l.n, l.unit]), [[1, 1], [2, 1], [3, 2]]);
  assert.equal(s.lines[0].text, 'Pehli line hai.');
  assert.equal(s.lines[0].star, true);
  assert.equal(s.lines[1].opinion, true);
  assert.equal(s.lines[1].text, 'Meri raay.');
  assert.equal(s.units[2 - 1].lines, 1);
});

test('parseScript refuses a script without a title or numbered lines', () => {
  assert.throws(() => parseScript('1. no title'), /title/i);
  assert.throws(() => parseScript('## Title only\n'), /numbered/i);
});

// ---- the contract file and its validator ----
test('the contract holds the BAR numbers and ten recipes', () => {
  const c = loadContract();
  assert.equal(c.bar.minChangesPerMin, 40);
  assert.equal(c.bar.maxSpanWithoutChangeSec, 3.2);
  assert.equal(c.bar.lightShareMin, 0.55);
  assert.equal(c.bar.lightShareMax, 0.75);
  assert.equal(c.bar.headlineWordsMin, 2);
  assert.equal(c.bar.headlineWordsMax, 7);
  assert.equal(Object.keys(c.recipes).length, 10);
  for (const [id, r] of Object.entries(c.recipes)) {
    assert.ok(r.versions['1'].params.type === 'object', `${id} has an object params schema`);
    assert.ok(r.themes.length > 0, `${id} lists themes`);
  }
  for (const [type, t] of Object.entries(c.reelTypes)) {
    assert.ok(t.recipes.includes('keywordCTA') && t.recipes.includes('hero3d'), `${type} can end and fall back`);
    for (const id of t.recipes) assert.ok(c.recipes[id], `${type} names a known recipe ${id}`);
  }
});

test('parseRecipeRef splits id@version and refuses anything else', () => {
  assert.deepEqual(parseRecipeRef('bigNumber@1'), { id: 'bigNumber', version: '1' });
  assert.equal(parseRecipeRef('bigNumber'), null);
  assert.equal(parseRecipeRef('big Number@1'), null);
  assert.equal(parseRecipeRef(7), null);
});

test('validateParams accepts good params and names every problem', () => {
  const c = loadContract();
  assert.deepEqual(validateParams(c, 'bigNumber@1', { value: '0.24', unit: 'Wh', sourceId: 'google-2025' }), []);
  assert.match(validateParams(c, 'bigNumber@1', { unit: 'Wh', sourceId: 'x' }).join(';'), /value.*required/i);
  assert.match(validateParams(c, 'bigNumber@1', { value: '1', unit: 'Wh', sourceId: 'x', extra: 1 }).join(';'), /extra.*not allowed/i);
  assert.match(validateParams(c, 'bigNumber@1', { value: 'abc', unit: 'Wh', sourceId: 'x' }).join(';'), /value.*pattern/i);
  assert.match(validateParams(c, 'hero3d@1', { subject: 's', camera: 'spin' }).join(';'), /camera.*one of/i);
  assert.match(validateParams(c, 'checklist@1', { items: [], active: 0 }).join(';'), /items.*at least 1/i);
  assert.match(validateParams(c, 'checklist@1', { items: ['a'], active: 1.5 }).join(';'), /active.*integer/i);
  assert.match(validateParams(c, 'nope@1', {}).join(';'), /unknown recipe/i);
  assert.match(validateParams(c, 'bigNumber@9', {}).join(';'), /version 9/i);
  assert.match(validateParams(c, 'bigNumber@1', 'text').join(';'), /object/i);
});

test('numbersOnScreen keeps only numbers a viewer reads (2 digits or a decimal)', () => {
  assert.deepEqual(numbersOnScreen('0.24 Wh in 2025, 1,500 MW, 9 s, 7x and 10x'), ['0.24', '2025', '1500', '10']);
  assert.deepEqual(numbersOnScreen('no digits here'), []);
});

// ---- the planner: one synthetic reel per type ----
for (const [name, input, expect] of [
  ['stat', STAT, ['bigNumber', 'compare', 'keywordCTA']],
  ['news', NEWS, ['bigNumber', 'quoteCard', 'keywordCTA']],
  ['launch', LAUNCH, ['browserCursor', 'terminal', 'bigNumber', 'keywordCTA']],
  ['hack', HACK, ['checklist', 'terminal', 'keywordCTA']],
]) {
  test(`planReel ${name}: a lint-clean plan that uses the recipes of its type`, () => {
    const plan = planReel(input);
    assert.deepEqual(plan.lint.issues.filter((i) => i.severity === 'error'), [], 'no error findings');
    assert.equal(plan.lint.ok, true);
    assert.equal(plan.type, name);
    const used = new Set(plan.beats.map((b) => b.recipe.split('@')[0]));
    for (const id of expect) assert.ok(used.has(id), `${name} uses ${id}; used ${[...used]}`);
    assert.ok(plan.lint.stats.changesPerMin >= 40, `changes/min ${plan.lint.stats.changesPerMin}`);
    assert.ok(plan.lint.stats.maxGapSec <= 3.2);
    assert.ok(plan.lint.stats.lightShare >= 0.55 && plan.lint.stats.lightShare <= 0.75, `light ${plan.lint.stats.lightShare}`);
    assert.equal(plan.cta.keyword, name === 'stat' || name === 'news' ? 'BIJLI' : name === 'launch' ? 'TOOL' : 'GIT');
    assert.doesNotThrow(() => requireCleanPlan(input));
  });
}

test('planReel stays lint-clean at other speaking speeds (fast, slow) for every type', () => {
  for (const step of [0.22, 0.27, 0.4, 0.5]) {
    for (const [type, title, lines, sources] of [['stat', 'S', STAT_LINES, STAT_SOURCES], ['news', 'N', STAT_LINES, STAT_SOURCES], ['launch', 'L', LAUNCH_LINES, LAUNCH_SOURCES], ['hack', 'H', HACK_LINES, []]]) {
      const plan = planReel(inputOf(type, title, lines, sources, {}, step));
      assert.deepEqual(plan.lint.issues.filter((i) => i.severity === 'error'), [], `${type} at ${step} s per word`);
    }
  }
});

test('planReel is pure: same input -> byte-identical output, input untouched', () => {
  const frozen = deepFreeze(structuredClone(STAT));
  const a = JSON.stringify(planReel(frozen));
  const b = JSON.stringify(planReel(structuredClone(STAT)));
  assert.equal(a, b);
  assert.equal(JSON.stringify(planReel(frozen)), a);
  assert.match(JSON.parse(a).inputSha, /^[a-f0-9]{64}$/);
});

test('planReel orders the plan by the clock and keeps beat ids unique and file-safe', () => {
  const plan = planReel(STAT);
  assert.equal(plan.beats[0].from, 0);
  assert.equal(plan.beats.at(-1).to, STAT.timeline.dur);
  for (let i = 1; i < plan.beats.length; i += 1) assert.equal(plan.beats[i].from, plan.beats[i - 1].to);
  assert.equal(new Set(plan.beats.map((b) => b.id)).size, plan.beats.length);
  assert.ok(plan.beats.every((b) => /^[A-Za-z0-9_-]{1,64}$/.test(b.id)));
  assert.deepEqual(plan.chapters.map((c) => c.id), Object.keys(STAT.timeline.segs));
});

test('chips: a number appears on its spoken word, never earlier, at most two per beat', () => {
  const plan = planReel(STAT);
  const chips = plan.beats.flatMap((b) => b.chips.map((c) => ({ ...c, beat: b })));
  const c024 = chips.find((c) => c.n === '0.24');
  const word = STAT.timeline.caps[1].words.find((w) => w.w === '0.24');
  assert.equal(c024.at, word.t);
  assert.equal(c024.v, '0.24 Wh');
  assert.equal(c024.s, 'Google, Aug 2025');
  assert.equal(c024.sourceId, 'google-2025');
  const c945 = chips.find((c) => c.n === '945');
  assert.equal(c945.at, STAT.timeline.caps[4].words.find((w) => w.w === 'doguni').t, 'a spoken alias carries the number');
  assert.ok(chips.every((c) => c.at >= c.beat.from && c.at <= c.beat.to));
  assert.ok(plan.beats.every((b) => b.chips.length <= 2));
});

test('a number the voice never says gets no chip (no spoiler, no guess)', () => {
  const plan = planReel({ ...STAT, sources: [...STAT_SOURCES, src('epoch', 'Epoch AI, 2025', [2], [{ n: '77', unit: 'x' }])] });
  assert.equal(plan.beats.flatMap((b) => b.chips).some((c) => c.n === '77'), false);
});

test('the tracker takes the first five chips, or the slots named in the data file', () => {
  const plan = planReel(STAT);
  assert.deepEqual(plan.tracker.slots.map((s) => s.n), ['0.24', '0.34', '415', '945', '375']);
  const named = planReel({ ...STAT, data: { tracker: { title: '// meter', slots: ['415', '1,500'] } } });
  assert.deepEqual(named.tracker.slots.map((s) => [s.n, s.u]), [['415', 'TWh'], ['1,500', 'MW']]);
  assert.equal(named.tracker.title, '// meter');
  assert.ok(named.tracker.slots.every((s) => s.at > 0 && s.sourceId && s.beat));
});

test('the CTA is found from the "Comment ... KEYWORD likho" line and lands on the keyword word', () => {
  const plan = planReel(STAT);
  const word = STAT.timeline.caps.at(-1).words.find((w) => w.w.startsWith('BIJLI'));
  assert.equal(plan.cta.at, word.t);
  assert.equal(plan.cta.disclosure, true);
  assert.equal(plan.beats.find((b) => b.id === plan.cta.beat).recipe, 'keywordCTA@1');
  const none = planReel({ ...STAT, script: STAT.script.replace('Comment mein BIJLI likho', 'Phir milte hain'), timeline: { ...STAT.timeline, caps: STAT.timeline.caps.map((c, i) => (i === 9 ? { ...c, words: c.words.map((w) => (w.w.startsWith('BIJLI') ? { ...w, w: 'milte' } : w)) } : c)) } });
  assert.equal(none.cta, null);
  assert.ok(none.lint.issues.some((i) => i.rule === 'CTA_MISSING' && i.severity === 'warn'));
  assert.equal(none.lint.ok, true, 'a missing CTA is a warning, not an error');
});

test('a data-file hint chooses the recipe of one script line and is checked against the contract', () => {
  const hint = { recipe: 'scaleBalance', params: { left: 'TV', right: 'AI sawaal', heavier: 'left' } };
  const plan = planReel({ ...STAT, data: { hints: { 8: hint } } });
  const beat = plan.beats.find((b) => b.line === 8);
  assert.equal(beat.recipe, 'scaleBalance@1');
  assert.deepEqual(beat.params, hint.params);
  assert.equal(plan.lint.ok, true);
  const bad = planReel({ ...STAT, data: { hints: { 8: { recipe: 'scaleBalance', params: { left: 'TV' } } } } });
  assert.equal(bad.lint.ok, false);
  assert.ok(bad.lint.issues.some((i) => i.rule === 'PARAMS'));
  assert.throws(() => requireCleanPlan({ ...STAT, data: { hints: { 8: { recipe: 'scaleBalance', params: { left: 'TV' } } } } }), /plan/i);
});

test('bad input is refused before planning', () => {
  assert.throws(() => planReel({ ...STAT, type: 'podcast' }), /reel type|type/i);
  assert.throws(() => planReel({ ...STAT, script: scriptOf('x', STAT_LINES.slice(0, 3)) }), /lines.*caption|caption.*lines/i);
  assert.throws(() => planReel({ ...STAT, timeline: { ...STAT.timeline, caps: STAT.timeline.caps.map((c, i) => (i === 0 ? { ...c, words: c.words.slice(0, 1) } : c)) } }), /words|timeline/i);
  assert.throws(() => planReel({ ...STAT, sources: [src('a', 'A', [99], [{ n: '12' }])] }), /line 99/i);
  assert.throws(() => planReel({ ...STAT, sources: [STAT_SOURCES[0], STAT_SOURCES[0]] }), /twice|duplicate|unique/i);
  assert.throws(() => planReel({ ...STAT, timeline: { ...STAT.timeline, caps: [...STAT.timeline.caps].reverse() } }), /order|overlap/i);
});

// ---- each rule by construction AND each rule catches its break ----
test('rule EVENTRATE / GAPSPAN: a plan without events fails both', () => {
  const plan = planReel(STAT);
  const broken = mapBeats(plan, (b) => ({ ...b, events: [] }));
  const r = rulesOf(verify(broken));
  assert.ok(r.includes('EVENTRATE'));
  assert.ok(r.includes('GAPSPAN'));
});

test('rule GAPSPAN: one long quiet span names its beat', () => {
  const plan = planReel(STAT);
  const long = plan.beats.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  const res = verify(withBeat(plan, long.id, { events: [] }));
  const hit = res.issues.find((i) => i.rule === 'GAPSPAN');
  assert.ok(hit && hit.beat === long.id, JSON.stringify(res.issues.slice(0, 3)));
  assert.equal(rulesOf(verify(plan)).includes('GAPSPAN'), false);
});

test('rule LIGHTSHARE: all light or all dark is refused', () => {
  const plan = planReel(STAT);
  assert.ok(rulesOf(verify(mapBeats(plan, (b) => ({ ...b, theme: 'paper', in: undefined })))).includes('LIGHTSHARE'));
  const dark = verify(mapBeats(plan, (b) => ({ ...b, theme: 'dark', in: undefined })));
  assert.ok(rulesOf(dark).includes('LIGHTSHARE'));
});

test('rule NUMBERSRC: an unsourced number on screen is refused; derived or sourced passes', () => {
  const plan = planReel(STAT);
  const id = plan.beats.find((b) => b.chips.length)?.id;
  const bad = withBeat(plan, id, { chips: [{ ...plan.beats.find((b) => b.id === id).chips[0], v: '99 MW' }] });
  assert.ok(verify(bad).issues.some((i) => i.rule === 'NUMBERSRC' && i.beat === id && /99/.test(i.message)));
  assert.equal(verify({ ...bad, derived: ['99'] }).issues.some((i) => i.rule === 'NUMBERSRC'), false);
  const track = { ...plan, tracker: { ...plan.tracker, slots: [{ ...plan.tracker.slots[0], n: '123' }] } };
  assert.ok(verify(track).issues.some((i) => i.rule === 'NUMBERSRC' && /123/.test(i.message)));
});

test('rule NUMBERSRC: generated imagery never counts as proof', () => {
  const plan = planReel(STAT);
  const generated = STAT_SOURCES.map((s) => (s.id === 'google-2025' ? { ...s, origin: 'generated' } : s));
  const hit = verify(plan, STAT, generated).issues.find((i) => i.rule === 'NUMBERSRC');
  assert.ok(hit && /generated/i.test(hit.message), JSON.stringify(hit));
  assert.equal(planReel({ ...STAT, sources: generated }).beats.flatMap((b) => b.chips).some((c) => c.sourceId === 'google-2025'), false, 'no chip from a generated source');
});

test('rule HEADLINE: 2-7 words, a consecutive run of one caption unit, one key word', () => {
  const plan = planReel(STAT);
  const beat = plan.beats.find((b) => b.line === 1);
  const cap = STAT.timeline.caps[0].words;
  const mk = (words) => verify(withBeat(plan, beat.id, { headline: { words } }));
  assert.ok(rulesOf(mk(cap.slice(0, 1).map((w) => ({ w: w.w, t: w.t, key: true })))).includes('HEADLINE'), 'one word');
  assert.ok(rulesOf(mk(cap.slice(0, 8).map((w, i) => ({ w: w.w, t: w.t, key: i === 1 })))).includes('HEADLINE'), 'eight words');
  assert.ok(rulesOf(mk([cap[0], cap[2], cap[3]].map((w, i) => ({ w: w.w, t: w.t, key: i === 0 })))).includes('HEADLINE'), 'not consecutive');
  assert.ok(rulesOf(mk(cap.slice(0, 4).map((w) => ({ w: w.w, t: w.t, key: true })))).includes('HEADLINE'), 'two key words');
  assert.ok(rulesOf(mk(cap.slice(0, 4).map((w, i) => ({ w: w.w, t: w.t + 0.1, key: i === 0 })))).includes('HEADLINE'), 'times must be the spoken times');
  assert.ok(rulesOf(mk(cap.slice(0, 4).map((w, i) => ({ w: w.w, t: w.t, key: i === 0, br: i === 0 })))).includes('HEADLINE'), 'no one-word line');
  assert.equal(rulesOf(verify(plan)).includes('HEADLINE'), false);
});

test('rule CHIPSPOIL: a chip before its spoken word is refused', () => {
  const plan = planReel(STAT);
  const beat = plan.beats.find((b) => b.chips.some((c) => c.n === '0.24'));
  const early = withBeat(plan, beat.id, { chips: beat.chips.map((c) => ({ ...c, at: Math.max(beat.from, c.at - 0.5) })) });
  assert.ok(verify(early).issues.some((i) => i.rule === 'CHIPSPOIL' && i.beat === beat.id));
  assert.equal(rulesOf(verify(plan)).includes('CHIPSPOIL'), false);
});

test('rule PARAMS: unknown recipe, wrong params, a recipe the type may not use, a theme the recipe cannot take', () => {
  const plan = planReel(STAT);
  const id = plan.beats[1].id;
  assert.ok(verify(withBeat(plan, id, { recipe: 'nope@1' })).issues.some((i) => i.rule === 'PARAMS' && i.beat === id));
  assert.ok(verify(withBeat(plan, id, { recipe: 'hero3d@1', params: { subject: 'x' } })).issues.some((i) => i.rule === 'PARAMS'));
  assert.ok(verify(withBeat(plan, id, { recipe: 'terminal@1', params: { command: 'ls' } })).issues.some((i) => i.rule === 'PARAMS' && /reel type|stat/i.test(i.message)));
  const launch = planReel(LAUNCH);
  const term = launch.beats.find((b) => b.recipe.startsWith('terminal'));
  assert.equal(term.theme, 'dark');
  assert.ok(verify(withBeat(launch, term.id, { theme: 'paper' }), LAUNCH).issues.some((i) => i.rule === 'PARAMS' && /theme/i.test(i.message)));
});

test('rule THEMEFLIP: a light/dark change needs a crossfade; four flips in 12 s is refused', () => {
  const plan = planReel(STAT);
  const flip = plan.beats.find((b) => b.in);
  assert.ok(flip, 'the plan has a theme change');
  assert.equal(flip.in.type, 'crossfade');
  assert.equal(flip.in.dur, 0.2);
  assert.ok(rulesOf(verify(withBeat(plan, flip.id, { in: undefined }))).includes('THEMEFLIP'));
  const fast = mapBeats(plan, (b, i) => (i >= 1 && i <= 5 ? { ...b, theme: i % 2 ? 'dark' : 'paper', in: { type: 'crossfade', dur: 0.2 } } : b));
  assert.ok(rulesOf(verify(fast)).includes('FLIPDENSITY'));
  assert.equal(rulesOf(verify(plan)).includes('FLIPDENSITY'), false);
});

test('rule COVERAGE: a gap between beats, a beat in two chapters or a bad id is refused', () => {
  const plan = planReel(STAT);
  assert.ok(rulesOf(verify(mapBeats(plan, (b, i) => (i === 3 ? { ...b, from: b.from + 0.5 } : b)))).includes('COVERAGE'));
  assert.ok(rulesOf(verify(mapBeats(plan, (b, i) => (i === 2 ? { ...b, id: 'bad id!' } : b)))).includes('COVERAGE'));
  assert.ok(rulesOf(verify({ ...plan, chapters: plan.chapters.map((c, i) => (i === 1 ? { ...c, a: c.a + 1 } : c)) })).includes('COVERAGE'));
  assert.ok(rulesOf(verify(mapBeats(plan, (b, i) => (i === 2 ? { ...b, chapter: 'nowhere' } : b)))).includes('COVERAGE'));
});

test('rule ANCHOR: the anchor word must be a spoken word inside its beat', () => {
  const plan = planReel(STAT);
  const id = plan.beats[2].id;
  assert.ok(rulesOf(verify(withBeat(plan, id, { anchor: { w: 'ghost', t: 1 } }))).includes('ANCHOR'));
});

test('checkPlan does not change the plan it checks', () => {
  const plan = deepFreeze(structuredClone(planReel(STAT)));
  assert.doesNotThrow(() => verify(plan));
});
