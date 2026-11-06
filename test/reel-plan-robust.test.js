import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planReel } from '../src/content/reel-plan.js';
import { loadContract, validateParams, checkPlan } from '../src/content/reel-plan-rules.js';
import { src, STAT_LINES, STAT_SOURCES, inputOf, STAT, HACK, verify } from './fixtures/reel-plan/synth.js';

const plain = (e) => e?.code === 'validation_failed';
const errorsOf = (p) => p.lint.issues.filter((i) => i.severity === 'error');

// ---- input that used to crash with a raw TypeError, or be accepted although it is nonsense ----
test('timeline limits: segs, duration and chapters are checked and raise the plain invalid error', () => {
  const t = STAT.timeline;
  const last = t.caps.at(-1).b;
  const bad = (timeline) => assert.throws(() => planReel({ ...STAT, timeline }), plain);
  bad({ ...t, segs: {} });
  bad({ ...t, dur: 100000 });
  bad({ ...t, dur: last + 60 });
  bad({ ...t, dur: last - 5 });
  bad({ ...t, segs: { a: [5, 5] } });
  bad({ ...t, segs: { a: [0, t.dur + 3] } });
  bad({ ...t, segs: { a: [-1, 4] } });
  assert.doesNotThrow(() => planReel({ ...STAT, timeline: { ...t, segs: { only: [0, t.dur] } } }));
});

test('recipe names and params keys that exist on every object are not recipes or props', () => {
  const c = loadContract();
  assert.match(validateParams(c, '__proto__@1', {}).join(';'), /recipe/);
  for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
    assert.match(validateParams(c, `${name}@1`, {}).join(';'), /unknown recipe/, name);
  }
  assert.match(validateParams(c, 'bigNumber@toString', {}).join(';'), /not a recipe id@version|no version/);
  const params = JSON.parse('{"value":"1.5","unit":"x","sourceId":"a","toString":"x","__proto__":{"a":1},"constructor":2}');
  const msg = validateParams(c, 'bigNumber@1', params).join(';');
  assert.match(msg, /toString is not allowed/);
  assert.match(msg, /constructor is not allowed/);
  const hint = (recipe, p = {}) => ({ ...STAT, data: { hints: { 8: { recipe, params: p } } } });
  for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
    const plan = planReel(hint(name));
    assert.equal(plan.lint.ok, false, name);
    assert.ok(plan.lint.issues.some((i) => i.rule === 'PARAMS' && /unknown recipe/.test(i.message)));
  }
  assert.throws(() => planReel(hint('big Number')), plain);
  assert.throws(() => planReel(hint('a'.repeat(31))), plain);
});

test('a plan with odd keys in params or an odd recipe is checked, never a TypeError', () => {
  const plan = planReel(STAT);
  const odd = { ...plan, beats: plan.beats.map((b, i) => (i === 1 ? { ...b, recipe: 'constructor@1', params: JSON.parse('{"toString":1}') } : b)) };
  assert.doesNotThrow(() => verify(odd));
  assert.ok(verify(odd).issues.some((i) => i.rule === 'PARAMS'));
});

// ---- events ----
test('events come with the word and the kind that should change, in parallel lists', () => {
  const plan = planReel(STAT);
  const words = new Set(STAT.timeline.caps.flatMap((c) => c.words.map((w) => w.t)));
  let onset = 0; let total = 0;
  for (const b of plan.beats) {
    assert.equal(b.eventWords.length, b.events.length, b.id);
    assert.equal(b.eventKinds.length, b.events.length, b.id);
    b.events.forEach((t, i) => {
      assert.ok(['anchor', 'chip', 'word', 'fill'].includes(b.eventKinds[i]));
      total += 1;
      if (b.eventKinds[i] === 'fill') assert.equal(b.eventWords[i], null);
      else { assert.equal(typeof b.eventWords[i], 'string'); assert.ok(words.has(t), `${b.id} event ${t} is a word onset`); onset += 1; }
    });
  }
  assert.ok(onset / total >= 0.7, `${onset} of ${total} events sit on a word onset`);
  assert.ok(plan.lint.stats.maxGapSec <= 3.0, `longest span ${plan.lint.stats.maxGapSec}`);
  assert.ok(plan.lint.stats.changesPerMin >= 44 && plan.lint.stats.changesPerMin <= 60, `rate ${plan.lint.stats.changesPerMin}`);
});

test('eventWords and eventKinds must match events in length', () => {
  const plan = planReel(STAT);
  const b = plan.beats.find((x) => x.events.length);
  const broken = { ...plan, beats: plan.beats.map((x) => (x.id === b.id ? { ...x, eventKinds: x.eventKinds.slice(1) } : x)) };
  assert.ok(verify(broken).issues.some((i) => i.rule === 'COVERAGE' && /parallel|same length/i.test(i.message)));
});

