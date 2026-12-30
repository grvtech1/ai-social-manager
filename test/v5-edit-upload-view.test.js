// UI3: the Edit screen's page before an edit exists. With no recording yet the shared part that adds his videos stands there (features/add; its own
// rules: v5-add-control.test.js), put in once and taken away when the page changes. While the app waits for more files he may start it now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { statePageView } from '../public/v5/features/edit/edit.view.js';
import { createUploadPart } from '../public/v5/features/edit/edit.upload.route.js';
import { startsLater } from '../public/v5/features/edit/edit.upload.model.js';
import { sendsShortView } from '../public/v5/core/send-truth.view.js';

const TRUTH = { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'kaggle|true', voice: 'v' }, why: null };
const NOW = Date.parse('2026-12-28T10:00:00.000Z');
const job = (status, seconds) => ({ status, startsAt: new Date(NOW + seconds * 1000).toISOString() });
const waiting = (transcribe) => ({ mode: 'waiting', reason: '', raw: { takes: { jobs: { transcribe } } } });
const settle = () => new Promise((r) => setTimeout(r, 5));

test('no recording yet: the place of the shared part, and the way to record it here instead', () => {
  const out = String(statePageView({ mode: 'noTake', id: 'cnt_1' }));
  assert.match(out, /Add your videos to start your edit\./);
  assert.match(out, /<div id="e-add"><\/div>/);
  assert.match(out, /<a class="btn" href="#\/record\/cnt_1">Record it here instead<\/a>/);
  assert.doesNotMatch(out, /type="file"|type="checkbox"/, 'one part, not a second one of its own');
});

test('the shared part is put in once, for this video, and taken away when the page changes or is left', () => {
  const log = [];
  const add = (opts) => { log.push(['in', opts.video, opts.back]); return { count: () => 2, ask: async () => true, destroy: () => log.push(['out']) }; };
  const part = createUploadPart({ calls: {}, id: 'cnt_1', add, redraw() {}, reload: async () => {}, now: () => NOW });
  const box = {};
  const empty = { mode: 'noTake', reason: '' };
  assert.equal(part.onWay(), 0);
  part.ensure(empty, box);
  part.ensure(empty, box);
  assert.equal(part.onWay(), 2, 'its files on their way are asked about before the page is left');
  part.ensure(empty, {}); // the page was drawn again: a new box
  part.ensure(waiting(job('queued', 100)), null);
  part.end();
  assert.deepEqual(log, [['in', 'cnt_1', '#/edit/cnt_1'], ['out'], ['in', 'cnt_1', '#/edit/cnt_1'], ['out']]);
});

test('his videos are saved: the page is read again; only what the page itself does not say is said beside it', async () => {
  for (const [last, say] of [[{ state: 'queued', text: 'In about 2 minutes.' }, ''], [{ state: 'waits', text: 'Saved, but not started.' }, 'Saved, but not started.'], [null, '']]) {
    let done;
    let reads = 0;
    const part = createUploadPart({ calls: {}, id: 'cnt_1', add: (opts) => { done = opts.done; return { count: () => 0, destroy() {} }; }, redraw() {}, reload: async () => { reads += 1; }, now: () => NOW });
    part.ensure({ mode: 'noTake', reason: '' }, {});
    done({ id: 'cnt_1', last });
    await settle();
    assert.deepEqual([reads, part.page(waiting(null)).say], [1, say]);
  }
});

test('while the app waits for more files he may start it now; two quick presses start it once', async () => {
  assert.deepEqual([job('queued', 100), job('queued', 10), job('running', 100), { status: 'queued' }, null].map((j) => startsLater(j, NOW)), [true, false, false, false, false]);
  const started = [];
  let reads = 0;
  const part = createUploadPart({ calls: { start: async (id) => { started.push(id); await settle(); } }, id: 'cnt_1', add: null, redraw() {}, reload: async () => { reads += 1; }, now: () => NOW });
  const s = waiting(job('queued', 100));
  const page = String(statePageView({ mode: 'waiting', ...part.page(s) }));
  assert.match(page, /Finding your words starts in about 2 minutes\..*<button type="button" class="btn k" data-start>Start now<\/button>/s);
  const click = { target: { closest: (q) => (q.includes('[data-start]') ? { dataset: { start: '' } } : null) } };
  assert.deepEqual([part.click(click), part.click(click)], [true, true]);
  assert.match(String(statePageView({ mode: 'waiting', ...part.page(s) })), /aria-disabled="true" aria-busy="true">Starting\.\.\./);
  await settle();
  await settle();
  assert.deepEqual([started, reads], [['cnt_1'], 1]);
  assert.doesNotMatch(String(statePageView({ mode: 'waiting', ...part.page(waiting(job('running', 0))) })), /data-start/);
});

