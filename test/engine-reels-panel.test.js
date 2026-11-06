// R3-PORT-4: the 3D reel engine card in Studio -> Poori AI video (public/js/views/studio-reelengine.js) and the Reel engine switch
// in Settings (public/js/views/setup.js). Only the HTML the card draws and its small pure helpers are checked here: no browser runs.
// The wiring (clicks, polling) is thin and calls the routes tested in api-engine-reels*.test.js.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/engine-reels-panel.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// UI helpers only read the CSRF meta tag at import.
const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const panel = await import('../public/js/views/studio-reelengine.js');
const { REEL_ENGINE } = await import('../public/js/strings.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;

const { reelEngineView, estimateText, pollDelay, jobHeadline } = panel;
const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const ENABLED = { enabled: true, rootReady: true, settings: {}, jobs: [] };
const PROJECTS = [
  { name: 'bijli', projectDir: 'C:\\r\\bijli', specs: [{ name: 'reel.spec.json', specFile: 'C:\\r\\bijli\\reel.spec.json' }], importFile: 'C:\\r\\bijli\\app-import.json' },
  { name: 'draft', projectDir: 'C:\\r\\draft', specs: [{ name: 'a.spec.json', specFile: 'C:\\r\\draft\\a.spec.json' }, { name: 'b.spec.json', specFile: 'C:\\r\\draft\\b.spec.json' }], importFile: null },
];
const PICK = { project: 0, spec: 0, onItem: false };
const view = (extra = {}) => String(reelEngineView({ status: ENABLED, projects: PROJECTS, picked: PICK, job: null, estimate: null, itemId: 'cnt_1', ...extra }));
const job = (extra = {}) => ({ id: 'job_abc123456', mode: 'preview', status: 'queued', reel: 'bijli', spec: 'reel.spec.json', createdAt: '2026-11-06T10:00:00.000Z', finishedAt: null, attempt: 0, maxAttempts: 6, startedAt: null, retryAt: null, cancellable: true, progress: null, events: [], message: null, result: null, ...extra });

test('while the answer is not there yet the card says it is loading and offers no button', () => {
  const out = String(reelEngineView({ status: null, projects: [], picked: PICK, job: null, estimate: null, itemId: null }));
  assert.match(out, /Loading/);
  assert.doesNotMatch(out, /data-re-/);
});

test('off: says it is off, where to turn it on (Settings, Voice and video), links there; no buttons', () => {
  const out = view({ status: { ...ENABLED, enabled: false } });
  assert.match(out, /Reel engine is off/);
  assert.match(out, /href="#\/setup\?tab=production"/);
  assert.doesNotMatch(out, /data-re-(preview|render|estimate)/);
});

test('on but no reels folder, or no reel folder in it: says what is missing', () => {
  assert.match(view({ status: { ...ENABLED, rootReady: false }, projects: [] }), /reels folder was not found/);
  const none = view({ projects: [] });
  assert.match(none, /No reel folders found/);
  assert.match(none, /\.spec\.json/);
  assert.doesNotMatch(none, /data-re-preview/);
});

test('on: the folder list, the three buttons, and the spec list only when a folder holds more than one spec', () => {
  const one = view();
  assert.match(one, /<option value="0" selected>bijli<\/option>/);
  assert.match(one, /<option value="1">draft<\/option>/);
  for (const k of ['estimate', 'preview', 'render']) assert.match(one, new RegExp(`data-re-${k}`));
  assert.doesNotMatch(one, /data-re-spec/);
  const two = view({ picked: { project: 1, spec: 1, onItem: false } });
  assert.match(two, /data-re-spec/);
  assert.match(two, /<option value="1" selected>b\.spec\.json<\/option>/);
});

test('a folder without app-import.json can be previewed but not rendered, and the card says why', () => {
  const out = view({ picked: { project: 1, spec: 0, onItem: false } });
  assert.match(out, /app-import\.json/);
  assert.match(out, /data-re-render[^>]*disabled/);
  assert.doesNotMatch(out, /data-re-preview[^>]*disabled/);
});

test('the item switch is offered only inside an item, is off by default and is shown as chosen when it is', () => {
  const out = view();
  assert.match(out, /data-re-onitem/);
  assert.doesNotMatch(out, /data-re-onitem[^>]*checked/);
  assert.match(view({ picked: { ...PICK, onItem: true } }), /data-re-onitem[^>]*checked/);
  assert.doesNotMatch(view({ itemId: null }), /data-re-onitem/);
});

test('every name from the server is escaped; nothing is drawn with inline style or inline handlers', () => {
  const evil = [{ name: '<img src=x onerror=alert(1)>', projectDir: 'x', specs: [{ name: '"><script>', specFile: 'y' }], importFile: null }];
  const out = view({ projects: evil, job: job({ status: 'failed', cancellable: false, message: '<script>alert(1)</script>', reel: '<b>x</b>' }) });
  assert.doesNotMatch(out, /<img src=x|<script>|<b>x<\/b>/);
  assert.doesNotMatch(out, /<[^>]*\s(style|onclick|onerror|onmouseover)=/i, 'no tag carries a style or a handler (escaped text is not a tag)');
  assert.doesNotMatch(out, /javascript:/i);
});

test('a waiting job: says it is waiting, offers Stop, and the three start buttons are off', () => {
  const out = view({ job: job() });
  assert.match(out, /Waiting/);
  assert.match(out, /data-re-cancel/);
  for (const k of ['estimate', 'preview', 'render']) assert.match(out, new RegExp(`data-re-${k}[^>]*disabled`));
});

test('a running job shows the bar, the window count and the last events; Stop is offered', () => {
  const running = job({ status: 'running', attempt: 1, progress: { done: 1, toRender: 2, percent: 50 }, events: [{ at: 'a', level: 'info', message: 'Plan: 3 windows, 1 reused, 2 to make' }, { at: 'b', level: 'info', message: 'Window 1 of 2 ready (240 frames in 12 s)' }] });
  const out = view({ job: running });
  assert.match(out, /data-w="50"/);
  assert.match(out, /1 of 2/);
  assert.match(out, /Window 1 of 2 ready/);
  assert.match(out, /data-re-cancel/);
  assert.match(jobHeadline(job({ status: 'running', attempt: 1 })), /Starting/);
  assert.match(jobHeadline(job({ status: 'running', attempt: 1, progress: { done: 0, toRender: 0, percent: 100 } })), /Putting|together|ready/i);
});

test('a job waiting to try again says when and why', () => {
  const out = view({ job: job({ attempt: 1, retryAt: '2026-11-06T10:05:00.000Z', message: 'Another reel render is using this PC right now. The app will try again in about 5 minutes.' }) });
  assert.match(out, /try again/i);
  assert.match(out, /Another reel render is using this PC/);
});

test('a failed job shows the plain message and no Stop; the start buttons work again', () => {
  const out = view({ job: job({ status: 'failed', cancellable: false, message: 'A video check failed at 3.2 s (hands). The finished windows are kept; fix the scene and render again.' }) });
  assert.match(out, /Failed/);
  assert.match(out, /A video check failed at 3\.2 s/);
  assert.doesNotMatch(out, /data-re-cancel/);
  assert.doesNotMatch(out, /data-re-preview[^>]*disabled/);
});

test('a stopped job says so', () => {
  assert.match(view({ job: job({ status: 'cancelled', cancellable: false, message: 'Stopped by you' }) }), /Stopped/);
});

test('a finished preview plays from the job (by id), with the window summary; a finished render links the item and the video, and says nothing was published', () => {
  const prev = view({ job: job({ status: 'succeeded', cancellable: false, result: { windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1.5, gpu: 'd3d11', previewUrl: '/api/engine-reels/preview/job_abc123456' } }) });
  assert.match(prev, /<video[^>]*controls[^>]*src="\/api\/engine-reels\/preview\/job_abc123456"|<video[^>]*src="\/api\/engine-reels\/preview\/job_abc123456"[^>]*controls/);
  assert.match(prev, /3 windows/);
  const full = view({ job: job({ mode: 'full', status: 'succeeded', cancellable: false, result: { windows: { total: 3, cached: 1, rendered: 2 }, minutes: 2, gpu: null, contentId: 'cnt_9', versionId: 'ver_1', renderId: 'rnd_1', videoUrl: '/files/media/cnt_9/rnd_1/final.mp4' } }) });
  assert.match(full, /href="#\/studio\/cnt_9"/);
  assert.match(full, /href="\/files\/media\/cnt_9\/rnd_1\/final\.mp4"/);
  assert.match(full, /nothing is published/i);
});

test('links from the server are drawn only when they have the shape this app writes', () => {
  const hostile = view({ job: job({ mode: 'full', status: 'succeeded', cancellable: false, result: { windows: null, minutes: null, gpu: null, contentId: 'cnt_9" onmouseover="x', renderId: 'r', videoUrl: 'javascript:alert(1)' } }) });
  assert.doesNotMatch(hostile, /javascript:|onmouseover/);
  const prev = view({ job: job({ status: 'succeeded', cancellable: false, result: { windows: null, minutes: null, gpu: null, previewUrl: 'https://evil.example/x.mp4' } }) });
  assert.doesNotMatch(prev, /evil\.example|<video/);
});

test('estimate text: windows, reused, to make and minutes; nothing to make; no figure', () => {
  assert.equal(estimateText({ mode: 'full', windows: { total: 3, cached: 1, toRender: 2 }, minutes: 4.5 }), 'Full size: 3 windows, 1 reused, 2 to make. About 4.5 minutes.');
  assert.equal(estimateText({ mode: 'preview', windows: { total: 3, cached: 3, toRender: 0 }, minutes: 0 }), 'Preview size: 3 windows, all reused. Nothing to make.');
  assert.equal(estimateText({ mode: 'full', windows: { total: 1, cached: 0, toRender: 1 }, minutes: null }), 'Full size: 1 window, none reused, 1 to make.');
  assert.match(view({ estimate: { mode: 'full', windows: { total: 3, cached: 1, toRender: 2 }, minutes: 4.5 } }), /About 4\.5 minutes/);
});

test('polling: a waiting job is checked every 15 s, a running one every 4 s, a finished one never', () => {
  assert.equal(pollDelay(job()), 15_000);
  assert.equal(pollDelay(job({ status: 'paused' })), 15_000);
  assert.equal(pollDelay(job({ status: 'running' })), 4_000);
  for (const status of ['succeeded', 'failed', 'cancelled']) assert.equal(pollDelay(job({ status })), null);
  assert.equal(pollDelay(null), null);
});

test('the words are plain English (no Hinglish) and short', () => {
  const all = JSON.stringify(REEL_ENGINE);
  assert.doesNotMatch(all, /\b(karo|nahi|abhi|phir|kaam|hai|banao|dekho)\b/i);
  assert.ok(REEL_ENGINE.title && REEL_ENGINE.lead.length < 260);
});

// ---- the wiring in the existing files (additive, tagged) ----

test('Settings has the Reel engine switch (off by default in the settings schema), in the Voice and video tab', () => {
  const src = read('public/js/views/setup.js');
  assert.match(src, /reelEngine: \[\s*\['engineReels\.enabled', '[^']*Reel engine[^']*', 'checkbox'/);
  assert.match(src, /production: \['production', 'screenTutorial', 'reelEngine'\]/);
});

test('the Poori AI video tab mounts the card next to the voice panel through one new function; the old mount function is untouched', () => {
  const studio = read('public/js/views/studio.js');
  assert.match(studio, /import \{ mountFullAi, mountFullAiTab \} from '\.\/studio-fullai\.js';|import \{ mountFullAiTab \} from '\.\/studio-fullai\.js';/);
  assert.match(studio, /cleanupTab = mountFullAiTab\(body, d\.item, refresh, current\)/);
  const fullai = read('public/js/views/studio-fullai.js');
  assert.match(fullai, /export function mountFullAiTab\(/);
  assert.match(fullai, /export function mountFullAi\(body, item, refresh, stillShown = \(\) => true\)/);
  assert.match(fullai, /from '\.\/studio-reelengine\.js'/);
});
