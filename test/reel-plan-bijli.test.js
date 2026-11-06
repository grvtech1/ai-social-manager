import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planReel } from '../src/content/reel-plan.js';
import { checkPlan } from '../src/content/reel-plan-rules.js';

// The golden case: the Bijli reel (data-centre power use), planned from text copies of its real script,
// word timeline and sources. No audio, no engine, no render.
const dir = new URL('./fixtures/reel-plan/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, dir), 'utf8');
const INPUT = {
  type: 'news',
  script: read('bijli-script.md'),
  timeline: JSON.parse(read('bijli-vo_timeline.json')),
  sources: JSON.parse(read('bijli-sources.json')),
  data: JSON.parse(read('bijli-data.json')),
};
const plan = planReel(INPUT);
const cap = (n) => INPUT.timeline.caps[n - 1];
const wordTime = (n, w) => cap(n).words.find((x) => x.w.replace(/[^\p{L}\p{N}.,-]/gu, '') === w).t;
const chipOf = (n) => plan.beats.flatMap((b) => b.chips).find((c) => c.n === n);

test('the Bijli plan passes every rule and the reel is the planned length', () => {
  assert.deepEqual(plan.lint.issues.filter((i) => i.severity === 'error'), []);
  assert.equal(plan.lint.ok, true);
  assert.equal(plan.title, 'Ek AI sawaal = kitni bijli?');
  assert.equal(plan.duration, 81.3);
  assert.ok(plan.beats.length >= 28 && plan.beats.length <= 45, `beats ${plan.beats.length} (the hand-built reel has 33)`);
  assert.ok(plan.beats.every((b) => b.to - b.from <= 4.0), 'no beat is long');
});

test('Bijli: at least 40 visible changes per minute (the first beat start is no change; tracker landings are), measured here independently', () => {
  const points = [...plan.beats.slice(1).map((b) => b.from), ...plan.beats.flatMap((b) => b.events), ...plan.tracker.slots.map((s) => s.at)].sort((a, b) => a - b);
  let last = -1; let count = 0;
  for (const t of points) if (t - last >= 0.4) { count += 1; last = t; }
  const perMin = (count / plan.duration) * 60;
  assert.ok(perMin >= 40, `changes/min ${perMin.toFixed(1)}`);
  assert.ok(Math.abs(perMin - plan.lint.stats.changesPerMin) < 0.2, 'the rules module agrees');
});

test('Bijli: no span longer than 3.2 s without a change', () => {
  const edges = [...plan.beats.flatMap((b) => [b.from, ...b.events]), plan.duration].sort((a, b) => a - b);
  const gaps = edges.slice(1).map((t, i) => t - edges[i]);
  assert.ok(Math.max(...gaps) <= 3.2, `longest span ${Math.max(...gaps)}`);
});

test('Bijli: 55-75 percent of the time is a light beat, and every theme change is a crossfade', () => {
  const light = plan.beats.filter((b) => b.theme === 'paper').reduce((s, b) => s + (b.to - b.from), 0) / plan.duration;
  assert.ok(light >= 0.55 && light <= 0.75, `light ${light.toFixed(3)}`);
  plan.beats.forEach((b, i) => { if (i && b.theme !== plan.beats[i - 1].theme) assert.deepEqual(b.in, { type: 'crossfade', dur: 0.2 }); else assert.equal(b.in, undefined); });
});

test('Bijli: every number on screen (every string of params, chip text and labels, tracker) is in the sources file or listed as derived', () => {
  const inFile = (s) => [...s.numbers.map((n) => n.n), ...((s.label + ' ' + s.id).match(/\d[\d,]*(?:\.\d+)?/g) ?? [])];
  const sourced = new Set(INPUT.sources.flatMap(inFile).concat(INPUT.data.derived).map((s) => s.replace(/,/g, '')));
  const leaves = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(leaves) : v && typeof v === 'object' ? Object.values(v).flatMap(leaves) : []);
  const shown = plan.beats.flatMap((b) => [...b.headline.words.map((w) => w.w), ...b.chips.flatMap((c) => [c.v, c.s]), ...leaves(b.params)]);
  const nums = shown.flatMap((s) => s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((s) => s.replace(/,$/, '').replace(/,/g, '')).filter((s) => s.replace('.', '').length >= 2 || s.includes('.'));
  assert.ok(nums.length >= 10, `found ${nums.length} numbers`);
  for (const n of nums) assert.ok(sourced.has(n), `${n} is sourced`);
  for (const s of plan.tracker.slots) assert.ok(sourced.has(s.n.replace(/,/g, '')));
});

test('Bijli: each headline is 2-7 words, one caption unit, and a chip never comes before its spoken word', () => {
  for (const b of plan.beats) {
    const words = b.headline.words;
    assert.ok(words.length >= 2 && words.length <= 7, `${b.id}: ${words.length} words`);
    const caption = cap(b.line).words;
    const first = caption.findIndex((w) => w.t === words[0].t && w.w === words[0].w);
    assert.ok(first >= 0, `${b.id} starts inside caption ${b.line}`);
    words.forEach((w, i) => assert.deepEqual([caption[first + i].w, caption[first + i].t], [w.w, w.t]));
    assert.equal(words.filter((w) => w.key).length, 1);
    for (const c of b.chips) assert.ok(c.at >= b.from && c.at <= b.to);
  }
  const expected = { 0.24: ['0.24'], 415: ['415'], 375: ['375'], '1,500': ['1,500'], 945: ['doguni'], 13.56: ['terah'], 10: ['das'] };
  const line = { 0.24: 5, 415: 11, 375: 14, '1,500': 15, 945: 12, 13.56: 16, 10: 1 };
  for (const [n, [w]] of Object.entries(expected)) assert.equal(chipOf(n).at, wordTime(line[n], w), `${n} lands on ${w}`);
});

test('Bijli: the recipes follow the words (big numbers, quote cards, end card) and validate against the contract', () => {
  const byLine = (n) => plan.beats.filter((b) => b.line === n).map((b) => b.recipe.split('@')[0]);
  assert.ok(byLine(5).includes('bigNumber'));
  assert.ok(byLine(11).includes('bigNumber'));
  assert.ok(byLine(8).includes('quoteCard') || byLine(8).includes('bigNumber'));
  assert.deepEqual([...new Set(byLine(19))], ['keywordCTA']);
  assert.equal(plan.cta.keyword, 'BIJLI');
  assert.equal(plan.cta.at, wordTime(19, 'BIJLI'));
  assert.ok(new Set(plan.beats.map((b) => b.recipe.split('@')[0])).size >= 4, 'more than one look');
});

test('Bijli: chapters are the timeline segments and the tracker holds the five chosen numbers', () => {
  assert.deepEqual(plan.chapters.map((c) => [c.id, c.a, c.b]), Object.entries(INPUT.timeline.segs).map(([id, [a, b]]) => [id, a, b]));
  assert.deepEqual(plan.tracker.slots.map((s) => s.n), ['0.24', '415', '945', '1,500', '13.56']);
  assert.equal(plan.tracker.title, '// bijli meter');
  assert.equal(plan.tracker.icon, 'bulb');
  assert.deepEqual(plan.derived, ['2.3']);
});

test('Bijli: planning twice gives byte-identical output and the plan re-checks clean from outside', () => {
  assert.equal(JSON.stringify(planReel(structuredClone(INPUT))), JSON.stringify(plan));
  const again = checkPlan(JSON.parse(JSON.stringify(plan)), { timeline: INPUT.timeline, sources: INPUT.sources });
  assert.equal(again.ok, true);
});

test('Bijli: events sit on spoken words, no span is longer than 3.0 s and the rate is about 45 to 60 a minute', () => {
  const onsets = new Set(INPUT.timeline.caps.flatMap((c) => c.words.map((w) => w.t)));
  const events = plan.beats.flatMap((b) => b.events.map((t, i) => ({ t, kind: b.eventKinds[i], word: b.eventWords[i] })));
  assert.ok(events.filter((e) => e.kind !== 'fill').every((e) => onsets.has(e.t) && typeof e.word === 'string'));
  assert.ok(events.filter((e) => e.kind === 'fill').length / events.length < 0.3);
  assert.ok(plan.lint.stats.maxGapSec <= 3.0);
  assert.ok(plan.lint.stats.changesPerMin >= 44 && plan.lint.stats.changesPerMin <= 60, `rate ${plan.lint.stats.changesPerMin}`);
});

test('Bijli: the named sources, payoff words and fresh headlines hold (PAYOFF, NAMEDSRC, STALEHEAD are errors here)', () => {
  assert.deepEqual(plan.namedSources, ['Google', 'IEA', 'IT Ministry', 'Power Ministry', 'Sam Altman']);
  for (const b of plan.beats) {
    const plainWord = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}.,-]/gu, '');
    const said = INPUT.timeline.caps.flatMap((c) => c.words).filter((w) => w.t >= b.from - 0.02 && w.t < b.to).map((w) => plainWord(w.w)).join(' ');
    const head = b.headline.words.map((w) => plainWord(w.w)).join(' ');
    for (const n of plan.namedSources) if (said.includes(n.toLowerCase())) assert.ok(head.includes(n.toLowerCase()), `${b.id} keeps ${n}`);
  }
  assert.deepEqual(plan.lint.issues.filter((i) => ['PAYOFF', 'NAMEDSRC', 'STALEHEAD'].includes(i.rule)), []);
});

