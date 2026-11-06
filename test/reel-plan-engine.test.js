import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planReel } from '../src/content/reel-plan.js';
import { checkPlan, loadContract, validateParams, validateSchema, numbersOnScreen, normNumber } from '../src/content/reel-plan-rules.js';
import { canonicalJson, sha256 } from '../src/core/util.js';
import { src, STAT_LINES, STAT_SOURCES, HACK_LINES, inputOf, STAT, NEWS, HACK, rulesOf, verify, withBeat, mapBeats, merged, quietPair } from './fixtures/reel-plan/synth.js';

// Rules that match the engine lint (runner lib/lint.mjs, lint-v11.mjs): NUMBER on every string, PAYOFF, NAMEDSRC,
// STALEHEAD, FLIPDENSITY, CHANGES, tracker, and the engineCode of each finding.
const plan = planReel(STAT);
const find = (p, f) => p.beats.find(f);
const heard = (input, beat) => input.timeline.caps.flatMap((c) => c.words).filter((w) => w.t >= beat.from - 0.02 && w.t < beat.to);

test('NUMBERSRC reads every string of params and the chip source label, not a skip list', () => {
  const hero = find(plan, (b) => b.recipe.startsWith('hero3d'));
  const loud = (patch) => verify(withBeat(plan, hero.id, { params: { ...hero.params, ...patch } })).issues.filter((i) => i.rule === 'NUMBERSRC');
  assert.ok(loud({ subject: 'rack 7777' }).length, 'a number in subject');
  assert.ok(loud({ prop: 'bulb 4242' }).length, 'a number in prop');
  const chipBeat = find(plan, (b) => b.chips.length);
  const badLabel = withBeat(plan, chipBeat.id, { chips: [{ ...chipBeat.chips[0], s: 'Nobody, 2077' }] });
  assert.ok(verify(badLabel).issues.some((i) => i.rule === 'NUMBERSRC' && /2077/.test(i.message)), 'a number in a chip label');
  const q = find(plan, (b) => b.recipe.startsWith('quoteCard'));
  const badId = withBeat(plan, q.id, { params: { ...q.params, sourceId: 'made-up-9876' } });
  assert.ok(verify(badId).issues.some((i) => i.rule === 'NUMBERSRC' && /9876/.test(i.message)), 'a sourceId that is not in the sources file');
  assert.equal(rulesOf(verify(plan)).includes('NUMBERSRC'), false, 'ids and labels of covering sources are in the sources file');
});

test('a command or host with an unsourced number is not planned as a terminal or browser beat', () => {
  const lines = HACK_LINES.map((l) => (l.text.includes('git commit') ? { ...l, text: 'Ek line chalao `git reset HEAD~12` aur galti theek ho jayegi.' } : l));
  const p = planReel(inputOf('hack', 'Hack', lines, []));
  const beat = p.beats.find((b) => b.line === 5);
  assert.notEqual(beat.recipe.split('@')[0], 'terminal');
  assert.equal(p.lint.ok, true);
});

test('PAYOFF: a beat that says a number needs it in the headline or in spokenOnly', () => {
  const b = find(plan, (x) => x.chips.some((c) => c.n === '0.24'));
  const caption = STAT.timeline.caps[b.line - 1].words;
  const words = caption.slice(0, 3).map((w, i) => ({ w: w.w, t: w.t, ...(i === 0 ? { key: true } : {}) }));
  const bare = verify(withBeat(plan, b.id, { headline: { words } }));
  assert.ok(bare.issues.some((i) => i.rule === 'PAYOFF' && i.beat === b.id && i.engineCode === 'PAYOFF'));
  const declared = verify(withBeat(plan, b.id, { headline: { words }, spokenOnly: ['0.24', 'watt-hour'] }));
  assert.equal(declared.issues.some((i) => i.rule === 'PAYOFF'), false);
});

