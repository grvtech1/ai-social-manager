// Tests for the 5 move modules: contract, determinism, SVG render, Indian grouping, Hinglish parsing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { svgToPngAsync } from '../src/media/slides.js';
import { cardStyle } from '../src/media/card-style.js';

// ── helpers ──────────────────────────────────────────────────────────────────
const STYLE = cardStyle('blue');
const STYLE_PINK = cardStyle('pink');
const STYLE_NEO = cardStyle('neo');

function assertMoveContract(move) {
  assert.ok(typeof move.id === 'string' && move.id.length > 0, 'move.id must be a non-empty string');
  assert.ok(Number.isInteger(move.version) && move.version >= 1, 'move.version must be a positive integer');
  assert.ok(typeof move.defaults === 'object', 'move.defaults must be an object');
  assert.ok(typeof move.validate === 'function', 'move.validate must be a function');
  assert.ok(typeof move.size === 'function', 'move.size must be a function');
  assert.ok(typeof move.frame === 'function', 'move.frame must be a function');
  assert.ok(typeof move.spans === 'function', 'move.spans must be a function');
}

function assertValidResult(r) {
  assert.ok(typeof r === 'object' && r !== null, 'validate result must be an object');
  assert.ok('ok' in r, 'validate result must have ok field');
}

// ── progress-chip ─────────────────────────────────────────────────────────────
const { move: progressChip } = await import('../src/moves/lib/progress-chip.js');

test('progress-chip: contract shape', () => {
  assertMoveContract(progressChip);
  assert.equal(progressChip.id, 'progress-chip');
});

test('progress-chip: validate accepts valid params and rejects bad ones', () => {
  const ok = progressChip.validate({ current: 2, total: 5, label: 'Step' });
  assertValidResult(ok);
  assert.ok(ok.ok, JSON.stringify(ok));

  const badCurrent = progressChip.validate({ current: 0, total: 5, label: 'Step' });
  assert.ok(!badCurrent.ok, 'current < 1 should fail');

  const badTotal = progressChip.validate({ current: 3, total: 0, label: 'Step' });
  assert.ok(!badTotal.ok, 'total < 1 should fail');

  const overflow = progressChip.validate({ current: 6, total: 5, label: 'Step' });
  assert.ok(!overflow.ok, 'current > total should fail');
});

test('progress-chip: size returns positive integers in 1080x1920', () => {
  const s = progressChip.size({ current: 2, total: 5, label: 'Step' });
  assert.ok(s.w > 0 && s.w <= 1080, `w=${s.w}`);
  assert.ok(s.h > 0 && s.h <= 1920, `h=${s.h}`);
});

test('progress-chip: frame is deterministic', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const a = progressChip.frame(0.15, 2.0, params, STYLE);
  const b = progressChip.frame(0.15, 2.0, params, STYLE);
  assert.equal(a, b, 'same inputs must produce same SVG');
});

test('progress-chip: frame changes between t=0.1 and t=0.5 (entrance)', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const early = progressChip.frame(0.05, 2.0, params, STYLE);
  const mid = progressChip.frame(0.3, 2.0, params, STYLE);
  assert.notEqual(early, mid, 'frame must change during entrance');
});

test('progress-chip: frame holds after entrance (t=0.5 same as t=1.0)', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const a = progressChip.frame(0.5, 2.0, params, STYLE);
  const b = progressChip.frame(1.0, 2.0, params, STYLE);
  assert.equal(a, b, 'frame must hold after entrance');
});

test('progress-chip: spans covers the entrance', () => {
  const s = progressChip.spans(2.0, { current: 2, total: 5, label: 'Step' });
  assert.ok(Array.isArray(s) && s.length > 0, 'spans must be a non-empty array');
  assert.ok(s[0][0] === 0 || s[0][0] < 0.5, 'first span should start at or near 0');
});

test('progress-chip: SVG renders without error at 3 times', async () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const times = [0.0, 0.25, 1.0];
  for (const t of times) {
    const svg = progressChip.frame(t, 2.0, params, STYLE);
    assert.ok(svg.startsWith('<svg'), `t=${t}: SVG must start with <svg`);
    const png = await svgToPngAsync(svg);
    assert.ok(png.length > 100, `t=${t}: PNG must be non-trivial`);
  }
});