// ---- forced dark beats ----
test('drawn terminals are forced dark: extra ones become a paper-capable recipe so the reel keeps its light share', () => {
  const lines = [
    { seg: 'hook', text: 'Ye ek chhota hack hai jo tumhara git ka time bachayega, dhyan se suno.' },
    ...['git status', 'git add -A', 'git commit --amend', 'git push --force', 'git log --oneline'].map((c) => ({ seg: 'cmds', text: `Phir ye line chalao \`${c}\` aur dekho kya hota hai, bas.` })),
    { seg: 'end', text: 'Comment mein GIT likho, cheat sheet DM mein mil jayegi.' },
  ];
  const plan = planReel(inputOf('hack', 'Terminals', lines, []));
  assert.deepEqual(errorsOf(plan), [], JSON.stringify(errorsOf(plan)));
  const terms = plan.beats.filter((b) => b.recipe.startsWith('terminal'));
  assert.ok(terms.length >= 1 && terms.length < 5);
  assert.ok(plan.lint.stats.lightShare >= 0.55);
  const dark = plan.beats.filter((b) => b.theme === 'dark').reduce((s, b) => s + b.to - b.from, 0) / plan.duration;
  assert.ok(dark <= loadContract().bar.darkCeilingShare + 0.08, `dark ${dark}`);
});

// ---- Hinglish say, unsaid numbers, tracker requests ----
const said = (say, sayIndex) => [src('mop', 'Ministry of Power', [8], [{ n: '13.56', unit: 'GW', say, ...(sayIndex === undefined ? {} : { sayIndex }) }])];
const lineWith = (text) => STAT_LINES.map((l, i) => (i === 7 ? { ...l, text } : l));

test('a multi-word say phrase puts the chip on the number word (sayIndex)', () => {
  const text = 'Power Ministry ka andaza hai saadhe terah gigawatt tak ja sakti hai.';
  const input = inputOf('stat', 'S', lineWith(text), [...STAT_SOURCES, ...said('saadhe terah', 1)]);
  const chip = planReel(input).beats.flatMap((b) => b.chips).find((c) => c.n === '13.56');
  const word = input.timeline.caps[7].words.find((w) => w.w === 'terah');
  assert.equal(chip.at, word.t);
  assert.equal(chip.word, 'terah');
  const first = planReel(inputOf('stat', 'S', lineWith(text), [...STAT_SOURCES, ...said('saadhe terah')])).beats.flatMap((b) => b.chips).find((c) => c.n === '13.56');
  assert.equal(first.at, input.timeline.caps[7].words.find((w) => w.w === 'saadhe').t, 'sayIndex defaults to the first word');
  assert.throws(() => planReel({ ...input, sources: [...STAT_SOURCES, ...said('saadhe terah', 2)] }), plain);
});

test('CHIP_UNSAID: a sourced number with a unit that gets no chip is reported, not dropped silently', () => {
  const plan = planReel({ ...STAT, sources: [...STAT_SOURCES, src('epoch', 'Epoch AI, 2025', [2], [{ n: '77', unit: 'x' }])] });
  const w = plan.lint.issues.find((i) => i.rule === 'CHIP_UNSAID');
  assert.ok(w && w.severity === 'warn' && /77/.test(w.message) && /epoch/.test(w.message));
  assert.equal(plan.lint.ok, true);
  const crowded = { ...STAT, sources: [...STAT_SOURCES, src('c1', 'C1, 2025', [6], [{ n: '12', unit: 'x', say: 'india' }, { n: '13', unit: 'x', say: 'mein' }])] };
  assert.ok(planReel(crowded).lint.issues.some((i) => i.rule === 'CHIP_UNSAID' && /chip|beat/i.test(i.message)), 'a chip cut by the 2-per-beat limit is reported too');
});

test('tracker requests: a slot that cannot be placed and a different order are warned, the slots follow the clock', () => {
  const plan = planReel({ ...STAT, data: { tracker: { slots: ['415', '999', '0.24'] } } });
  assert.deepEqual(plan.tracker.slots.map((s) => s.n), ['0.24', '415']);
  const rules = plan.lint.issues.filter((i) => i.severity === 'warn').map((i) => i.rule);
  assert.ok(rules.includes('TRACKER_UNMATCHED'));
  assert.ok(rules.includes('TRACKER_ORDER'));
  assert.throws(() => planReel({ ...STAT, data: { tracker: { slots: ['1', '2', '3', '4', '5', '6'] } } }), plain);
});

test('checkPlan leaves the plan untouched (frozen input)', () => {
  const plan = JSON.parse(JSON.stringify(planReel(HACK)));
  const freeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };
  assert.doesNotThrow(() => checkPlan(freeze(plan), { timeline: HACK.timeline, sources: [] }));
});

test('a segment named like an object internal is refused with a clear message (it used to vanish silently)', () => {
  const t = STAT.timeline;
  for (const name of ['__proto__', 'constructor', 'prototype']) {
    const segs = JSON.parse(`{"${name}": [0, ${t.dur}]}`);
    assert.throws(() => planReel({ ...STAT, timeline: { ...t, segs } }), (e) => plain(e) && /reserved/.test(e.message) && e.message.includes(name), name);
  }
});
