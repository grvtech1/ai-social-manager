/**
 * Unit tests for public/js/can-do.js capability guards.
 * Pure functions: no DOM, no HTTP, no DB.
 * Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/can-do.test.js
 */
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEditVideo, canPreviewPart, canAnimatedPresenter,
  canTrialReel, canCoverFromFace, canPublish, canElevenLabs,
} from '../public/js/can-do.js';

// ── canEditVideo ──────────────────────────────────────────────────────────────

test('canEditVideo: ok when urls.video present', () => {
  assert.deepEqual(canEditVideo({ urls: { video: '/v.mp4' } }), { ok: true });
});

test('canEditVideo: not ok when no urls', () => {
  const r = canEditVideo({});
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0, 'reason must be non-empty');
  assert.ok(r.fix.length > 0,    'fix must be non-empty');
});

test('canEditVideo: not ok when item is null', () => {
  assert.equal(canEditVideo(null).ok, false);
});

// ── canPreviewPart ────────────────────────────────────────────────────────────

test('canPreviewPart: ok when urls.video present', () => {
  assert.deepEqual(canPreviewPart({ urls: { video: '/v.mp4' } }), { ok: true });
});

test('canPreviewPart: not ok when urls.video absent', () => {
  const r = canPreviewPart({ urls: {} });
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0, 'reason must be non-empty');
});

test('canPreviewPart: not ok when item has no urls', () => {
  assert.equal(canPreviewPart({}).ok, false);
});

// ── canAnimatedPresenter ──────────────────────────────────────────────────────

test('canAnimatedPresenter: ok when rig configured', () => {
  assert.deepEqual(canAnimatedPresenter({}, { animatedRigConfigured: true }), { ok: true });
});

test('canAnimatedPresenter: not ok when rig not configured', () => {
  const r = canAnimatedPresenter({}, { animatedRigConfigured: false });
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0, 'reason must be non-empty');
  assert.ok(r.fix.length > 0,    'fix must be non-empty');
});

test('canAnimatedPresenter: not ok when settings is null', () => {
  assert.equal(canAnimatedPresenter({}, null).ok, false);
});

test('canAnimatedPresenter: not ok when settings is undefined', () => {
  assert.equal(canAnimatedPresenter({}, undefined).ok, false);
});

test('canAnimatedPresenter: not ok when settings omitted', () => {
  assert.equal(canAnimatedPresenter({}).ok, false);
});

// ── canTrialReel ──────────────────────────────────────────────────────────────

test('canTrialReel: ok by default (no flag)', () => {
  assert.deepEqual(canTrialReel({}), { ok: true });
});

test('canTrialReel: not ok when details.trialReelIneligible is true', () => {
  assert.equal(canTrialReel({ details: { trialReelIneligible: true } }).ok, false);
});

test('canTrialReel: ok when details.trialReelIneligible is false', () => {
  assert.equal(canTrialReel({ details: { trialReelIneligible: false } }).ok, true);
});

test('canTrialReel: ok when trialReelIneligible is at top level (old shape — ignored)', () => {
  assert.equal(canTrialReel({ trialReelIneligible: true }).ok, true);
});

// ── canCoverFromFace ──────────────────────────────────────────────────────────

test('canCoverFromFace: ok for camera presenter mode', () => {
  assert.deepEqual(canCoverFromFace('camera'), { ok: true });
});

test('canCoverFromFace: ok for avatar presenter mode', () => {
  assert.deepEqual(canCoverFromFace('avatar'), { ok: true });
});

test('canCoverFromFace: not ok for animated presenter mode', () => {
  const r = canCoverFromFace('animated');
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0, 'reason must be non-empty');
  assert.ok(r.fix.length > 0,    'fix must be non-empty');
});

test('canCoverFromFace: not ok for none presenter mode', () => {
  const r = canCoverFromFace('none');
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0, 'reason must be non-empty');
  assert.ok(r.fix.length > 0,    'fix must be non-empty');
});

test('canCoverFromFace: not ok when presenterMode is undefined', () => {
  assert.equal(canCoverFromFace(undefined).ok, false);
});

// ── canPublish ────────────────────────────────────────────────────────────────

test('canPublish: ok when duration <= 90', () => {
  assert.deepEqual(canPublish({ render: { duration_s: 60 } }), { ok: true });
});

test('canPublish: ok when duration exactly 90', () => {
  assert.deepEqual(canPublish({ render: { duration_s: 90 } }), { ok: true });
});

test('canPublish: ok when duration > 90 and fb version present', () => {
  assert.deepEqual(canPublish({ render: { duration_s: 120 }, urls: { fb: '/fb.mp4' } }), { ok: true });
});

test('canPublish: not ok when duration > 90 and no fb version', () => {
  const r = canPublish({ render: { duration_s: 91 } });
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0, 'reason must be non-empty');
  assert.ok(r.fix.length > 0,    'fix must be non-empty');
});

test('canPublish: ok when no render data at all', () => {
  assert.deepEqual(canPublish({}), { ok: true });
});

test('canPublish: ok when item is null', () => {
  assert.deepEqual(canPublish(null), { ok: true });
});

// ── canElevenLabs ─────────────────────────────────────────────────────────────

test('canElevenLabs: ok when elevenlabs engine is ready', () => {
  const engines = [{ id: 'indicf5', ready: true }, { id: 'elevenlabs', ready: true }];
  assert.deepEqual(canElevenLabs(engines), { ok: true });
});

test('canElevenLabs: not ok when elevenlabs engine is not ready', () => {
  const engines = [{ id: 'indicf5', ready: true }, { id: 'elevenlabs', ready: false }];
  const r = canElevenLabs(engines);
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0, 'reason must be non-empty');
  assert.ok(r.fix.length > 0,    'fix must be non-empty');
});

test('canElevenLabs: not ok when elevenlabs is absent from engines list', () => {
  assert.equal(canElevenLabs([{ id: 'indicf5', ready: true }]).ok, false);
});

test('canElevenLabs: not ok when engines is null', () => {
  assert.equal(canElevenLabs(null).ok, false);
});

test('canElevenLabs: not ok when engines is undefined', () => {
  assert.equal(canElevenLabs(undefined).ok, false);
});
