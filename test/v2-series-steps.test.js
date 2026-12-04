// Phase 2: Step-flow view unit tests.
// Tests the HTML generators for voice / pick / stills / render step sections.
// No browser needed; all functions are pure HTML string generators.
//
// RED: initially fails because takes.view.js / stills.view.js use window.__v2.
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-series-steps.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal globals so string-only modules (en.js) load in Node.
// core/dom.js needs document.querySelector; we stub it here before any import.
globalThis.document = { querySelector: () => null, createElement: () => ({ style: {} }) };
globalThis.window = globalThis;
globalThis.location = { hostname: 'localhost' };

// ---- takes.view.js -------------------------------------------------------

// Import lazily so an import error surfaces as a test failure, not a process crash.
let takesHtml;
try {
  ({ takesHtml } = await import('../public/v2/features/series/takes.view.js'));
} catch (e) {
  // will be reported as the function being undefined
}

test('takes view: exports takesHtml function', () => {
  assert.equal(typeof takesHtml, 'function', `takes.view.js must export takesHtml; import failed or used window.__v2`);
});

test('takes view: audio element points at the correct audio route', () => {
  assert.equal(typeof takesHtml, 'function', 'takes.view.js not loaded');
  const html = String(takesHtml({
    takes: [{ unitId: 'u1', pickedSeed: 7, missing: false, takes: [{ seed: 7, heard: 'hello world', score: 0.95 }] }],
    pickStepId: 'rs_pick_01',
    overrides: {},
    laptop: true,
  }));
  assert.ok(
    html.includes('/api/riso/steps/rs_pick_01/audio/v_u1_s7.wav'),
    `audio src must be /api/riso/steps/rs_pick_01/audio/v_u1_s7.wav; got: ${html.slice(0, 300)}`,
  );
});

test('takes view: missing line uses override audio route', () => {
  assert.equal(typeof takesHtml, 'function', 'takes.view.js not loaded');
  const html = String(takesHtml({
    takes: [{
      unitId: 'u2',
      pickedSeed: 3,
      missing: true,
      takes: [
        { seed: 3, heard: 'wrong', score: 0.4 },
        { seed: 5, heard: 'right', score: 0.9 },
      ],
    }],
    pickStepId: 'rs_pick_02',
    overrides: {},
    laptop: true,
  }));
  // Both seeds' audio files must appear
  assert.ok(html.includes('/api/riso/steps/rs_pick_02/audio/v_u2_s3.wav'), 'seed 3 audio missing');
  assert.ok(html.includes('/api/riso/steps/rs_pick_02/audio/v_u2_s5.wav'), 'seed 5 audio missing');
});

test('takes view: phone hides write buttons', () => {
  assert.equal(typeof takesHtml, 'function', 'takes.view.js not loaded');
  const html = String(takesHtml({
    takes: [{ unitId: 'u1', pickedSeed: 1, missing: false, takes: [{ seed: 1, heard: 'ok', score: 0.9 }] }],
    pickStepId: 'rs_pick_03',
    overrides: {},
    laptop: false,
  }));
  assert.ok(!html.includes('data-action="accept-pick"'), 'phone must not show accept-pick button');
  assert.ok(!html.includes('data-action="pick-again"'), 'phone must not show pick-again button');
});