test('PAYOFF: an unsourced number is left out of the headline and listed in spokenOnly', () => {
  const lines = STAT_LINES.map((l, i) => (i === 7 ? { ...l, text: 'Toh phir problem ek sawaal nahi, roz ke 999 sawaal hain, yaad rakhna.' } : l));
  const p = planReel(inputOf('stat', 'S', lines, STAT_SOURCES));
  assert.equal(p.lint.ok, true, JSON.stringify(p.lint.issues.filter((i) => i.severity === 'error')));
  const beat = p.beats.find((b) => b.spokenOnly);
  assert.ok(beat && beat.spokenOnly.includes('999'));
  assert.equal(beat.headline.words.some((w) => w.w.includes('999')), false);
});

test('NAMEDSRC: a named source that is spoken stays in the headline', () => {
  for (const b of plan.beats) {
    const said = heard(STAT, b).map((w) => w.w.toLowerCase()).join(' ');
    if (said.includes('sam altman')) assert.ok(b.headline.words.map((w) => w.w.toLowerCase()).join(' ').includes('sam altman'), `${b.id} keeps Sam Altman`);
  }
  assert.deepEqual(plan.namedSources, ['Sam Altman']);
  const b = find(plan, (x) => heard(STAT, x).some((w) => w.w === 'Altman'));
  const caption = STAT.timeline.caps[b.line - 1].words;
  const words = caption.slice(-5).map((w, i) => ({ w: w.w, t: w.t, ...(i === 0 ? { key: true } : {}) }));
  const res = verify(withBeat(plan, b.id, { headline: { words } }));
  assert.ok(res.issues.some((i) => i.rule === 'NAMEDSRC' && i.engineCode === 'NAMEDSRC'));
});

test('STALEHEAD: a headline that stops 1.8 s before the voice does is refused; the planner never makes one', () => {
  const slow = inputOf('stat', 'S', STAT_LINES, STAT_SOURCES, {}, 0.5);
  const p = planReel(slow);
  assert.equal(p.lint.issues.some((i) => i.rule === 'STALEHEAD'), false);
  const b = p.beats.reduce((a, x) => (x.to - x.from > a.to - a.from ? x : a));
  assert.ok(b.to - b.from >= 2.5);
  const words = heard(slow, b).slice(0, 2).map((w, i) => ({ w: w.w, t: w.t, ...(i === 0 ? { key: true } : {}) }));
  const res = checkPlan(withBeat(p, b.id, { headline: { words } }), { timeline: slow.timeline, sources: slow.sources });
  assert.ok(res.issues.some((i) => i.rule === 'STALEHEAD' && i.engineCode === 'STALEHEAD'), JSON.stringify(res.issues.map((i) => i.rule)));
});

test('engineCode: every finding names the engine lint code it matches', () => {
  const codes = (p) => Object.fromEntries(verify(p).issues.map((i) => [i.rule, i.engineCode]));
  assert.equal(codes(mapBeats(plan, (b) => ({ ...b, events: [], eventWords: [], eventKinds: [] }))).EVENTRATE, 'CHANGES');
  assert.equal(codes(merged(plan, quietPair(plan))).GAPSPAN, 'GAPSPAN');
  assert.equal(codes(mapBeats(plan, (b) => ({ ...b, theme: 'paper', in: undefined }))).LIGHTSHARE, 'LIGHT');
  const bad = withBeat(plan, plan.beats[1].id, { chips: [{ ...plan.beats.find((b) => b.chips.length).chips[0], v: '99 MW' }] });
  assert.equal(verify(bad).issues.find((i) => i.rule === 'NUMBERSRC').engineCode, 'NUMBER');
  const gap = verify(mapBeats(plan, (b, i) => (i === 3 ? { ...b, from: b.from + 0.5 } : b))).issues.filter((i) => i.rule === 'COVERAGE');
  assert.ok(gap.some((i) => i.engineCode === 'GAP'));
  assert.ok(verify(mapBeats(plan, (b, i) => (i === 2 ? { ...b, id: 'bad id!' } : b))).issues.some((i) => i.engineCode === 'SPEC'));
  assert.ok(verify({ ...plan, chapters: plan.chapters.map((c, i) => (i === 1 ? { ...c, a: c.a + 1 } : c)) }).issues.some((i) => i.engineCode === 'CHAPTER'));
  assert.ok(verify(mapBeats(plan, (b, i) => (i === 2 ? { ...b, to: b.from } : b))).issues.some((i) => i.engineCode === 'ORDER'));
});

