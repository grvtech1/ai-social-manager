// Editor 2c: "Preview this section" on the v5 Edit screen. The pure model (where the section starts: the focused
// sentence; what the status line says; the plain notes), the pure view (a visible text button under the video, a status
// line, a second video only for this app's own files; no style attribute, simple English) and the browser helper that
// asks the server and follows its job (public/v5/features/edit/window.model.js, window.view.js, edit.window.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { startHint, fromAnswer, fromJob, statusText, notesOf, IDLE } from '../public/v5/features/edit/window.model.js';
import { windowView } from '../public/v5/features/edit/window.view.js';
import { previewView } from '../public/v5/features/edit/preview.view.js';
import { askWindow } from '../public/v5/features/edit/edit.window.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const E = STRINGS.edit;
const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const clock = outputClock(doc, { rules: RULES, speed: 1 });
const URL1 = '/files/media/cnt_1/window-preview/aa.mp4';
const READY = Object.freeze({ url: URL1, from: 12.5, to: 20, seconds: 7.5, key: 'aa', approximate: [] });
const settle = () => new Promise((r) => setImmediate(r));

test('startHint: the middle of the focused sentence on the clock after cuts, to 0.1 s; no sentence = the first kept one', () => {
  const kept = doc.lines.filter((l) => l.kind === 'kept');
  const second = kept[1];
  const first = second.words.find((i) => typeof clock.starts[i] === 'number');
  const last = [...second.words].reverse().find((i) => typeof clock.starts[i] === 'number');
  const mid = (clock.starts[first] + clock.starts[last] + (doc.words[last].end - doc.words[last].start)) / 2;
  assert.equal(startHint(doc, clock, second.k), Math.round(mid * 10) / 10);
  assert.equal(startHint(doc, clock, null), startHint(doc, clock, kept[0].k));
  assert.equal(startHint(doc, clock, 999), startHint(doc, clock, kept[0].k));
  assert.ok(startHint(doc, clock, kept[0].k) >= 0);
});

test('the server answer and the job: ready at once, making (the last good one kept), done, failed', () => {
  assert.deepEqual(fromAnswer({ state: 'ready', preview: READY, job: null }, 4), { phase: 'ready', from: 4, preview: READY, jobId: null, why: '' });
  const making = fromAnswer({ state: 'making', preview: READY, job: { id: 'job_1', status: 'queued' } }, 30);
  assert.deepEqual(making, { phase: 'making', from: 30, preview: READY, jobId: 'job_1', why: '' });
  const next = { ...READY, url: '/files/media/cnt_1/window-preview/bb.mp4', from: 28, to: 35 };
  assert.deepEqual(fromJob({ status: 'running' }, making), making);
  assert.deepEqual(fromJob({ status: 'succeeded', result: { kind: 'window-preview', ...next, reused: false } }, making), { phase: 'ready', from: 30, preview: next, jobId: null, why: '' });
  const failed = fromJob({ status: 'failed', last_error: 'C:\\Users\\x\\data\\tmp failed' }, making);
  assert.equal(failed.phase, 'failed');
  assert.deepEqual(failed.preview, READY, 'the last good one stays');
  assert.equal(failed.why, '', 'a job error is never shown: it may name folders of this PC');
  assert.equal(fromJob({ status: 'cancelled' }, making).phase, 'failed');
  // A result that is not this app's own file is not kept.
  assert.deepEqual(fromJob({ status: 'succeeded', result: { ...next, url: 'https://evil.example/x.mp4' } }, making).preview, READY);
});

test('statusText and notesOf: simple English for every phase', () => {
  assert.equal(statusText(IDLE), E.winIdle);
  assert.equal(statusText({ ...IDLE, phase: 'making', from: 75 }), E.winMaking.replace('{from}', '1:15'));
  assert.equal(statusText({ ...IDLE, phase: 'making', from: 75, preview: READY }), E.winMakingKept.replace('{from}', '1:15'));
  assert.equal(statusText({ ...IDLE, phase: 'ready', preview: READY }), E.winReady.replace('{from}', '0:12').replace('{to}', '0:20'));
  assert.equal(statusText({ ...IDLE, phase: 'failed', why: 'A newer saved version is available' }), E.winFailed.replace('{why}', 'A newer saved version is available'));
  assert.equal(statusText({ ...IDLE, phase: 'failed' }), E.winGone);
  assert.deepEqual(notesOf(['layout of the first point']), [E.winLayout]);
  assert.deepEqual(notesOf(['something else', 7]), []);
  assert.deepEqual(notesOf(undefined), []);
  for (const s of [E.winButton, E.winIdle, E.winMaking, E.winMakingKept, E.winReady, E.winFailed, E.winGone, E.winLayout, E.winSection]) {
    assert.doesNotMatch(s, /[\u{1F300}-\u{1FAFF}]|\b(hai|karo|nahi|aap|ka|ki)\b/iu, s);
  }
});

