// A demo point shows the real screen (a recording or a real screenshot), not a drawn card.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { demoCheck, showsRealScreen } from '../src/qc/demo.js';

const scene = (role, visual = { type: 'flow', steps: ['a', 'b'] }, broll = undefined) => ({ role, visual, ...(broll ? { broll } : {}) });

test('a demo with a screen recording or a real screenshot passes', () => {
  assert.equal(showsRealScreen(scene('demo', undefined, { kind: 'recording', assetId: 'ast_1' })), true);
  assert.equal(showsRealScreen(scene('demo', { type: 'media', assetId: 'ast_2', label: 'Real screenshot' })), true);
  assert.equal(demoCheck({ scenes: [scene('hook'), scene('demo', undefined, { kind: 'recording', assetId: 'x' })] }).status, 'pass');
});

test('a demo shown as a drawn card is flagged with what to record', () => {
  const r = demoCheck({ scenes: [scene('hook'), scene('demo'), scene('explanation'), scene('demo')] });
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /Points 2, 4 are demos but show a drawn card/);
  assert.match(r.fix, /Win\+Shift\+R/);
});

test('a video without demo points gets no check', () => {
  assert.equal(demoCheck({ scenes: [scene('hook'), scene('explanation')] }), null);
});