test('progress-chip: SVG contains current/total numbers', () => {
  const params = { current: 3, total: 7, label: 'Step' };
  const svg = progressChip.frame(1.0, 2.0, params, STYLE);
  assert.ok(svg.includes('3') && svg.includes('7'), 'SVG must include current and total');
});

// ── checklist ────────────────────────────────────────────────────────────────
const { move: checklist } = await import('../src/moves/lib/checklist.js');

test('checklist: contract shape', () => {
  assertMoveContract(checklist);
  assert.equal(checklist.id, 'checklist');
});

test('checklist: validate accepts valid params', () => {
  const ok = checklist.validate({ items: ['Pehla kaam', 'Doosra kaam', 'Teesra kaam'] });
  assertValidResult(ok);
  assert.ok(ok.ok, JSON.stringify(ok));
});

test('checklist: validate rejects empty items', () => {
  const bad = checklist.validate({ items: [] });
  assert.ok(!bad.ok, 'empty items should fail');
});

test('checklist: validate rejects non-array items', () => {
  const bad = checklist.validate({ items: 'not an array' });
  assert.ok(!bad.ok, 'non-array items should fail');
});

test('checklist: frame shows items one by one', () => {
  const params = { items: ['A', 'B', 'C'] };
  const d = 3.0;
  const early = checklist.frame(0.1, d, params, STYLE);
  const mid = checklist.frame(1.0, d, params, STYLE);
  const late = checklist.frame(2.5, d, params, STYLE);
  // At t=0.1 (before items), at least A should eventually appear
  assert.notEqual(early, late, 'frame must change over duration');
  // Late frame should have more items than mid
  assert.notEqual(mid, late);
});

test('checklist: SVG renders at 3 times', async () => {
  const params = { items: ['Login mat karo', 'Card details mat dena', 'Har step check karo'] };
  for (const t of [0.0, 1.5, 3.0]) {
    const svg = checklist.frame(t, 4.0, params, STYLE_PINK);
    assert.ok(svg.startsWith('<svg'), `t=${t}`);
    const png = await svgToPngAsync(svg);
    assert.ok(png.length > 100, `t=${t}: PNG must be non-trivial`);
  }
});

test('checklist: deterministic', () => {
  const params = { items: ['A', 'B', 'C'] };
  assert.equal(
    checklist.frame(1.5, 3.0, params, STYLE),
    checklist.frame(1.5, 3.0, params, STYLE),
  );
});

// ── step-card ─────────────────────────────────────────────────────────────────
const { move: stepCard } = await import('../src/moves/lib/step-card.js');

test('step-card: contract shape', () => {
  assertMoveContract(stepCard);
  assert.equal(stepCard.id, 'step-card');
});

test('step-card: validate accepts valid params', () => {
  const ok = stepCard.validate({ step: 2, total: 5, label: 'Prompt likho' });
  assertValidResult(ok);
  assert.ok(ok.ok, JSON.stringify(ok));
});

test('step-card: validate rejects step < 1', () => {
  assert.ok(!stepCard.validate({ step: 0, total: 5, label: 'x' }).ok);
});

test('step-card: SVG renders at 3 times', async () => {
  const params = { step: 2, total: 5, label: 'Prompt likho aur export karo' };
  for (const t of [0.0, 0.3, 1.5]) {
    const svg = stepCard.frame(t, 2.5, params, STYLE_NEO);
    assert.ok(svg.startsWith('<svg'), `t=${t}`);
    const png = await svgToPngAsync(svg);
    assert.ok(png.length > 100, `t=${t}: PNG`);
  }
});

test('step-card: contains step number in SVG', () => {
  const params = { step: 3, total: 5, label: 'Export karo' };
  const svg = stepCard.frame(1.0, 2.0, params, STYLE);
  assert.ok(svg.includes('3'), 'SVG must include step number');
});

