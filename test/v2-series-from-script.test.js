// The Series page of an episode made from a script: progress, then the stills sheet, "Timing is a guess until the voice is made".
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
const { stepFlowHtml } = await import('../public/v2/features/series/step-flow.view.js');
const { stepState } = await import('../public/v2/features/series/status-badge.js');
const { episodeHtml } = await import('../public/v2/features/series/episode.view.js');
const { openReelEngine } = await import('../public/js/views/studio-reelengine.js');

const step = (status, result = {}, over = {}) => ({ id: 'rs_1', kind: 'stills', status, created_at: 'a', result_json: JSON.stringify({ estimated: true, contentId: 'c 1', versionId: 'v1', ...result }), error: null, ...over });
const page = (stills, over = {}) => stepFlowHtml({ byKind: { stills, ...over }, takes: null, episodeTitle: 't', laptop: true });

test('while it is made: says what it is doing, and nothing can be accepted', () => {
  for (const [s, say] of [[step('queued'), /Waiting to start/], [step('running', { phase: 'script' }), /script/i], [step('running', { phase: 'drawings' }), /drawings/i], [step('running', { phase: 'stills' }), /pictures/i]]) {
    const out = page(s);
    assert.match(out, say);
    assert.doesNotMatch(out, /sheet\.jpg|accept-stills/);
  }
});

test('when it is made: the sheet first on the page, marked as guessed timing, with a way back to the video and no Accept', () => {
  const out = page(step('done', { sheetRel: 'app/stills/rs_1/sheet.jpg', count: 12 }));
  assert.match(out, /Timing is a guess until the voice is made/);
  assert.match(out, /<img [^>]*src="\/api\/riso\/steps\/rs_1\/sheet\.jpg"[^>]*alt="[^"]*12/);
  assert.match(out, /href="#\/videos\/c%201"/);
  assert.doesNotMatch(out, /accept-stills|almost empty/);
  assert.ok(out.indexOf('sheet.jpg') < out.indexOf('data-step="voice"'), 'he sees the pictures before the steps that come later');
});

test('nearly empty lines are said; a count of plain shots (an older step may still hold one) is not', () => {
  const out = page(step('done', { sheetRel: 'x', count: 9, plainShots: 2, someEmpty: true }));
  assert.doesNotMatch(out, /plain/i);
  assert.match(out, /almost empty/);
  assert.match(page(step('accepted', { count: 9 })), /sheet.jpg/);
});

test('while the guessed pictures are not there, the voice and the steps after it wait for them', () => {
  for (const s of [step('queued'), step('running', { phase: 'script' }), step('failed', {}, { error: 'x' })]) {
    const out = page(s);
    assert.doesNotMatch(out, /voice-kaggle|voice-local|data-step="(pick|timing|timeline|stills|render)"/, s.status);
    assert.match(out, /The voice can be made when the pictures are ready/, s.status);
  }
  assert.match(stepFlowHtml({ byKind: {}, takes: null, episodeTitle: 't', laptop: true }), /voice-kaggle/, 'a page with no stills is as before');
});

test('once the guessed pictures are there, the voice and every step after it are offered', () => {
  const out = page(step('done', { count: 9 }));
  assert.match(out, /voice-kaggle/);
  assert.match(out, /voice-local/);
  for (const name of ['pick', 'stills', 'render']) assert.match(out, new RegExp('data-step="' + name + '"'), name);
  assert.doesNotMatch(out, /accept-stills/, 'guessed pictures cannot be accepted');
});

test('a reel with no titles has nothing for the read check, which is not a problem', () => {
  const timeline = (readcheck) => ({ id: 'rs_t', kind: 'timeline', status: 'done', created_at: 'b', result_json: JSON.stringify({ voiceDir: 'vo_v1', readcheck }) });
  const none = page(step('done', { count: 9 }), { timeline: timeline({ ok: false, total: 0, lines: [] }) });
  assert.doesNotMatch(none, /found problems/);
  assert.match(none, /Read check: no titles to check/);
  assert.match(page(step('done', { count: 9 }), { timeline: timeline({ ok: false, total: 2, lines: [] }) }), /found problems/);
});

