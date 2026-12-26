// UI3 "Before the voice is made", point 4: what AI clips take of the Kaggle week, said before anything starts. The start answer names it for the whole
// script (the most it can be), the picture plan's answer for exactly the clips his yes would ask for. Reads only: nothing is queued, no network.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { minutesLeft, overBudget, recordUsage } from '../src/cloud/accounts.js';
import { clipCosts, clipsMinutes } from '../src/cloud/ai-clips.js';
import { ENGINES, SETUP_MINUTES, engineOf } from '../src/cloud/ai-clips-rules.js';
import { nowIso } from '../src/core/util.js';
import { createRouter } from '../src/web/http.js';
import { registerFullAi } from '../src/web/api-full-ai.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { freshDb, settingsFor } from './helpers.js';
import { callRoute, planVideo } from './plan-hold-helpers.js';

const NOW = new Date('2026-10-20T04:00:00Z'); // a Tuesday; the Kaggle week began on Saturday
const LEDGER = { now: NOW, ledgerFile: null };
const noToken = { has: () => false, get: async () => null };
const token = { has: (name) => name === 'kaggle_api_token', get: async (name) => (name === 'kaggle_api_token' ? 'made-up-token' : null) };
const ownerKnown = (db, owner = 'madeup') => db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)', 'kaggle_account_owners', JSON.stringify({ 1: { owner, checkedAt: nowIso() } }), nowIso());
const routeAnswer = (register, v, secrets, path) => {
  const router = createRouter();
  register(router, { db: v.db, secrets, getSettings: () => v.settings });
  return callRoute(router, 'GET', `/api/content/${v.id}/${path}`);
};

test('what is left of the week is what new work may still use, and it is not known without a sign-in or its account name', () => {
  const db = freshDb('clip-minutes-left');
  try {
    const settings = settingsFor(db, { cloud: { weeklyGpuHours: 2 } });
    assert.equal(minutesLeft({ db, secrets: noToken, settings }, 'clips', LEDGER), null);
    assert.equal(minutesLeft({ db, secrets: token, settings }, 'clips', LEDGER), null, 'a sign-in whose account was never asked: nothing is claimed');
    ownerKnown(db);
    assert.equal(minutesLeft({ db, secrets: token, settings }, 'clips', LEDGER), 90, 'two hours less the half hour that overBudget keeps back');
    recordUsage(db, { owner: 'madeup', kind: 'clips', ref: 'a', startedAt: '2026-10-19T10:00:00Z', finishedAt: '2026-10-19T10:40:00Z' });
    assert.equal(minutesLeft({ db, secrets: token, settings }, 'clips', LEDGER), 50);
    recordUsage(db, { owner: 'madeup', kind: 'clips', ref: 'b', startedAt: '2026-10-19T12:00:00Z', finishedAt: '2026-10-19T12:55:00Z' });
    assert.equal(minutesLeft({ db, secrets: token, settings }, 'clips', LEDGER), 0);
    assert.equal(overBudget(db, settings, 'madeup', LEDGER), true, 'nothing left is exactly where the app starts nothing more');
  } finally { db.close(); }
});

test('the most a script can cost: its explaining lines with no fact to show, whatever picture they have now, and one setup', () => {
  const v = planVideo({ name: 'clip-costs', fullAi: true, noFacts: true });
  const pkg = v.pkg();
  const may = pkg.scenes.filter((s, i) => i > 0 && ['context', 'explanation'].includes(s.role));
  assert.ok(may.length > 0, 'the made-up script has such a line');
  const cost = clipCosts(pkg, v.settings);
  assert.equal(cost.lines, may.length);
  assert.deepEqual(Object.keys(cost.minutes).sort(), Object.keys(ENGINES).sort());
  assert.equal(cost.minutes.ltx, clipsMinutes(ENGINES.ltx, may, pkg, v.settings));
  assert.ok(cost.minutes.h3 > cost.minutes.h3fast && cost.minutes.h3fast > cost.minutes.ltx * 0.5);
  const withCard = { ...pkg, scenes: pkg.scenes.map((s) => (s.id === may[0].id ? { ...s, broll: { kind: 'motion', motion: { type: 'big', value: '4' } } } : s)) };
  assert.equal(clipCosts(withCard, v.settings).lines, may.length, 'a new plan can take that picture away again');
  assert.deepEqual([clipCosts(null, v.settings).lines, clipCosts({ scenes: [] }, v.settings).lines], [0, 0]);
  assert.equal(clipsMinutes(ENGINES.ltx, [], pkg, v.settings), SETUP_MINUTES);
});

test('GET full-ai: whether clips can be made at all, their lines and minutes by model, and what is left', async () => {
  const v = planVideo({ name: 'clip-start-answer', fullAi: true, noFacts: true });
  const off = (await routeAnswer(registerFullAi, v, noToken, 'full-ai')).data.aiClips;
  assert.deepEqual(off, { ready: false, left: null, ...clipCosts(v.pkg(), v.settings) });
  ownerKnown(v.db);
  const on = (await routeAnswer(registerFullAi, v, token, 'full-ai')).data.aiClips;
  assert.equal(on.ready, true);
  assert.ok(Number.isInteger(on.left) && on.left > 0);
});

test('GET storyboard: the minutes of exactly the clips his yes would ask for, and what is left', async () => {
  const v = planVideo({ name: 'clip-plan-answer', fullAi: true, noFacts: true, aiClipsEngine: 'h3fast' });
  ownerKnown(v.db);
  const { aiClips } = (await routeAnswer(registerStoryboard, v, token, 'storyboard')).data.plan.afterApprove;
  const pkg = v.pkg();
  const asked = pkg.scenes.filter((s, i) => i > 0 && !s.broll && ['context', 'explanation'].includes(s.role));
  assert.equal(aiClips.count, asked.length);
  assert.equal(aiClips.minutes, clipsMinutes(engineOf('h3fast'), asked, pkg, v.settings));
  assert.ok(Number.isInteger(aiClips.left) && aiClips.left > 0);
  assert.equal(v.db.get('SELECT COUNT(*) AS n FROM jobs').n, 0, 'a look starts nothing');
});