test('chapters must run back to back (the engine has no gap tolerance beyond 0.02 s)', () => {
  const gapped = { ...plan, chapters: plan.chapters.map((c, i) => (i === 2 ? { ...c, a: c.a + 0.5, b: c.b + 0.5 } : c)) };
  assert.ok(verify(gapped).issues.some((i) => i.rule === 'COVERAGE' && i.engineCode === 'CHAPTER' && /back to back|start/i.test(i.message)));
});

const flipPlan = (spacing) => ({
  ...plan, duration: 40,
  beats: [0, 1, 2, 3, 4].map((k) => ({ id: `f${k}`, from: k * spacing, to: (k + 1) * spacing, line: 1, theme: k % 2 ? 'dark' : 'paper', ...(k ? { in: { type: 'crossfade', dur: 0.2 } } : {}), events: [], chips: [], headline: { words: [] } })),
});
test('FLIPDENSITY: four theme changes 12.0 s apart are refused (the edge counts), 12.5 s apart pass', () => {
  assert.ok(verify(flipPlan(4)).issues.some((i) => i.rule === 'FLIPDENSITY' && i.engineCode === 'FLIPDENSITY'));
  assert.equal(verify(flipPlan(4.2)).issues.some((i) => i.rule === 'FLIPDENSITY'), false);
});

test('changes per minute do not count the first beat start and do count tracker landings', () => {
  const two = (slots) => ({ ...plan, duration: 20, tracker: { title: 't', slots }, beats: [{ id: 'a', from: 0, to: 10, line: 1, theme: 'paper', events: [], chips: [], headline: { words: [] } }, { id: 'b', from: 10, to: 20, line: 2, theme: 'paper', events: [], chips: [], headline: { words: [] } }] });
  assert.equal(verify(two([])).stats.changes, 1);
  assert.equal(verify(two([{ beat: 'a', at: 5, n: '0.24', u: 'Wh', sourceId: 'google-2025' }])).stats.changes, 2);
  assert.equal(verify(two([])).stats.changesPerMin, 3);
});

test('tracker: 1-5 slots in time order; no tracker object when no chip is sayable', () => {
  const slot = (at) => ({ beat: plan.beats[0].id, at, n: '0.24', u: 'Wh', sourceId: 'google-2025' });
  assert.ok(verify({ ...plan, tracker: { title: 't', slots: [] } }).issues.some((i) => i.rule === 'TRACKER' && i.engineCode === 'TRACKER'));
  assert.ok(verify({ ...plan, tracker: { title: 't', slots: [1, 2, 3, 4, 5, 6].map(slot) } }).issues.some((i) => i.rule === 'TRACKER'));
  assert.ok(verify({ ...plan, tracker: { title: 't', slots: [slot(9), slot(3)] } }).issues.some((i) => i.rule === 'TRACKER' && /before/.test(i.message)));
  const none = planReel(inputOf('stat', 'S', STAT_LINES.slice(0, 1), []));
  assert.equal(none.tracker, null);
});

test('maxChipsPerBeat is enforced', () => {
  const b = find(plan, (x) => x.chips.length);
  assert.ok(verify(withBeat(plan, b.id, { chips: [b.chips[0], b.chips[0], b.chips[0]] })).issues.some((i) => i.rule === 'CHIPS'));
});