test('each step says its state in plain words; the one with his main button says it is his turn', () => {
  const badges = [...page(step('done', { count: 9 })).matchAll(/se-step-badge--([a-z]+)">([^<]+)</g)].map(([, state, text]) => [state, text]);
  assert.deepEqual(badges.slice(0, 3), [['done', 'Ready'], ['turn', 'Your turn'], ['waiting', 'Waiting']]);
  assert.equal(stepState('done', '<button class="btn btn-primary">'), 'turn', 'he has to say it is right');
  assert.equal(stepState('accepted', '<button class="btn btn-primary" disabled>'), 'accepted');
  assert.equal(stepState('running', '<button class="btn btn-primary">'), 'running');
});

test('every step has one heading, so its number is right', () => {
  const at = (kind, status, result = {}) => ({ id: 'rs_' + kind, kind, status, created_at: 'b', result_json: JSON.stringify(result) });
  const html = stepFlowHtml({
    byKind: { voice: at('voice', 'done'), pick: at('pick', 'done'), timeline: at('timeline', 'done'), stills: at('stills', 'done', { sheetRel: 'x', count: 2 }) },
    takes: [{ unitId: 'u1', pickedSeed: 7, missing: false, takes: [{ seed: 7, heard: 'x', score: 0.95 }] }], laptop: true, episodeTitle: 't',
  });
  assert.equal(html.split('class="se-step-section"').length, html.split('se-step__heading').length);
});

test('after the voice: the guessed sheet does not stand for the real pictures', () => {
  const timeline = { id: 'rs_t', kind: 'timeline', status: 'done', created_at: 'b', result_json: JSON.stringify({ voiceDir: 'vo_v1', readcheck: { ok: true, total: 1, lines: [] } }) };
  const section = (out) => out.slice(out.indexOf('data-step="stills"'), out.indexOf('data-step="render"'));
  const guessed = section(page(step('done', { count: 9 }), { timeline }));
  assert.equal(guessed, section(stepFlowHtml({ byKind: { timeline }, takes: null, episodeTitle: 't', laptop: true })), 'the pictures step is as if none were made');
});

test('a voice that is there keeps its steps in view, even when the pictures are made again', () => {
  const voice = { id: 'rs_v', kind: 'voice', status: 'done', created_at: 'a', result_json: '{}' };
  assert.match(page(step('running', { phase: 'stills' }), { voice }), /data-step="pick"/);
});

test('when it failed: the reason, escaped, and the video to press Riso reel again', () => {
  const out = page(step('failed', {}, { error: 'It broke <b>badly</b>' }));
  assert.match(out, /It broke &lt;b&gt;badly/);
  assert.match(out, /href="#\/videos\/c%201"/);
  assert.doesNotMatch(out, /sheet\.jpg/);
});

test('real stills (made from a voice) look as they always did', () => {
  const out = page({ id: 'rs_2', kind: 'stills', status: 'done', created_at: 'b', result_json: JSON.stringify({ sheetRel: 'x', count: 3 }) }, { timeline: { status: 'done', result_json: '{}' } });
  assert.doesNotMatch(out, /Timing is a guess/);
  assert.match(out, /accept-stills/);
  assert.doesNotThrow(() => page({ id: 'rs_3', kind: 'stills', status: 'failed', result_json: '{broken' }));
});

test('the page of a reel made from a script: its title and its pictures, no file checklist and no episode number', () => {
  const detail = { id: 'ep_1', reel_rel: 'riso-c1-v1', series: 'From your scripts', number: 2, title: 'My video', stepper: [{ status: 'done', label: 'Stills' }], readiness: null };
  const out = episodeHtml(detail, { fromScript: true });
  assert.match(out, /From your scripts/);
  assert.match(out, />My video</);
  assert.doesNotMatch(out, /se-ready|se-stepper/);
  for (const part of ['Ep.2: My video', 'se-stepper', 'se-ready']) assert.ok(episodeHtml(detail).includes(part), 'an episode keeps them');
});

test('3D reel: the old dialog with the 3D card and what it needs; closing it stops the card', () => {
  const doc = createDocument();
  const root = doc.createElement('div');
  const body = doc.createElement('div');
  const html = { text: '' };
  const closer = { onclick: null };
  Object.assign(root, {
    querySelector: (sel) => (sel === '.modal-body' ? { querySelector: () => ({ isConnected: false, set innerHTML(v) {}, querySelector: () => null }) } : sel === '[data-close]' ? closer : sel === '.modal-backdrop' ? { addEventListener() {} } : null),
    querySelectorAll: () => [],
  });
  Object.defineProperty(root, 'innerHTML', { set(v) { html.text = String(v); }, get() { return html.text; } });
  const old = { document: globalThis.document, fetch: globalThis.fetch, HTMLElement: globalThis.HTMLElement };
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ ok: true, data: { enabled: false, jobs: [] } }) });
  globalThis.HTMLElement = class {};
  globalThis.document = { getElementById: () => root, activeElement: body, addEventListener() {}, removeEventListener() {}, querySelector: () => null, createElement: () => doc.createElement('p') };
  try {
    openReelEngine({ id: 'c1' });
    assert.match(html.text, /Needs a 3D folder made ahead\. It cannot start from a script yet\./);
    closer.onclick();
    assert.equal(html.text, '');
  } finally {
    Object.assign(globalThis, old);
  }
});
