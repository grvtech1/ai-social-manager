// A point of the script with two sentences: every screen calls it by the point's number. Made-up data, no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { linesModel } from '../public/v5/features/takes/lines.model.js';
import { linesView } from '../public/v5/features/takes/lines.view.js';
import { takesModel } from '../public/v5/features/takes/takes.model.js';
import { lineIndex } from '../public/v5/features/record/before.model.js';

const scenes = [{ n: 1, sceneId: 'hook', narration: 'First one. Second one.' }, { n: 2, sceneId: 'ctx', narration: 'Third one.' }, { n: 3, sceneId: 'cta', narration: 'Fourth one. Fifth one.' }];
const row = (id, text, more = {}) => ({ id, sceneId: id.split(':')[0], text, status: 'kept', takeId: 't1', start: 1, end: 3, ...more });
const gone = { status: 'missing', takeId: null, start: 0, end: 0 };
const PLAN = { engine: 'lines', madeAt: '2026-12-21T10:00:00.000Z', lines: [row('hook:1', 'First one.'), row('hook:2', 'Second one.'), row('ctx:1', 'Third one.'), row('cta:1', 'Fourth one.', gone), row('cta:2', 'Fifth one.', gone)] };
const strips = [{ id: 't1', label: 'Take 1' }];
const model = () => linesModel({ answer: { plan: PLAN, lines: scenes }, strips });
const view = () => String(linesView(model(), { id: 'v1', busy: false }));
const times = (text, part) => text.split(part).length - 1;

test('the two sentences of a point stand under its one number, the point with words in no take first', () => {
  const m = model();
  assert.deepEqual(m.points.map((p) => [p.n, p.rows.map((r) => r.text)]), [[3, ['Fourth one.', 'Fifth one.']], [1, ['First one.', 'Second one.']], [2, ['Third one.']]]);
  assert.equal(m.missing, 1, 'one line of the script, not two sentences');
  const html = view();
  for (const n of [1, 2, 3]) assert.equal(times(html, `>Line ${n}</span>`), 1, `Line ${n} is written once`);
  assert.doesNotMatch(html, />Line [45]<|>Line 3[ab]</);
});

test('one button to record that line again, named by the number Record shows for it', () => {
  const html = view();
  assert.equal(times(html, 'Record line 3 again'), 1);
  assert.match(html, /href="#\/record\/v1\?line=cta"/);
  const detail = { version: { package: { scenes: scenes.map((s) => ({ id: s.sceneId, narration: s.narration })) } } };
  assert.equal(lineIndex(detail, 'cta') + 1, 3);
});

test('the buttons of two sentences of one line are told apart by their words', () => {
  const html = view();
  assert.match(html, /aria-label="Choose from a take: line 3, “Fourth one\.”"/);
  assert.match(html, /aria-label="Choose from a take: line 3, “Fifth one\.”"/);
});

test('a take is said to be used for points of the script, each named once', () => {
  const take = { id: 't1', name: 'a.mp4', url: '/files/uploads/a.mp4', createdAt: '2026-12-20T10:00:00.000Z', seconds: 42, measured: true, transcript: { words: 1, text: 'x' }, exclude: [] };
  const m = takesModel({ answer: { takes: [take], total: 1, maxTakes: 30, plan: PLAN, lines: scenes, jobs: {} }, words: { lines: 5, takes: [{ id: 't1', words: [], says: [1, 2, 3] }] }, jobs: [], video: {}, changed: null });
  assert.equal(m.strips[0].used.text, 'Used for lines 1 and 2');
  assert.equal(m.strips[0].saysText, 'Says 3 of 5 sentences', 'what is counted there is sentences');
  assert.equal(m.missing, '1 line is in no take. Record it, then come back.');
});
