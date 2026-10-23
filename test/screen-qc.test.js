// Tests for src/qc/screen.js — screenScanCheck
// Rules:
//   - never returns 'fail'
//   - never touches privacy.media
//   - warns on not_scanned / failed / no_ocr / partial
//   - warns when blur off with items
//   - warns when cleanSha mismatch
//   - passes with summary when all good
import test from 'node:test';
import assert from 'node:assert/strict';

let _m;
async function mod() {
  if (!_m) _m = await import('../src/qc/screen.js');
  return _m;
}

// Basic asset fixture
function asset(id, kind = 'screen_recording', screen = null) {
  // As QC sees it: the render's file entry (assetId) with today's clean-copy sha added by withCurrentPrivacy.
  return { assetId: id, kind, ...(kind === 'screen_recording' ? { screenCleanSha: screen?.clean?.sha ?? null } : {}) };
}

// Screen timing entry (what render.js writes to timings_json.screen)
function entry(overrides = {}) {
  return {
    assetId: 'ast_1',
    name: 'screen.mp4',
    status: 'ok',
    items: 2,
    blurred: 2,
    kept: 0,
    kinds: { email: 1, phone: 1 },
    cleanSha: 'aabb',
    stabilized: false,
    idleSaved: 0,
    cursor: null,
    ...overrides,
  };
}

// ---- no screen recordings → pass ------------------------------------------

test('screenScanCheck: no screen recordings → pass "No screen recordings."', async () => {
  const m = await mod();
  const result = m.screenScanCheck({ timings: {}, assets: [asset('ast_1', 'presenter_video')] });
  assert.equal(result.status, 'pass');
  assert.match(result.detail, /No screen recordings/);
  assert.equal(result.id, 'privacy.screen_scan');
});

// ---- not_scanned / failed / partial / no_ocr → warn -----------------------

for (const status of ['not_scanned', 'failed', 'no_ocr', 'partial']) {
  test(`screenScanCheck: timing status ${status} → warn`, async () => {
    const m = await mod();
    const result = m.screenScanCheck({
      timings: { screen: [entry({ status })] },
      assets: [asset('ast_1')],
    });
    assert.equal(result.status, 'warn');
    assert.notEqual(result.status, 'fail', 'must never be fail');
    assert.ok(result.detail, 'must have detail text');
  });
}

// ---- blur off with items → warn -------------------------------------------

test('screenScanCheck: blur off with items → warn, labels in detail', async () => {
  const m = await mod();
  const screenMeta = {
    privacy: { status: 'off', items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', keep: false }] },
  };
  const result = m.screenScanCheck({
    timings: { screen: [entry({ status: 'off', blurred: 0, items: 1 })] },
    assets: [asset('ast_1', 'screen_recording', screenMeta)],
  });
  assert.equal(result.status, 'warn');
  assert.notEqual(result.status, 'fail');
});

// ---- cleanSha mismatch → warn "render again" -------------------------------

test('screenScanCheck: cleanSha in timings differs from asset current clean sha → warn render again', async () => {
  const m = await mod();
  const screenMeta = { clean: { sha: 'currentSha' } };
  const result = m.screenScanCheck({
    timings: { screen: [entry({ status: 'ok', cleanSha: 'oldSha' })] },
    assets: [asset('ast_1', 'screen_recording', screenMeta)],
  });
  assert.equal(result.status, 'warn');
  assert.match(result.detail, /render again/i);
});

// ---- all ok → pass with summary -------------------------------------------

test('screenScanCheck: all ok → pass with count summary', async () => {
  const m = await mod();
  const result = m.screenScanCheck({
    timings: { screen: [entry({ status: 'ok', blurred: 2, kept: 1, kinds: { email: 1, phone: 1 } })] },
    assets: [asset('ast_1')],
  });
  assert.equal(result.status, 'pass');
  assert.match(result.detail, /private detail/i);
  assert.notEqual(result.status, 'fail');
});

// ---- never changes privacy.media ------------------------------------------

test('screenScanCheck never returns an id of privacy.media or alters it', async () => {
  const m = await mod();
  const result = m.screenScanCheck({ timings: {}, assets: [] });
  assert.notEqual(result.id, 'privacy.media');
  assert.equal(result.id, 'privacy.screen_scan');
});

// ---- no screen timing entries but assets exist → warn (not scanned) -------

test('screenScanCheck: screen recording asset exists but no timing entries → warn not scanned', async () => {
  const m = await mod();
  const result = m.screenScanCheck({
    timings: { screen: [] },
    assets: [asset('ast_1', 'screen_recording')],
  });
  assert.equal(result.status, 'warn');
  assert.notEqual(result.status, 'fail');
});

// ---- cleanSha null means no clean file needed → not a mismatch -----------

test('screenScanCheck: cleanSha null in timings and no clean in asset → pass', async () => {
  const m = await mod();
  const screenMeta = { clean: null };
  const result = m.screenScanCheck({
    timings: { screen: [entry({ status: 'ok', cleanSha: null, blurred: 0 })] },
    assets: [asset('ast_1', 'screen_recording', screenMeta)],
  });
  assert.equal(result.status, 'pass');
});

// ---- security review (24 Oct): never a pass on a scan that read nothing or is out of date ----------------

test('screenScanCheck: a scan that read no frame warns, never passes', async () => {
  const m = await mod();
  const result = m.screenScanCheck({ timings: { screen: [entry({ status: 'ok', frames: 0, items: 0, blurred: 0, kinds: {} })] }, assets: [asset('ast_1')] });
  assert.equal(result.status, 'warn');
  assert.match(result.detail, /could not read any frame/);
});

test('screenScanCheck: a scan made with other settings warns: scan again', async () => {
  const m = await mod();
  const result = m.screenScanCheck({ timings: { screen: [entry({ status: 'ok', frames: 40, stale: true })] }, assets: [asset('ast_1')] });
  assert.equal(result.status, 'warn');
  assert.match(result.detail, /out of date/);
});

test('screenScanCheck: blur off names kinds and counts, never the labels (warnings reach Telegram)', async () => {
  const m = await mod();
  const result = m.screenScanCheck({ timings: { screen: [entry({ status: 'off', frames: 40, items: 2, kinds: { email: 1, phone: 1 } })] }, assets: [asset('ast_1')] });
  assert.equal(result.status, 'warn');
  assert.match(result.detail, /1 email, 1 phone/);
  assert.ok(!result.detail.includes('•'), 'no masked labels');
});