test('Bijli as a stat reel: the same words give a lint-clean plan with stat recipes (the stat example of the V plan)', () => {
  const stat = planReel({ ...INPUT, type: 'stat' });
  assert.deepEqual(stat.lint.issues.filter((i) => i.severity === 'error'), []);
  assert.equal(stat.type, 'stat');
  const used = new Set(stat.beats.map((b) => b.recipe.split('@')[0]));
  assert.ok(used.has('bigNumber') && used.has('keywordCTA'));
  assert.ok([...used].every((r) => ['bigNumber', 'compare', 'barRace', 'scaleBalance', 'quoteCard', 'hero3d', 'keywordCTA'].includes(r)));
  assert.ok(stat.lint.stats.changesPerMin >= 44 && stat.lint.stats.lightShare >= 0.55 && stat.lint.stats.lightShare <= 0.75);
  assert.equal(stat.contractSha, plan.contractSha);
});

test('Bijli: unsaid numbers are warned about, not dropped silently', () => {
  const warned = plan.lint.issues.filter((i) => i.rule === 'CHIP_UNSAID').map((i) => i.message).join(' ');
  assert.match(warned, /0\.3 Wh/);
  assert.match(warned, /0\.26 mL/);
});

test('Bijli: no headline starts with the tail of a clause ("hai, AI ka faayda is"), and several start and end on a clause edge', () => {
  const edge = /[,.;:!?]$/;
  let clean = 0;
  for (const b of plan.beats) {
    const words = b.headline.words;
    assert.equal(edge.test(words[0].w), false, `${b.id} starts with "${words.map((w) => w.w).join(' ')}"`);
    const caption = cap(b.line).words;
    const i = caption.findIndex((w) => w.t === words[0].t);
    const startsClause = i === 0 || edge.test(caption[i - 1].w);
    const endsClause = edge.test(words.at(-1).w) || caption.findIndex((w) => w.t === words.at(-1).t) === caption.length - 1;
    if (startsClause && endsClause) clean += 1;
  }
  assert.ok(clean >= 5, `${clean} of ${plan.beats.length} headlines are whole clauses (it was 2 before the clause preference)`);
});
