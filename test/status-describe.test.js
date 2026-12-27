/**
 * Unit tests for describeStatus() in public/js/status.js.
 * Pure function — no DOM, no HTTP, no DB.
 *
 * Run:
 *   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/status-describe.test.js
 */
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeStatus } from '../public/js/status.js';

const NOW = new Date('2025-10-01T12:00:00Z');

// ── helpers ──────────────────────────────────────────────────────────────────

function job(overrides = {}) {
  return { type: 'content.script', status: 'running', run_after: null, idempotency_key: '', last_error: null, payload_json: null, ...overrides };
}

function item(overrides = {}) {
  return { state: 'scripted', state_reason: null, ...overrides };
}

// ── No item ──────────────────────────────────────────────────────────────────

test('returns placeholder when item is null', () => {
  const r = describeStatus(null, [], NOW);
  assert.equal(r.line1, '—');
  assert.equal(r.line2, '');
  assert.equal(r.tone, '');
});

test('returns placeholder when item is undefined', () => {
  const r = describeStatus(undefined, [], NOW);
  assert.equal(r.line1, '—');
});

// ── Active jobs take priority ─────────────────────────────────────────────────

test('running job: shows job label and "Updates automatically."', () => {
  const r = describeStatus(item(), [job({ type: 'content.script', status: 'running' })], NOW);
  assert.equal(r.line1, 'Writing your script…');
  assert.equal(r.line2, 'Updates automatically.');
  assert.equal(r.tone, 'info');
});

test('queued job: shows job label and "Waiting in line."', () => {
  const r = describeStatus(item(), [job({ type: 'content.render', status: 'queued' })], NOW);
  assert.equal(r.line1, 'Rendering your video…');
  assert.equal(r.line2, 'Waiting in line.');
  assert.equal(r.tone, 'info');
});

test('unknown job type falls back to "Working…"', () => {
  const r = describeStatus(item(), [job({ type: 'custom.future_job', status: 'running' })], NOW);
  assert.equal(r.line1, 'Working…');
});

// ── Kaggle jobs ───────────────────────────────────────────────────────────────

test('kaggle job queued: mentions Kaggle and 25 min', () => {
  const r = describeStatus(item(), [job({ type: 'voice.dispatch', status: 'queued' })], NOW);
  assert.match(r.line2, /Kaggle/);
  assert.match(r.line2, /25 min/);
});

test('kaggle job running: mentions Kaggle and 25 min', () => {
  const r = describeStatus(item(), [job({ type: 'voice.poll', status: 'running' })], NOW);
  assert.match(r.line2, /Kaggle/);
  assert.match(r.line2, /25 min/);
});

// ── Quota-deferred job ────────────────────────────────────────────────────────

test('quota-deferred job (idempotency_key prefix): shows reset message', () => {
  const future = new Date(NOW.getTime() + 10 * 60 * 1000).toISOString(); // +10 min
  const r = describeStatus(
    item(),
    [job({ status: 'queued', idempotency_key: 'quota:abc', run_after: future })],
    NOW,
  );
  assert.equal(r.line1, 'Waiting for the free AI limit to reset.');
  assert.equal(r.tone, 'warn');
  assert.match(r.line2, /Tries again at/);
});

test('quota-deferred via payload_json.quotaWaits: shows reset message', () => {
  const future = new Date(NOW.getTime() + 5 * 60 * 1000).toISOString();
  const r = describeStatus(
    item(),
    [job({ status: 'queued', payload_json: JSON.stringify({ quotaWaits: 2 }), run_after: future })],
    NOW,
  );
  assert.equal(r.line1, 'Waiting for the free AI limit to reset.');
});

test('quota key but run_after in the past: does NOT show quota message', () => {
  const past = new Date(NOW.getTime() - 60 * 1000).toISOString();
  const r = describeStatus(
    item(),
    [job({ status: 'queued', idempotency_key: 'quota:abc', run_after: past })],
    NOW,
  );
  assert.notEqual(r.line1, 'Waiting for the free AI limit to reset.');
});

// ── Failed / paused jobs ─────────────────────────────────────────────────────

test('failed job: shows error tone', () => {
  const r = describeStatus(item(), [job({ status: 'failed', last_error: null })], NOW);
  assert.equal(r.line1, 'Something went wrong.');
  assert.equal(r.tone, 'bad');
  assert.match(r.line2, /try again/i);
});

test('failed job with last_error: includes error text', () => {
  const r = describeStatus(item(), [job({ status: 'failed', last_error: 'render timeout' })], NOW);
  assert.match(r.line2, /render timeout/);
});

test('state_reason overrides last_error for display', () => {
  const r = describeStatus(
    item({ state_reason: 'disk full' }),
    [job({ status: 'failed', last_error: 'ENOSPC' })],
    NOW,
  );
  assert.match(r.line2, /disk full/);
});