test('step-card: deterministic', () => {
  const params = { step: 1, total: 3, label: 'Shuru karo' };
  assert.equal(
    stepCard.frame(0.5, 2.0, params, STYLE),
    stepCard.frame(0.5, 2.0, params, STYLE),
  );
});

// ── count-up ─────────────────────────────────────────────────────────────────
const { move: countUp, formatIndian, parseHinglish } = await import('../src/moves/lib/count-up.js');

test('count-up: contract shape', () => {
  assertMoveContract(countUp);
  assert.equal(countUp.id, 'count-up');
});

test('count-up: validate accepts valid params', () => {
  const ok = countUp.validate({ to: 40000 });
  assertValidResult(ok);
  assert.ok(ok.ok, JSON.stringify(ok));

  const withUnit = countUp.validate({ to: 120000, unit: 'lakh' });
  assert.ok(withUnit.ok, JSON.stringify(withUnit));

  const withFrom = countUp.validate({ from: 10000, to: 40000 });
  assert.ok(withFrom.ok, JSON.stringify(withFrom));
});

test('count-up: validate rejects non-numeric to', () => {
  assert.ok(!countUp.validate({ to: 'forty thousand' }).ok);
});

test('count-up: validate rejects from > to', () => {
  assert.ok(!countUp.validate({ from: 50000, to: 40000 }).ok);
});

test('count-up: validate rejects unknown unit', () => {
  assert.ok(!countUp.validate({ to: 1000, unit: 'million' }).ok);
});

// ── Indian grouping ───────────────────────────────────────────────────────────
test('formatIndian: basic Indian grouping', () => {
  assert.equal(formatIndian(40000), '40,000');
  assert.equal(formatIndian(120000), '1,20,000');
  assert.equal(formatIndian(10000000), '1,00,00,000');
  assert.equal(formatIndian(1000), '1,000');
  assert.equal(formatIndian(100), '100');
  assert.equal(formatIndian(0), '0');
});

test('formatIndian: with unit suffix', () => {
  assert.equal(formatIndian(40, 'hazaar'), '40 hazaar');
  assert.equal(formatIndian(1.2, 'lakh'), '1.2 lakh');
  assert.equal(formatIndian(2, 'crore'), '2 crore');
  assert.equal(formatIndian(75, '%'), '75%');
});

test('formatIndian: rupee prefix', () => {
  const r = formatIndian(40000, '₹');
  assert.ok(r.startsWith('₹') || r.includes('₹'), `expected ₹ in "${r}"`);
});

// ── Hinglish number parsing ───────────────────────────────────────────────────
test('parseHinglish: "40 hazaar" → 40000', () => {
  assert.equal(parseHinglish('40 hazaar'), 40000);
});

test('parseHinglish: "dedh lakh" → 150000', () => {
  assert.equal(parseHinglish('dedh lakh'), 150000);
});

test('parseHinglish: "dhai crore" → 25000000', () => {
  assert.equal(parseHinglish('dhai crore'), 25000000);
});

test('parseHinglish: "2 crore" → 20000000', () => {
  assert.equal(parseHinglish('2 crore'), 20000000);
});

test('parseHinglish: "1.2 lakh" → 120000', () => {
  assert.equal(parseHinglish('1.2 lakh'), 120000);
});

test('parseHinglish: plain digits "40000" → 40000', () => {
  assert.equal(parseHinglish('40000'), 40000);
});

test('parseHinglish: digits with commas "40,000" → 40000', () => {
  assert.equal(parseHinglish('40,000'), 40000);
});

test('parseHinglish: Indian-comma-separated "1,20,000" → 120000', () => {
  assert.equal(parseHinglish('1,20,000'), 120000);
});

test('parseHinglish: Devanagari digits "४०,०००" → 40000', () => {
  assert.equal(parseHinglish('४०,०००'), 40000);
});

test('parseHinglish: "savaa lakh" → 125000', () => {
  assert.equal(parseHinglish('savaa lakh'), 125000);
});

test('parseHinglish: returns null for unrecognised input', () => {
  assert.equal(parseHinglish('some random text'), null);
});

