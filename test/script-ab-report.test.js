// Summary and plain-text report of the script A/B run. scripts/eval/script-ab-report.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, renderReport, sideBySide } from '../scripts/eval/script-ab-report.mjs';

const score = ({ quality = true, rules = true, relate = false, mistake = false, loop = false, fear = 0, hype = 0, watchEnd = 0, words = 100, seconds = 40 } = {}) => ({
  quality: { pass: quality, warnings: quality ? [] : [{ phrase: 'x' }] },
  rules: { pass: rules, findings: rules ? [] : [{ rule: 'aap', detail: 'd' }] },
  features: { relate, mistake, loop },
  banned: { fear: Array(fear).fill('shock'), hype: Array(hype).fill('secret'), watchEnd: Array(watchEnd).fill('end tak'), total: fear + hype + watchEnd },
  words,
  seconds,
});
const scene = (narration) => ({ id: 's', role: 'explanation', narration });
const okArm = (sc, lines = ['Ek line hai.']) => ({ status: 'ok', script: { scenes: lines.map(scene) }, score: sc, provider: 'p', model: 'm:free', error: null, attempts: 1 });
const skippedArm = { status: 'skipped', script: null, score: null, provider: null, model: null, error: 'busy', attempts: 3 };

const results = {
  cases: [
    { id: 'c1', title: 'Made-up topic one', A: okArm(score({ quality: true, words: 100, seconds: 40 }), ['Line A1.', 'Line A2.']), B: okArm(score({ quality: true, relate: true, mistake: true, loop: true, words: 120, seconds: 48 }), ['Line B1.']) },
    { id: 'c2', title: 'Made-up topic two', A: okArm(score({ quality: false, rules: false, hype: 1, words: 80, seconds: 32 })), B: okArm(score({ relate: true, watchEnd: 1, fear: 1, words: 100, seconds: 40 })) },
    { id: 'c3', title: 'Made-up topic three', A: okArm(score()), B: skippedArm },
  ],
  meta: { calls: 6, stoppedEarly: null, wordsPerSecond: 2.5, models: ['m:free'] },
};

test('summarize compares A and B on the cases where both scripts were scored', () => {
  const s = summarize(results);
  assert.equal(s.paired, 2);
  assert.equal(s.A.qualityPass, 1);
  assert.equal(s.B.qualityPass, 2);
  assert.equal(s.B.relate, 2);
  assert.equal(s.A.relate, 0);
  assert.equal(s.B.mistake, 1);
  assert.equal(s.B.loop, 1);
  assert.equal(s.A.banned.hype, 1);
  assert.equal(s.B.banned.watchEnd, 1);
  assert.equal(s.B.banned.fear, 1);
  assert.equal(s.A.avgWords, 90);
  assert.equal(s.B.avgSeconds, 44);
  assert.deepEqual(s.A.status, { ok: 3, invalid: 0, skipped: 0, not_run: 0 });
  assert.deepEqual(s.B.status, { ok: 2, invalid: 0, skipped: 1, not_run: 0 });
});

test('summarize counts scripts with marks read out, and the pairs where A and B used the same model', () => {
  const marked = { ...okArm({ ...score(), marks: ['//', '*wow*'] }), model: 'other:free' };
  const s = summarize({ cases: [...results.cases, { id: 'c4', title: 'Made-up topic four', A: okArm(score()), B: marked }], meta: {} });
  assert.equal(s.paired, 3);
  assert.equal(s.B.marks, 1);
  assert.equal(s.A.marks, 0);
  assert.equal(s.sameModel, 2);
  const text = renderReport({ cases: [...results.cases, { id: 'c4', title: 'Made-up topic four', A: okArm(score()), B: marked }], meta: {} });
  assert.match(text, /Scripts with marks read out/);
  assert.match(text, /Same model for A and B \| 2\/3/);
});

test('summarize with nothing paired gives zeros, not NaN', () => {
  const s = summarize({ cases: [{ id: 'c', title: 'Made-up topic', A: skippedArm, B: skippedArm }], meta: {} });
  assert.equal(s.paired, 0);
  assert.equal(s.A.avgWords, 0);
  assert.equal(s.B.qualityPass, 0);
});

test('sideBySide pairs the lines by position and keeps a pipe from breaking the table', () => {
  const rows = sideBySide(['a | b', 'two'], ['only']);
  assert.deepEqual(rows, [['a / b', 'only'], ['two', '']]);
});

test('renderReport is plain text: summary table, a section per case, no HTML', () => {
  const text = renderReport(results, { models: ['m:free'], generatedAt: '2026-12-11' });
  assert.match(text, /^# Script A\/B report/m);
  assert.match(text, /heuristic/i);
  assert.match(text, /\| Measure \| A \| B \|/);
  assert.match(text, /Quality pass rate/);
  assert.match(text, /Relate line/);
  assert.match(text, /Mistake line/);
  assert.match(text, /Loop line/);
  assert.match(text, /Banned/i);
  assert.match(text, /Average words/);
  assert.match(text, /## c1 — Made-up topic one/);
  assert.match(text, /\| Line A1\. \| Line B1\. \|/);
  assert.match(text, /\| Line A2\. \|  \|/);
  assert.match(text, /skipped/i);
  assert.doesNotMatch(text, /<[a-z]+[ >]/i);
  assert.match(text, /50% \(1\/2\)/);
  assert.match(text, /100% \(2\/2\)/);
});

test('renderReport lists why a case was skipped and any early stop', () => {
  const text = renderReport({ ...results, meta: { ...results.meta, stoppedEarly: 'stopped after 4 skipped arms in a row' } }, { models: [] });
  assert.match(text, /busy/);
  assert.match(text, /stopped after 4 skipped/);
});