test('quoteCard never puts the narrator in a real person\'s mouth: named sources are a paraphrase source card', () => {
  const news = planReel(NEWS);
  const cards = news.beats.filter((b) => b.recipe.startsWith('quoteCard') && b.params.attribution);
  assert.ok(cards.length >= 1);
  for (const c of cards) assert.equal(c.params.mode, 'paraphrase');
  assert.match(validateParams(loadContract(), 'quoteCard@1', { text: 'x' }).join(';'), /mode.*required/);
  const b = cards[0];
  const res = verify(withBeat(news, b.id, { params: { ...b.params, mode: 'verbatim' } }), NEWS);
  assert.ok(res.issues.some((i) => i.rule === 'QUOTEPUT' && i.severity === 'warn'));
  assert.equal(res.ok, true, 'a warning, not an error');
});

test('contract params: compare labels, plate (real demos only), hero3d prop, barRace per-bar time, checklist items with ticks', () => {
  const c = loadContract();
  const side = { value: '1', unit: 'x', label: 'Google', sourceId: 'a' };
  assert.deepEqual(validateParams(c, 'compare@1', { left: side, right: side }), []);
  assert.match(validateParams(c, 'compare@1', { left: { value: '1', unit: 'x', sourceId: 'a' }, right: side }).join(';'), /label.*required/);
  const plate = { asset: 'plates/demo-night.jpg', credit: 'Vendor demo, 2026', origin: 'real' };
  assert.deepEqual(validateParams(c, 'plate@1', plate), []);
  assert.match(validateParams(c, 'plate@1', { ...plate, origin: 'generated' }).join(';'), /origin.*one of/);
  assert.match(validateParams(c, 'plate@1', { ...plate, asset: '../x.jpg' }).join(';'), /asset.*pattern/);
  assert.match(validateParams(c, 'plate@1', { asset: plate.asset, origin: 'real' }).join(';'), /credit.*required/);
  assert.match(validateParams(c, 'hero3d@1', { subject: 's', camera: 'push', prop: 'unicorn' }).join(';'), /prop.*one of/);
  assert.match(validateParams(c, 'barRace@1', { bars: [{ label: 'a', value: '1', sourceId: 'x' }, { label: 'b', value: '2', sourceId: 'x' }] }).join(';'), /at.*required/);
  assert.match(validateParams(c, 'checklist@1', { items: ['plain text'], active: 0 }).join(';'), /object/);
  assert.ok(c.reelTypes.launch.recipes.includes('plate'));
});

test('checklist shows only the steps already said, each with its tick time, and never more than 6', () => {
  const lines = Array.from({ length: 9 }, (_, i) => ({ seg: i === 0 ? 'hook' : 'steps', text: i === 0 ? 'Ye ek chhota hack hai jo tumhara kaam aasaan karega, dekho.' : `Step number ${'abcdefgh'[i - 1]} yeh hai aur ise poora karo dhyan se.` }));
  const input = inputOf('hack', 'Steps', [...lines, { seg: 'end', text: 'Comment mein GIT likho, cheat sheet DM mein mil jayegi.' }], []);
  const p = planReel(input);
  assert.equal(p.lint.ok, true, JSON.stringify(p.lint.issues.filter((i) => i.severity === 'error')));
  const lists = p.beats.filter((b) => b.recipe.startsWith('checklist'));
  assert.ok(lists.length >= 8);
  for (const b of lists) {
    const cap = input.timeline.caps[b.line - 1];
    assert.ok(b.params.items.length <= 6 && b.params.active === b.params.items.length - 1 && b.params.active <= 5);
    assert.equal(b.params.items.at(-1).at, cap.a, 'the current step ticks when its line starts');
    assert.ok(b.params.items.every((it) => it.at <= b.to), 'no step from a later line');
  }
  const first = lists[0];
  assert.equal(first.params.items.length, 1);
  const spoiler = { ...first.params, items: [...first.params.items, { text: 'later step', at: first.to + 5 }] };
  assert.ok(verify(withBeat(p, first.id, { params: spoiler }), input).issues.some((i) => i.rule === 'PARAMS' && /later|after/i.test(i.message)));
});