test('it could not be started: the page says why, and the button stays', async () => {
  const part = createUploadPart({ calls: { start: async () => { throw new Error('The app is being updated.'); } }, id: 'cnt_1', add: null, redraw() {}, reload: async () => {}, now: () => NOW });
  part.click({ target: { closest: () => ({ dataset: { start: '' } }) } });
  await settle();
  const out = String(statePageView({ mode: 'waiting', ...part.page(waiting(job('queued', 100))) }));
  assert.match(out, /It did not start now: The app is being updated\./);
  assert.match(out, /data-start>/);
});

test('Find my words asks once for this video, then the page is read again; a refusal is said and the button stays', async () => {
  const s = { ...waiting(null), kind: 'recording' };
  const press = { target: { closest: () => ({ dataset: { find: '' } }) } };
  const asked = [];
  let reads = 0;
  const part = createUploadPart({ calls: { hear: async (id) => { asked.push(id); await settle(); } }, id: 'cnt_1', add: null, redraw() {}, reload: async () => { reads += 1; }, now: () => NOW });
  part.click(press);
  part.click(press);
  await settle();
  await settle();
  assert.deepEqual([asked, reads], [['cnt_1'], 1]);
  const no = createUploadPart({ calls: { hear: async () => { throw new Error('This video is approved.'); } }, id: 'cnt_1', add: null, redraw() {}, reload: async () => {}, now: () => NOW });
  no.click(press);
  await settle();
  const out = String(statePageView({ mode: 'waiting', id: 'cnt_1', ...no.page(s) }));
  assert.match(out, /It did not start: This video is approved\./);
  assert.match(out, /data-find>Find my words/);
  let again = 0;
  const old = createUploadPart({ calls: { hear: async () => { throw Object.assign(new Error('This video changed since the page was opened.'), { status: 409 }); } }, id: 'cnt_1', add: null, redraw() {}, reload: async () => { again += 1; }, now: () => NOW });
  old.click(press);
  await settle();
  assert.equal(again, 1, 'refused because the page is of before: it is read again');
  assert.match(String(statePageView({ mode: 'waiting', id: 'cnt_1', ...old.page(s) })), /It did not start: This video changed since the page was opened\./);
  assert.match(out, /<a class="btn" href="#\/takes\/cnt_1">Open Your takes<\/a>/, 'words that are never found are no dead end: his files are there, to change or to leave out');
});

test('a video with a script whose take has no words is sent to Your takes, where its button is', () => {
  const part = createUploadPart({ calls: {}, id: 'cnt_1', add: null, redraw() {}, reload: async () => {}, now: () => NOW });
  const out = String(statePageView({ mode: 'waiting', kind: 'lines', id: 'cnt_1', ...part.page({ ...waiting(null), kind: 'lines' }) }));
  assert.match(out, /<a class="btn k" href="#\/takes\/cnt_1">Open Your takes<\/a>/);
  assert.doesNotMatch(out, /data-find/);
});

test('files for a video that is there: the short sentences, the whole ones behind More, and the links come back to that page', () => {
  const out = String(sendsShortView({ source: 'camera', truth: TRUTH, back: '#/takes/cnt_1', screen: 'add', domId: 'add-sends' }));
  assert.match(out, /^<div class="rec-sends" id="add-sends"><p class="rec-hint">Your videos are saved with this video on this laptop\.<\/p>/);
  assert.match(out, /only the sound goes to Kaggle to find the words\..*<details class="rec-more"><summary>More<\/summary>.*deletes it there afterwards/s);
  assert.match(out, /back=%23%2Ftakes%2Fcnt_1/);
  assert.doesNotMatch(out, /Use this take/);
});