test('takes view: no inline style attribute', () => {
  assert.equal(typeof takesHtml, 'function', 'takes.view.js not loaded');
  const html = String(takesHtml({
    takes: [{ unitId: 'u1', pickedSeed: 1, missing: false, takes: [{ seed: 1, heard: 'ok', score: 0.9 }] }],
    pickStepId: 'rs_pick_04',
    overrides: {},
    laptop: true,
  }));
  assert.ok(!/\bstyle\s*=\s*["'`$]/.test(html), 'takes HTML must not contain inline style attributes');
});

// ---- stills.view.js ------------------------------------------------------

let stillsHtml;
try {
  ({ stillsHtml } = await import('../public/v2/features/series/stills.view.js'));
} catch (e) {
  // will be reported as the function being undefined
}

test('stills view: exports stillsHtml function', () => {
  assert.equal(typeof stillsHtml, 'function', `stills.view.js must export stillsHtml; import failed or used window.__v2`);
});

test('stills view: done state shows note textarea and send-note button', () => {
  assert.equal(typeof stillsHtml, 'function', 'stills.view.js not loaded');
  const html = String(stillsHtml({
    stillsStep: { id: 'rs_st_01', status: 'done', stale: false, result_json: JSON.stringify({ sheetRel: 'stills/sheet.jpg', count: 42 }) },
    timelineStep: { id: 'rs_tl_01', status: 'done', result_json: JSON.stringify({ readcheck: { ok: true, total: 10, lines: [] } }) },
    laptop: true,
  }));
  assert.ok(html.includes('textarea') || html.includes('se-stills-note'), 'done stills must have a note textarea');
  assert.ok(html.includes('data-action="send-note"'), 'done stills must have send-note button');
  assert.ok(html.includes('data-action="accept-stills"'), 'done stills must have accept-stills button');
});

test('stills view: phone hides write buttons', () => {
  assert.equal(typeof stillsHtml, 'function', 'stills.view.js not loaded');
  const html = String(stillsHtml({
    stillsStep: { id: 'rs_st_02', status: 'done', stale: false, result_json: JSON.stringify({ sheetRel: 'stills/sheet.jpg', count: 10 }) },
    timelineStep: { id: 'rs_tl_02', status: 'done', result_json: JSON.stringify({ readcheck: { ok: true, total: 5, lines: [] } }) },
    laptop: false,
  }));
  assert.ok(!html.includes('data-action="accept-stills"'), 'phone must not show accept-stills');
  assert.ok(!html.includes('data-action="send-note"'), 'phone must not show send-note');
});

test('stills view: no inline style attribute', () => {
  assert.equal(typeof stillsHtml, 'function', 'stills.view.js not loaded');
  const html = String(stillsHtml({
    stillsStep: { id: 'rs_st_03', status: 'done', stale: false, result_json: JSON.stringify({ sheetRel: 'x.jpg', count: 1 }) },
    timelineStep: { id: 'rs_tl_03', status: 'done', result_json: JSON.stringify({ readcheck: { ok: true, total: 1, lines: [] } }) },
    laptop: true,
  }));
  assert.ok(!/\bstyle\s*=\s*["'`$]/.test(html), 'stills HTML must not contain inline style attributes');
});

// ---- video.view.js -------------------------------------------------------

let videoPlayerHtml, renderProgressHtml;
try {
  ({ videoPlayerHtml, renderProgressHtml } = await import('../public/v2/features/series/video.view.js'));
} catch (e) {
  // will be reported as undefined
}

test('video view: done render player has no inline style attribute', () => {
  assert.equal(typeof videoPlayerHtml, 'function', 'videoPlayerHtml not exported');
  const html = String(videoPlayerHtml({ stepId: 'rs_v_01', episodeTitle: 'Ep.12' }));
  assert.ok(!/\bstyle\s*=\s*["'`$]/.test(html), 'done render HTML must not contain inline style attributes');
});

test('video view: done render player shows NO cancel button', () => {
  assert.equal(typeof videoPlayerHtml, 'function', 'videoPlayerHtml not exported');
  const html = String(videoPlayerHtml({ stepId: 'rs_v_02' }));
  assert.ok(
    !html.includes('data-action="cancel-render"'),
    'done render must NOT show cancel-render button',
  );
});

test('video view: in-progress render shows cancel button', () => {
  assert.equal(typeof renderProgressHtml, 'function', 'renderProgressHtml not exported');
  const html = String(renderProgressHtml({ stepId: 'rs_v_03' }));
  assert.ok(html.includes('data-action="cancel-render"'), 'in-progress render must show cancel button');
});

test('video view: in-progress render has no inline style', () => {
  assert.equal(typeof renderProgressHtml, 'function', 'renderProgressHtml not exported');
  const html = String(renderProgressHtml({ stepId: 'rs_v_04', progress: { done: 5, total: 10 } }));
  assert.ok(!/\bstyle\s*=\s*["'`$]/.test(html), 'render progress HTML must not contain inline style attributes');
});

// ---- step-flow.view.js: re-runs and the matching quality check (4 Dec review) ----
const { timingSectionHtml, renderSectionHtml } = await import('../public/v2/features/series/step-flow.view.js');
const R = { id: 'rs_r2', kind: 'render', status: 'done' };
const acceptedStills = { id: 'rs_s1', kind: 'stills', status: 'accepted' };

test('step flow: a done timing can be built again (it goes out of date after a new pick)', () => {
  const html = timingSectionHtml({ timelineStep: { id: 'rs_t1', status: 'done', result_json: '{}' }, pickStep: { status: 'accepted' }, laptop: true });
  assert.ok(html.includes('data-action="build-timeline"'));
});

test('step flow: a done render can be rendered again (a failed quality check must not leave him stuck)', () => {
  const gate = { id: 'rs_g2', kind: 'gate', status: 'failed', parent_id: 'rs_r2', result_json: JSON.stringify({ allOk: false, gates: { loudness: { ok: false, message: 'too quiet' } }, failed: ['loudness: too quiet'] }) };
  const html = renderSectionHtml({ renderStep: R, gateStep: gate, stillsStep: acceptedStills, episodeTitle: 'Ep', laptop: true });
  assert.ok(html.includes('data-action="render-video"'));
  assert.ok(html.includes('Quality check failed'));
});

test('step flow: a quality check from an older render is not shown for the new one', () => {
  const oldGate = { id: 'rs_g1', kind: 'gate', status: 'done', parent_id: 'rs_r1', result_json: JSON.stringify({ allOk: true, gates: {}, failed: [] }) };
  const html = renderSectionHtml({ renderStep: R, gateStep: oldGate, stillsStep: acceptedStills, episodeTitle: 'Ep', laptop: true });
  assert.ok(!html.includes('All quality checks passed'));
  assert.ok(html.includes('Quality check running'), 'the new render waits for its own check');
});

test('step flow: a passed render says it is ready for filing', () => {
  const gate = { id: 'rs_g2', kind: 'gate', status: 'done', parent_id: 'rs_r2', result_json: JSON.stringify({ allOk: true, gates: {}, failed: [], placedRel: 'app/final.mp4' }) };
  const html = renderSectionHtml({ renderStep: R, gateStep: gate, stillsStep: acceptedStills, episodeTitle: 'Ep', laptop: true });
  assert.ok(html.includes('All quality checks passed'));
  assert.ok(html.includes('ready to file'));
});

test('step flow: a quality check that crashed says so (never "running" forever) and escapes its error', () => {
  const gate = { id: 'rs_g3', kind: 'gate', status: 'failed', parent_id: 'rs_r2', result_json: null, error: 'ffprobe <missing>' };
  const html = renderSectionHtml({ renderStep: R, gateStep: gate, stillsStep: acceptedStills, episodeTitle: 'Ep', laptop: true });
  assert.ok(html.includes('could not run: ffprobe &lt;missing&gt;'));
  assert.ok(!html.includes('Quality check running'));
});

test('step flow: checks passed but saving failed says so, escaped, and where the older video went', () => {
  const gate = { id: 'rs_g4', kind: 'gate', status: 'failed', parent_id: 'rs_r2', error: 'x', result_json: JSON.stringify({ allOk: true, gates: {}, failed: [], placeError: 'EBUSY <file>' }) };
  const html = renderSectionHtml({ renderStep: R, gateStep: gate, stillsStep: acceptedStills, episodeTitle: 'Ep', laptop: true });
  assert.ok(html.includes('could not be saved to the reel folder: EBUSY &lt;file&gt;'));
  const gate2 = { ...gate, status: 'done', result_json: JSON.stringify({ allOk: true, gates: {}, failed: [], placedRel: 'app/final.mp4', supersededRel: 'app/_superseded/final-1.mp4' }) };
  assert.ok(renderSectionHtml({ renderStep: R, gateStep: gate2, stillsStep: acceptedStills, episodeTitle: 'Ep', laptop: true }).includes('kept as app/_superseded/final-1.mp4'));
});