test('a source must say where it comes from: origin is required, not defaulted', () => {
  const { origin, ...noOrigin } = STAT_SOURCES[0];
  assert.ok(origin);
  assert.throws(() => planReel({ ...STAT, sources: [noOrigin] }), /origin/);
});

test('the plan records the contract hash and validates against the plan.json schema of the contract', () => {
  const c = loadContract();
  assert.equal(plan.contractSha, sha256(canonicalJson(c)));
  assert.deepEqual(validateSchema(c.engineSpec.planSchema, plan), []);
  assert.ok(validateSchema(c.engineSpec.planSchema, { ...plan, duration: 'long' }).length > 0);
  const { beats, ...noBeats } = plan;
  assert.match(validateSchema(c.engineSpec.planSchema, noBeats).join(';'), /beats.*required/);
  assert.deepEqual(validateSchema(c.engineSpec.planSchema, planReel(HACK)), []);
});

test('engineSpec tells the spec writer how to map the plan to the engine spec', () => {
  const { engineSpec: e, recipes } = loadContract();
  assert.equal(e.fieldMap.beat.from, 'a');
  assert.equal(e.fieldMap.beat.to, 'b');
  assert.equal(e.fieldMap.trackerSlot.at, 't');
  assert.equal(e.fieldMap.beat['in.hard'], 'hard');
  assert.match(e.scene.path, /engine\/recipes\/<id>\/v<n>\.js/);
  assert.equal(e.chapters.gapTolerance, 0.02);
  assert.equal(e.poses.minDistinct, 8);
  assert.ok(e.poses.rotation.length >= 8);
  for (const id of Object.keys(recipes)) assert.ok(e.poses.defaultByRecipe[id], `${id} has a default pose`);
  assert.equal(e.poses.checklistStepPose.pattern, 'count_<step>');
  assert.match(e.sourcesFile, /id.*label/i);
});

test('number forms: 2.3x and 1.5k read as 2.3 and 1.5', () => {
  assert.equal(normNumber('2.3x'), '2.3');
  assert.equal(normNumber('1,500'), '1500');
  assert.deepEqual(numbersOnScreen('2.3x aur 1.5k views'), ['2.3', '1.5']);
  const lines = STAT_LINES.map((l, i) => (i === 7 ? { ...l, text: 'Toh phir problem 2.3x badi hai, roz ke arabon sawaal hain, yaad rakhna.' } : l));
  const p = planReel(inputOf('stat', 'S', lines, [...STAT_SOURCES, src('calc', 'Our maths', [8], [{ n: '2.3x' }])]));
  assert.equal(p.lint.ok, true, JSON.stringify(p.lint.issues.filter((i) => i.severity === 'error')));
});

// ---- CHIPSPOIL exactly as the engine measures it (lint-v11.mjs): the first spoken word that holds the chip's digits
// anywhere in [beat.from - 0.5, beat.to + 4] across all caption units; a chip may not show more than 0.3 s before it. ----
const digitsOf = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((t) => t.replace(/,/g, ''));
function engineChipSpoil(p, input) {
  const words = input.timeline.caps.flatMap((c) => c.words);
  return p.beats.flatMap((b) => b.chips.flatMap((c) => digitsOf(c.v).filter((n) => n.length > 1 || n.includes('.')).flatMap((n) => {
    const hit = words.find((w) => w.t >= b.from - 0.5 && w.t <= b.to + 4 && digitsOf(w.w).includes(n));
    return hit && c.at < hit.t - 0.3 - 1e-6 ? [`${b.id} ${c.v} ${r(hit.t - c.at)} s early`] : [];
  })));
}
const r = (x) => Math.round(x * 10) / 10;
const edgeLines = (a, b) => STAT_LINES.map((l, i) => (i === 4 ? { ...l, text: a } : i === 5 && b ? { ...l, text: b } : l));

