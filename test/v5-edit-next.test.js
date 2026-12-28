// "Next: Check" in Edit makes the finished video, so it asks first when the app could post that video by itself: one question, only when it has something
// to say. The pure model, its markup, and the REAL Edit route on a stand-in page. No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextAsk } from '../public/v5/features/edit/next.model.js';
import { editHeadView } from '../public/v5/features/edit/edit.view.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { open } from './v5-edit-route-kit.js';

const E = STRINGS.edit;
const OFF = { publishing: { mode: 'publish_approved', auto: { enabled: true } } };
const ON = { publishing: { mode: 'auto', auto: { enabled: true } } };
const detail = (state) => ({ item: { id: 'cnt_1' }, version: { id: 'ver_2', package: { generation: { method: 'manual', provider: 'recording' } } }, making: state ? { state } : null });
const ask = (over = {}) => nextAsk({ dirty: true, approved: false, scheduled: false, detail: detail('made'), settings: OFF, ...over });

test('a changed edit asks nothing while auto publishing is off', () => {
  assert.deepEqual(ask().asks, []);
  assert.deepEqual(ask({ detail: detail('notMade') }).asks, []);
});

test('auto publishing is on: a changed edit makes a new video, so that is said first, in the words of "Make the video again"', () => {
  assert.deepEqual(ask({ settings: ON }), { asks: [REMAKE.autoOn], yes: E.confirm });
  assert.deepEqual(ask({ settings: null }).asks, [REMAKE.autoMaybe], 'settings that could not be read');
});

test('a changed edit of an approved or planned video: one question that says both', () => {
  assert.deepEqual(ask({ approved: true, detail: detail(null) }).asks, [E.warn]);
  assert.deepEqual(ask({ approved: true, scheduled: true, settings: ON, detail: detail(null) }).asks, [E.warnScheduled, REMAKE.autoOn]);
});

test('an edit with no change asks only when this press makes a video: there is none yet, the last try failed, or only a quick copy is on the way', () => {
  for (const state of ['notMade', 'failed', 'busy']) assert.deepEqual(ask({ dirty: false, settings: ON, detail: detail(state) }), { asks: [REMAKE.autoOn], yes: E.confirmMake }, state);
  for (const state of ['made', 'making', 'needs']) assert.deepEqual(ask({ dirty: false, settings: ON, detail: detail(state) }).asks, [], state);
});

test('his own voice is in the video: a paid voice service is never named here', () => {
  const paid = { ...ON, production: { voice: { provider: 'elevenlabs' } } };
  assert.deepEqual(ask({ settings: paid, detail: detail('notMade') }).asks, [REMAKE.autoOn]);
});

test('the question on the page: every sentence, one yes that says what it does, and Keep editing', () => {
  const out = String(editHeadView({ summary: '', next: { step: 'warn', asks: [E.warnScheduled, REMAKE.autoOn], yes: E.confirm } }));
  assert.equal(out.match(/class="confirm"/g).length, 1, 'one question, not two');
  assert.ok(out.includes('Saving this edit needs a new OK. Your scheduled post will stop.'));
  assert.ok(out.includes('Auto publishing is on. If the new checks pass your rules, the app can approve this video and schedule it without asking you.'));
  assert.match(out, /data-next="confirm">Save and make the video</);
  assert.match(out, /data-next="cancel">Keep editing</);
  assert.match(out, /class="btn" id="e-next"/, 'the yes is the one black button');
  const calm = String(editHeadView({ summary: '', next: { step: 'edit', asks: [REMAKE.autoOn] } }));
  assert.doesNotMatch(calm, /class="confirm"/);
  assert.match(calm, /class="btn k" id="e-next"/);
});

const kinds = (p) => p.writes.map((w) => w.path.split('/').pop());
const autoIsOn = { '/api/settings': () => ({ settings: { publishing: { mode: 'auto', auto: { enabled: true }, platforms: ['instagram'] } } }) };

test('auto publishing is on: Next asks before anything is sent; Keep editing sends nothing; the yes saves and asks for the finished video', async (t) => {
  const p = await open(t, { reads: autoIsOn });
  await p.click({ w: '3' });
  await p.click({}, { id: 'e-next' });
  assert.deepEqual(kinds(p), ['command'], 'only his cut was sent');
  assert.match(p.shown('#e-head'), /class="confirm"[\s\S]*Auto publishing is on\./);
  await p.click({ next: 'cancel' });
  assert.doesNotMatch(p.shown('#e-head'), /class="confirm"/);
  assert.deepEqual(kinds(p), ['command']);
  await p.click({}, { id: 'e-next' });
  await p.click({ next: 'confirm' });
  assert.deepEqual(kinds(p), ['command', 'apply']);
  assert.deepEqual(p.writes.at(-1).body, { rev: 3, make: 'full' });
  assert.equal(globalThis.window.location.hash, '#/review/cnt_1');
});

test('auto publishing is off: Next saves, asks for the finished video and opens Check, with no question', async (t) => {
  const p = await open(t);
  await p.click({ w: '3' });
  await p.click({}, { id: 'e-next' });
  assert.deepEqual(p.writes.at(-1).body, { rev: 3, make: 'full' });
  assert.equal(globalThis.window.location.hash, '#/review/cnt_1');
});
