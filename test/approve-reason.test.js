// R4-W1 Q4: one primary per screen, and a grey Approve says why. No server, no DB, no browser.
// The card in the Checks tab said "Approve and schedule" even though approving schedules nothing, stayed on screen after the
// video was approved, and was grey with no reason. The modal's Approve was disabled silently until every check was ticked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approveReason, approveCardState } from '../public/js/publish-spacing.js';

const studio = readFileSync(new URL('../public/js/views/studio.js', import.meta.url), 'utf8');

test('approveReason: says what to tick, fix or write, and is empty when Approve may be pressed', () => {
  assert.equal(approveReason({ unticked: 3 }), 'Tick 3 checks to approve');
  assert.equal(approveReason({ unticked: 1 }), 'Tick 1 check to approve');
  assert.equal(approveReason({ needReason: 2 }), 'Write a reason for 2 checks to approve');
  assert.equal(approveReason({ needReason: 1 }), 'Write a reason for 1 check to approve');
  assert.equal(approveReason({ mustFix: 2 }), 'Fix 2 checks to approve');
  assert.equal(approveReason({}), '');
  assert.equal(approveReason({ unticked: 0, needReason: 0, mustFix: 0 }), '');
});

test('approveReason: a check that must be fixed comes first, then reasons, then ticks', () => {
  assert.equal(approveReason({ mustFix: 1, needReason: 2, unticked: 3 }), 'Fix 1 check to approve');
  assert.equal(approveReason({ needReason: 2, unticked: 3 }), 'Write a reason for 2 checks to approve');
});

test('approveReason: the one "I watched this version" tick comes after a fix and before the manual ticks (QC single tick)', () => {
  assert.equal(approveReason({ needTick: 1 }), "Tick 'I watched this version' to approve");
  assert.equal(approveReason({ mustFix: 1, needTick: 1, unticked: 2 }), 'Fix 1 check to approve');
  assert.equal(approveReason({ needTick: 1, unticked: 2 }), "Tick 'I watched this version' to approve");
  assert.match(approveReason({ needTick: 1 }), /^[A-Za-z0-9 ,.']+$/, 'plain English');
});

test('studio.js: the approve window has ONE tick for the failing checks he may accept, no reason boxes, and sends accept', () => {
  const start = studio.indexOf('function openApprove');
  const modal = studio.slice(start, studio.indexOf('async function refresh', start));
  assert.match(modal, /data-accept/, 'one box');
  assert.match(modal, /I watched this version and it is fine as it is/);
  assert.match(modal, /accept: /, 'the body carries the tick');
  assert.ok(!/data-override-id|overrides:/.test(modal), 'no typed reasons from this window any more');
  assert.ok(!studio.includes('I like it — publish anyway'), 'the old per-check button is gone');
});

test('approveCardState: hidden once approved, with a reason when grey, plain when allowed', () => {
  for (const state of ['approved', 'scheduled', 'uploading', 'published', 'failed']) {
    assert.deepEqual(approveCardState({ state, allowed: false, mustFix: 0, qcFresh: true }), { hidden: true, reason: '' }, state);
  }
  assert.deepEqual(approveCardState({ state: 'review_required', allowed: true, mustFix: 0, qcFresh: true }), { hidden: false, reason: '' });
  assert.deepEqual(approveCardState({ state: 'review_required', allowed: false, mustFix: 2, qcFresh: true }), { hidden: false, reason: 'Fix 2 checks to approve' });
  assert.deepEqual(approveCardState({ state: 'review_required', allowed: false, mustFix: 0, qcFresh: false }), { hidden: false, reason: 'Run the latest quality checks first' });
  const early = approveCardState({ state: 'scripted', allowed: false, mustFix: 0, qcFresh: false });
  assert.equal(early.hidden, false);
  assert.match(early.reason, /rendered and checked/i, 'a video that is not rendered yet says what comes first');
});

test('every grey card reason is a sentence of plain English with no Hinglish and no jargon', () => {
  const reasons = [approveReason({ unticked: 2 }), approveReason({ needReason: 2 }), approveReason({ mustFix: 2 }),
    approveCardState({ state: 'review_required', allowed: false, mustFix: 0, qcFresh: false }).reason,
    approveCardState({ state: 'scripted', allowed: false, mustFix: 0, qcFresh: false }).reason];
  for (const r of reasons) assert.match(r, /^[A-Za-z0-9 ,.']+$/, r);
});

test('studio.js: the card says "Approve" (not "Approve and schedule"), hides when approved and shows the reason', () => {
  assert.ok(!studio.includes('Approve and schedule'), 'the old label is gone');
  assert.match(studio, /approveCardState\(/, 'the card state comes from the helper');
  assert.match(studio, /R4-W1/, 'the edit is tagged for Codex');
  const card = studio.slice(studio.indexOf('qc-action-row'), studio.indexOf('qc-action-row') + 1400);
  assert.match(card, />Approve</, 'the card button reads Approve');
  assert.match(card, /can-do-reason/, 'the grey button has a reason beside it');
  assert.match(card, /aria-describedby/, 'the reason is tied to the button');
});

test('studio.js: the modal Approve names what is missing instead of going grey silently', () => {
  const start = studio.indexOf('function openApprove');
  const modal = studio.slice(start, studio.indexOf('async function refresh', start));
  assert.match(modal, /approveReason\(/, 'the modal asks the helper why');
  assert.match(modal, /data-why/, 'the reason has its own element in the dialog');
  assert.ok(!/go\.disabled = !allAcked/.test(modal), 'the silent disable is gone');
});