test('CHIPSPOIL: a say chip whose number is also said as digits later in the line goes on the digit word', () => {
  const input = inputOf('stat', 'Edge', edgeLines('Ye 2030 tak lagbhag doguni ho sakti hai, matlab poore 945 terawatt-hour.'), STAT_SOURCES);
  const p = planReel(input);
  assert.deepEqual(engineChipSpoil(p, input), []);
  assert.equal(p.lint.ok, true, JSON.stringify(p.lint.issues.filter((i) => i.severity === 'error')));
  const chip = p.beats.flatMap((b) => b.chips).find((c) => c.n === '945');
  assert.equal(chip.at, input.timeline.caps[4].words.find((w) => w.w.startsWith('945')).t);
  assert.equal(chip.word, '945');
});

test('CHIPSPOIL: digits at the start of the next line (within 4 s) hold the chip back, never earlier than 0.3 s before them', () => {
  const input = inputOf('stat', 'Edge', edgeLines('Ye 2030 tak lagbhag doguni ho sakti hai, aur kaaran AI hai.', '945 terawatt-hour, aur India mein 375 megawatt se 1,500 megawatt tak chaar guna.'), STAT_SOURCES);
  const p = planReel(input);
  assert.deepEqual(engineChipSpoil(p, input), []);
  assert.equal(p.lint.ok, true, JSON.stringify(p.lint.issues.filter((i) => i.severity === 'error')));
  const beat = p.beats.find((b) => b.chips.some((c) => c.n === '945'));
  assert.ok(beat, 'the chip is kept, just later');
  const chip = beat.chips.find((c) => c.n === '945');
  assert.ok(chip.at <= beat.to && chip.at >= input.timeline.caps[5].words[0].t - 0.3 - 1e-6);
});

test('CHIPSPOIL: the rule uses the engine search and names the engine code', () => {
  const input = inputOf('stat', 'Edge', edgeLines('Ye 2030 tak lagbhag doguni ho sakti hai, matlab poore 945 terawatt-hour.'), STAT_SOURCES);
  const p = planReel(input);
  const b = p.beats.find((x) => x.chips.some((c) => c.n === '945'));
  const early = withBeat(p, b.id, { chips: b.chips.map((c) => ({ ...c, at: input.timeline.caps[4].words.find((w) => w.w === 'doguni').t, word: 'doguni' })) });
  const hit = verify(early, input).issues.find((i) => i.rule === 'CHIPSPOIL' && /945/.test(i.message));
  assert.ok(hit && hit.engineCode === 'CHIPSPOIL', JSON.stringify(verify(early, input).issues.slice(0, 3)));
  for (const plan of [planReel(STAT), planReel(NEWS), planReel(HACK)]) assert.deepEqual(engineChipSpoil(plan, plan.type === 'hack' ? HACK : STAT), []);
});

test('poses: only count_1..count_3 exist in the rig, so checklist steps 4 and 5 use the rotation', () => {
  const p = loadContract().engineSpec.poses;
  assert.deepEqual(p.checklistStepPose.steps, [1, 2, 3]);
  assert.match(p.checklistStepPose.note, /step 4/i);
});

test('an [OPINION] script line marks its beats opinion:true (held for his OK), and the schema allows it', () => {
  const script = STAT.script.replace('7. Sam Altman', '7. [OPINION — needs his OK] Sam Altman');
  assert.notEqual(script, STAT.script);
  const p = planReel({ ...STAT, script });
  const flagged = p.beats.filter((b) => b.opinion === true);
  assert.ok(flagged.length >= 1 && flagged.every((b) => b.line === 7));
  assert.equal(p.beats.filter((b) => b.line === 7).length, flagged.length);
  assert.equal(p.beats.filter((b) => b.line !== 7).some((b) => 'opinion' in b), false);
  assert.deepEqual(validateSchema(loadContract().engineSpec.planSchema, p), []);
  const w = p.lint.issues.find((i) => i.rule === 'OPINION');
  assert.ok(w && w.severity === 'warn' && /OK/.test(w.message));
  assert.equal(p.lint.ok, true);
  assert.equal(planReel(STAT).lint.issues.some((i) => i.rule === 'OPINION'), false);
});