test('windowView: a visible text button, a status line, the second video only for an own file, the layout note', () => {
  const idle = String(windowView({ state: IDLE }));
  assert.match(idle, new RegExp(`<button type="button" class="btn sm" id="e-winbtn">${E.winButton}</button>`));
  assert.match(idle, /role="status"/);
  assert.doesNotMatch(idle, /<video/);
  const making = String(windowView({ state: { ...IDLE, phase: 'making', from: 3, preview: { ...READY, approximate: ['layout of the first point'] } } }));
  assert.match(making, /id="e-winbtn" disabled aria-busy="true"/);
  assert.match(making, new RegExp(`<video class="screen" id="e-winvideo" src="${URL1}" controls preload="metadata" playsinline></video>`), 'the last good one keeps playing');
  assert.match(making, new RegExp(E.winLayout));
  assert.match(making, new RegExp(E.winSection.replace('{from}', '0:12').replace('{to}', '0:20')));
  for (const url of ['https://evil.example/x.mp4', '/files/../x.mp4', 'javascript:alert(1)']) {
    assert.doesNotMatch(String(windowView({ state: { ...IDLE, phase: 'ready', preview: { ...READY, url } } })), /<video/, url);
  }
  for (const out of [idle, making]) {
    assert.doesNotMatch(out, /\sstyle\s*=/i);
    assert.doesNotMatch(out, /violet|purple/i);
  }
});

test('previewView: the section preview sits right under the video, never behind a menu', () => {
  const out = String(previewView({ url: '/files/uploads/ast_take1.mp4' }));
  const video = out.indexOf('id="e-video"');
  const slot = out.indexOf('id="e-win"');
  assert.ok(video >= 0 && slot > video && slot < out.indexOf('id="e-pmeta"'), 'between the video and its details');
  assert.doesNotMatch(out, /<details|<menu|role="menu"/);
});

function fakeTimers() {
  const due = [];
  return { setTimeout: (fn, ms) => { due.push({ fn, ms }); }, due, run: async () => { const d = due.splice(0); for (const x of d) x.fn(); await settle(); } };
}

test('askWindow: a ready answer ends at once; a job is followed until done; failures end quietly with the last good one', async () => {
  const seen = [];
  await askWindow({ ask: async () => ({ state: 'ready', preview: READY, job: null }), job: async () => assert.fail('no job'), from: 4, onState: (s) => seen.push(s.phase), timers: fakeTimers() });
  assert.deepEqual(seen, ['making', 'ready']);

  const timers = fakeTimers();
  const states = [];
  const answers = [{ status: 'queued' }, { status: 'running' }, { status: 'succeeded', result: { ...READY, from: 9 } }];
  const asked = [];
  askWindow({ ask: async () => ({ state: 'making', preview: null, job: { id: 'job_9', status: 'queued' } }), job: async (id) => { asked.push(id); return answers.shift(); }, from: 9, onState: (s) => states.push(s), timers });
  await settle();
  assert.deepEqual(timers.due.map((d) => d.ms), [3000]);
  await timers.run();
  await timers.run();
  await timers.run();
  assert.deepEqual(asked, ['job_9', 'job_9', 'job_9']);
  assert.equal(states.at(-1).phase, 'ready');
  assert.equal(states.at(-1).preview.from, 9);
  assert.equal(timers.due.length, 0, 'no more asking once done');

  const refused = [];
  const err = Object.assign(new Error('A newer saved version is available'), { status: 409 });
  await askWindow({ ask: async () => { throw err; }, job: async () => null, from: 1, kept: READY, onState: (s) => refused.push(s), timers: fakeTimers() });
  assert.deepEqual([refused.at(-1).phase, refused.at(-1).why, refused.at(-1).preview], ['failed', 'A newer saved version is available', READY]);

  const stop = new AbortController();
  const t2 = fakeTimers();
  const after = [];
  askWindow({ ask: async () => ({ state: 'making', preview: null, job: { id: 'job_2' } }), job: async () => ({ status: 'running' }), from: 1, onState: (s) => after.push(s), signal: stop.signal, timers: t2 });
  await settle();
  stop.abort();
  await t2.run();
  assert.equal(after.length, 2, 'nothing after leaving the screen');
});

test('askWindow: a job that never ends stops being asked after `tries` and fails quietly; a lost connection does too', async () => {
  const t = fakeTimers();
  const states = [];
  let asks = 0;
  askWindow({ ask: async () => ({ state: 'making', preview: null, job: { id: 'job_3' } }), job: async () => { asks += 1; return { status: 'running' }; }, from: 2, kept: READY, tries: 2, onState: (s) => states.push(s), timers: t });
  await settle();
  await t.run();
  await t.run();
  assert.equal(asks, 2);
  assert.equal(t.due.length, 0, 'no third ask');
  assert.deepEqual([states.at(-1).phase, states.at(-1).why, states.at(-1).preview], ['failed', '', READY]);

  const t2 = fakeTimers();
  const lost = [];
  askWindow({ ask: async () => ({ state: 'making', preview: null, job: { id: 'job_4' } }), job: async () => { throw new Error('C:/x offline'); }, from: 2, onState: (s) => lost.push(s), timers: t2 });
  await settle();
  await t2.run();
  assert.deepEqual([lost.at(-1).phase, lost.at(-1).why], ['failed', '']);

  const quiet = [];
  await askWindow({ ask: async () => { throw Object.assign(new Error('C:/Users/x broke'), { status: 500 }); }, job: async () => null, from: 2, onState: (s) => quiet.push(s), timers: fakeTimers() });
  assert.deepEqual([quiet.at(-1).phase, quiet.at(-1).why], ['failed', ''], 'only a refusal (409/422) is shown in its words');
});