// ── count-up SVG ──────────────────────────────────────────────────────────────
test('count-up: SVG renders at 3 times', async () => {
  const params = { to: 40000 };
  for (const t of [0.0, 0.5, 2.0]) {
    const svg = countUp.frame(t, 3.0, params, STYLE);
    assert.ok(svg.startsWith('<svg'), `t=${t}`);
    const png = await svgToPngAsync(svg);
    assert.ok(png.length > 100, `t=${t}: PNG`);
  }
});

test('count-up: SVG contains final number when held (after count ends)', () => {
  const params = { to: 40000 };
  // countEnd = d - EXIT_DUR = 3.0 - 0.2 = 2.8; use t=2.85 to be past countEnd
  const svg = countUp.frame(2.85, 3.0, params, STYLE);
  assert.ok(svg.includes('40,000'), `expected "40,000" in SVG at hold, got: ${svg.slice(0, 300)}`);
});

test('count-up: with lakh unit shows formatted value', () => {
  const params = { to: 120000, unit: 'lakh' };
  const svg = countUp.frame(2.0, 3.0, params, STYLE_PINK);
  assert.ok(svg.includes('lakh') || svg.includes('1.2'), `expected "lakh" or "1.2" in SVG: ${svg.slice(0, 300)}`);
});

test('count-up: deterministic', () => {
  const params = { to: 120000, unit: 'lakh' };
  assert.equal(
    countUp.frame(1.0, 3.0, params, STYLE),
    countUp.frame(1.0, 3.0, params, STYLE),
  );
});

// ── workflow-card ─────────────────────────────────────────────────────────────
const { move: workflowCard } = await import('../src/moves/lib/workflow-card.js');

test('workflow-card: contract shape', () => {
  assertMoveContract(workflowCard);
  assert.equal(workflowCard.id, 'workflow-card');
});

test('workflow-card: validate accepts valid params', () => {
  const ok = workflowCard.validate({ steps: ['Record karo', 'Upload karo', 'Publish karo'] });
  assertValidResult(ok);
  assert.ok(ok.ok, JSON.stringify(ok));
});

test('workflow-card: validate rejects less than 2 steps', () => {
  assert.ok(!workflowCard.validate({ steps: ['Just one'] }).ok);
});

test('workflow-card: validate rejects more than 6 steps', () => {
  assert.ok(!workflowCard.validate({ steps: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }).ok);
});

test('workflow-card: boxes appear in order (early is different from fully-visible)', () => {
  const params = { steps: ['Idea', 'Script', 'Record', 'Publish'] };
  const d = 4.0;
  // early: t=0.1 — only box 0 is partly visible; late: t=1.5 — all 4 boxes fully visible
  // With stagger=0.4, box 3 starts at 1.2, done by 1.5 — so t=1.5 is the first fully-visible frame
  const early = workflowCard.frame(0.1, d, params, STYLE);
  const late = workflowCard.frame(1.5, d, params, STYLE);
  assert.notEqual(early, late, 'early frame (box 0 entering) must differ from fully-visible frame');
});

test('workflow-card: SVG renders at 3 times', async () => {
  const params = { steps: ['Idea', 'Script', 'Publish'] };
  for (const t of [0.0, 1.0, 3.0]) {
    const svg = workflowCard.frame(t, 4.0, params, STYLE_NEO);
    assert.ok(svg.startsWith('<svg'), `t=${t}`);
    const png = await svgToPngAsync(svg);
    assert.ok(png.length > 100, `t=${t}: PNG`);
  }
});

test('workflow-card: deterministic', () => {
  const params = { steps: ['A', 'B', 'C'] };
  assert.equal(
    workflowCard.frame(1.5, 3.0, params, STYLE),
    workflowCard.frame(1.5, 3.0, params, STYLE),
  );
});

test('workflow-card: final frame contains all step labels', () => {
  const params = { steps: ['Idea', 'Script', 'Publish'] };
  const svg = workflowCard.frame(3.0, 3.5, params, STYLE);
  for (const step of params.steps) {
    assert.ok(svg.includes(step), `SVG missing step "${step}"`);
  }
});
