// Slice 1A B2: the Studio reel engine card can preview only a part of the reel (From / To in seconds) and says EXACTLY which part
// and which sound the preview has, in simple English. previewClock is the player model of an exact preview: its first frame is
// 0:00 and is frame f0 of the reel (B1). Pure: no browser.
import test from 'node:test';
import assert from 'node:assert/strict';

const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const panel = await import('../public/js/views/studio-reelengine.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;
const { reelEngineView, previewClock, rangeBody } = panel;

const ENABLED = { enabled: true, rootReady: true, settings: {}, jobs: [] };
const PROJECTS = [{ name: 'bijli', projectDir: 'C:\\r\\bijli', specs: [{ name: 'reel.spec.json', specFile: 'C:\\r\\bijli\\reel.spec.json' }], importFile: 'C:\\r\\bijli\\app-import.json' }];
const RANGE = { f0: 615, f1: 699, frames: 84, start: 20.5, end: 23.3, fps: 30 };
const S = (h) => String(h);
const job = (result) => ({ id: 'job_abc1234', mode: 'preview', status: 'succeeded', reel: 'bijli', events: [], result: { previewUrl: '/api/engine-reels/preview/job_abc1234', windows: { total: 2, cached: 1, rendered: 1 }, minutes: 1, ...result } });

test('the card offers From and To (seconds) for a part of the reel, labelled in simple English', () => {
  const text = S(reelEngineView({ status: ENABLED, projects: PROJECTS, picked: { project: 0, spec: 0 }, job: null, estimate: null }));
  assert.match(text, /<label class="field"><span>From \(seconds\)<\/span><input [^>]*data-re-from/);
  assert.match(text, /<label class="field"><span>To \(seconds\)<\/span><input [^>]*data-re-to/);
  assert.match(text, /Preview only part of the reel/);
  assert.match(text, /Leave both empty to preview the whole reel\./);
});

test('a range preview says the exact part, its frames, where 0:00 is, and the sound', async () => {
  const text = S(reelEngineView({ status: ENABLED, projects: PROJECTS, picked: { project: 0, spec: 0 }, job: job({ range: RANGE, previewAudio: 'mix', audioMode: 'full' }), estimate: null }));
  assert.match(text, /Part of the reel: 20\.500 s to 23\.300 s \(frames 615 to 698, 84 frames at 30 fps\)\. 0:00 in this preview is 20\.500 s of the reel\./);
  // review fix (LOW 8): the player clock of the preview against the reel's, from previewClock, and the words live in strings.js
  assert.match(text, /Preview clock: 0:00 \(20\.500 s in the reel\) to 0:02 \(23\.300 s in the reel\)\./);
  const strings = (await import('../public/js/strings.js')).REEL_ENGINE;
  assert.equal(typeof strings.rangePart, 'string');
  assert.equal(typeof strings.rangeClock, 'string');
  const src = (await import('node:fs')).readFileSync(new URL('../public/js/views/studio-reelengine.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Part of the reel:/, 'no hard-coded sentence in the view');
  assert.match(text, /Sound: the reel’s sound mix, cut to the same frames\./);
  assert.match(text, /<video controls preload="metadata" src="\/api\/engine-reels\/preview\/job_abc1234">/);
  const voice = S(reelEngineView({ status: ENABLED, projects: PROJECTS, picked: { project: 0, spec: 0 }, job: job({ range: RANGE, previewAudio: 'voice', audioMode: 'full' }), estimate: null }));
  assert.match(voice, /Sound: the narration, cut to the same frames\./);
  const silent = S(reelEngineView({ status: ENABLED, projects: PROJECTS, picked: { project: 0, spec: 0 }, job: job({ range: RANGE, previewAudio: 'none', audioMode: 'none' }), estimate: null }));
  assert.match(silent, /Picture only: this reel has no sound file\./);
});

test('a whole-reel preview draws as before (no part line)', () => {
  const text = S(reelEngineView({ status: ENABLED, projects: PROJECTS, picked: { project: 0, spec: 0 }, job: job({ previewAudio: 'mix' }), estimate: null }));
  assert.doesNotMatch(text, /Part of the reel/);
  assert.match(text, /Preview with the reel’s sound mix\./);
});

test('previewClock: 0:00 is the first frame of the part (frame f0); reel time and frame follow; outside the part there is no seek', () => {
  const c = previewClock(RANGE);
  assert.equal(c.reelAt(0), 20.5);
  assert.equal(c.frameAt(0), 615);
  assert.equal(c.frameAt(83 / 30), 698);
  assert.equal(c.frameAt(84 / 30 - 1e-9), 698);
  assert.equal(c.playerAt(20.5), 0);
  assert.ok(Math.abs(c.playerAt(22.2) - 1.7) < 1e-9);
  assert.equal(c.playerAt(23.3), null, 'end-exclusive: the last frame shown is 698');
  assert.equal(c.playerAt(20.49), null);
  assert.equal(c.durationS, 2.8);
  assert.equal(c.label(0), '0:00 (20.500 s in the reel)');
  assert.equal(c.label(1.7), '0:01 (22.200 s in the reel)');
});

test('rangeBody: both fields give { start, end } in seconds; both empty give none; one empty or not a number gives an error to show', () => {
  assert.deepEqual(rangeBody('20.5', '23.3'), { range: { start: 20.5, end: 23.3 } });
  assert.deepEqual(rangeBody('', ''), { range: null });
  assert.deepEqual(rangeBody(' ', undefined), { range: null });
  for (const [a, b] of [['20', ''], ['', '3'], ['x', '3'], ['-1', '3'], ['1e400', '3']]) assert.match(rangeBody(a, b).error, /From and To/);
});