test('paused job: same tone as failed', () => {
  const r = describeStatus(item(), [job({ status: 'paused' })], NOW);
  assert.equal(r.line1, 'Something went wrong.');
  assert.equal(r.tone, 'bad');
});

test('active job takes priority over a failed job', () => {
  const r = describeStatus(
    item(),
    [job({ status: 'failed' }), job({ type: 'content.qc', status: 'running' })],
    NOW,
  );
  assert.equal(r.line1, 'Checking the video…');
  assert.equal(r.tone, 'info');
});

// ── State-based descriptions ──────────────────────────────────────────────────

const STATE_CASES = [
  ['idea',            'Idea saved.',        'Open Ideas to plan this video.',  ''],
  ['researched',      'Research done.',     'Write the script next.',         ''],
  ['scripted',        'Script ready.',      'Upload a recording or use AI voice.', ''],
  ['rendered',        'Preview ready.',     'Watch it, then approve or send back.', 'info'],
  ['review_required', 'Review needed.',     null,                             'warn'],
  ['approved',        'Ready to post.',     'Schedule it or publish now.',    'good'],
  ['scheduled',       'Scheduled.',         'Publishing is on the calendar.', 'good'],
  ['uploading',       'Uploading…',         'The video is being uploaded.',   'info'],
  ['published',       'Published.',         'Check your numbers in Stats.',   'good'],
  ['rejected',        'Rejected.',          null,                             'bad'],
  ['failed',          'Failed.',            null,                             'bad'],
  ['cancelled',       'Cancelled.',         '',                               ''],
];

for (const [state, expectedLine1, expectedLine2, expectedTone] of STATE_CASES) {
  test(`state "${state}": line1 correct`, () => {
    const r = describeStatus(item({ state }), [], NOW);
    assert.equal(r.line1, expectedLine1);
  });
  test(`state "${state}": tone correct`, () => {
    const r = describeStatus(item({ state }), [], NOW);
    assert.equal(r.tone, expectedTone);
  });
  if (expectedLine2 !== null) {
    test(`state "${state}": line2 correct`, () => {
      const r = describeStatus(item({ state }), [], NOW);
      assert.equal(r.line2, expectedLine2);
    });
  }
}

test('unknown state: normalised state string as line1', () => {
  const r = describeStatus(item({ state: 'some_new_state' }), [], NOW);
  assert.equal(r.line1, 'some new state');
});

test('state_reason used in review_required line2', () => {
  const r = describeStatus(item({ state: 'review_required', state_reason: 'face visible' }), [], NOW);
  assert.equal(r.line2, 'face visible');
});

test('state_reason used in rejected line2', () => {
  const r = describeStatus(item({ state: 'rejected', state_reason: 'bad audio' }), [], NOW);
  assert.match(r.line2, /bad audio/);
});

// ── Edge cases ────────────────────────────────────────────────────────────────

test('jobs = undefined treated as empty array', () => {
  const r = describeStatus(item({ state: 'scripted' }), undefined, NOW);
  assert.equal(r.line1, 'Script ready.');
});

test('jobs = null treated as empty array', () => {
  const r = describeStatus(item({ state: 'approved' }), null, NOW);
  assert.equal(r.tone, 'good');
});

// ── C1 Part 2: confirm no raw keys leak through ───────────────────────────────

const ALL_ITEM_STATES = ['idea', 'researched', 'scripted', 'rendered', 'review_required',
  'approved', 'scheduled', 'uploading', 'published', 'rejected', 'failed', 'cancelled'];

test('every STATE_LABEL key: line1 is non-empty and has no raw underscores', () => {
  for (const state of ALL_ITEM_STATES) {
    const r = describeStatus(item({ state }), [], NOW);
    assert.ok(r.line1.length > 0, `state "${state}" returned empty line1`);
    assert.doesNotMatch(r.line1, /_/, `state "${state}" line1 has raw underscores: "${r.line1}"`);
  }
});

const ALL_JOB_TYPES = [
  'content.script', 'content.render', 'content.qc', 'content.preview',
  'content.storyboard', 'content.scene', 'content.edit_chat', 'content.fb_version',
  'content.stock_autopick', 'voice.transliterate', 'voice.dispatch', 'voice.poll',
  'voice.candidates.join', 'ideas.refill', 'ai.compare', 'takes.from_recording',
  'takes.transcribe', 'takes.plan', 'takes.join', 'takes.face', 'editor.first-edit',
];

test('every JOB_RUNNING type: line1 is non-empty and has no raw underscores', () => {
  for (const type of ALL_JOB_TYPES) {
    const r = describeStatus(item(), [job({ type, status: 'running' })], NOW);
    assert.ok(r.line1.length > 0, `job type "${type}" returned empty line1`);
    assert.doesNotMatch(r.line1, /_/, `job type "${type}" line1 has raw underscores: "${r.line1}"`);
  }
});
