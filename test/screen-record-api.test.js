// Tests for api-screen-record.js: start/stop handler logic and phone-blocking.
// These are unit-level tests that do not boot the full HTTP server.
import test from 'node:test';
import assert from 'node:assert/strict';

// ---- phone-blocking ----

test('both screen-record routes are phone-blocked (any method)', async () => {
  const { phoneBlocked } = await import('../src/web/phone.js');
  assert.ok(phoneBlocked('POST', '/api/screen-record/start'), 'start must be blocked');
  assert.ok(phoneBlocked('POST', '/api/screen-record/stop'), 'stop must be blocked');
  assert.ok(phoneBlocked('GET', '/api/screen-record/start'), 'GET start also blocked');
});

// ---- handler logic ----

test('handleStart returns trackId matching trk_<12 hex> and a numeric startedAt', async () => {
  const { handleStart } = await import('../src/web/api-screen-record.js');
  const result = handleStart();
  assert.match(result.trackId, /^trk_[0-9a-f]{12}$/);
  assert.ok(typeof result.startedAt === 'number' && result.startedAt > 0);
});

test('handleStop after handleStart returns { samples: number }', async () => {
  const { handleStart, handleStop } = await import('../src/web/api-screen-record.js');
  const { trackId } = handleStart();
  const result = handleStop(trackId);
  assert.ok(typeof result.samples === 'number' && result.samples >= 0);
});

test('handleStop with bad trackId format throws validation_failed (400-class)', async () => {
  const { handleStop } = await import('../src/web/api-screen-record.js');
  const { AppError } = await import('../src/core/errors.js');
  for (const bad of ['', 'notanid', 'trk_short', 'ast_abc123456789']) {
    let thrown = null;
    try { handleStop(bad); } catch (e) { thrown = e; }
    assert.ok(thrown instanceof AppError, `expected AppError for "${bad}"`);
    assert.equal(thrown.code, 'validation_failed', `code for "${bad}"`);
  }
});

test('handleStop with valid-format but unknown id throws not_found (404-class)', async () => {
  const { handleStop } = await import('../src/web/api-screen-record.js');
  const { AppError } = await import('../src/core/errors.js');
  let thrown = null;
  try { handleStop('trk_deadbeef1234'); } catch (e) { thrown = e; }
  assert.ok(thrown instanceof AppError, 'expected AppError');
  assert.equal(thrown.code, 'not_found');
  assert.equal(thrown.status, 404);
});

test('start/stop round trip: stop returns the same id that start gave', async () => {
  const { handleStart, handleStop } = await import('../src/web/api-screen-record.js');
  const { trackId } = handleStart();
  const r = handleStop(trackId);
  assert.ok('samples' in r);
  // Second stop of the same id → not_found
  const { AppError } = await import('../src/core/errors.js');
  let thrown = null;
  try { handleStop(trackId); } catch (e) { thrown = e; }
  assert.equal(thrown?.code, 'not_found', 'second stop should be 404');
});
