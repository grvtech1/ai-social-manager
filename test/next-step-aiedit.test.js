// Tests for the "AI Edit waits for your decision" next step added in Wave E (Build 5).
// RED: these fail until nextStep() accepts aiEditWaitingCount.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStep } from '../src/content/next-step.js';

const item = (state, extra = {}) => ({ id: 'cnt_1', state, state_reason: null, ...extra });

test('aiedit_waiting: when lines are in no take, fires before the render step', () => {
  const s = nextStep({ item: item('scripted'), aiEditWaitingCount: 3 });
  assert.equal(s.who, 'you');
  assert.equal(s.action, 'aiedit_waiting');
  assert.match(s.text, /3 lines/);
});

test('aiedit_waiting: singular line uses singular wording', () => {
  const s = nextStep({ item: item('scripted'), aiEditWaitingCount: 1 });
  assert.equal(s.action, 'aiedit_waiting');
  assert.match(s.text, /1 line\b/);
});

test('aiedit_waiting: a running job still takes priority', () => {
  const s = nextStep({ item: item('scripted'), aiEditWaitingCount: 2, jobs: [{ type: 'takes.plan', status: 'running' }] });
  assert.equal(s.who, 'app');
  assert.notEqual(s.action, 'aiedit_waiting');
});

test('aiedit_waiting: count 0 leaves the existing render step in place', () => {
  const s = nextStep({ item: item('scripted'), aiEditWaitingCount: 0 });
  assert.equal(s.action, 'render');
});

test('aiedit_waiting: only fires for scripted state, not rendered', () => {
  const s = nextStep({ item: item('rendered'), aiEditWaitingCount: 2 });
  assert.notEqual(s.action, 'aiedit_waiting');
  assert.equal(s.action, 'qc');
});

test('aiedit_waiting: omitting the param entirely is the same as 0', () => {
  const s = nextStep({ item: item('scripted') });
  assert.equal(s.action, 'render');
});
