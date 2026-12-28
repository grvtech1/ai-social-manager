// Editor 2c: "Preview this section" on the v5 Edit screen. The pure model (what he chose: the sentence he is at;
// what the status line says; the plain notes), the pure view (a visible text button under the video, a status
// line, a second video only for this app's own files; no style attribute, simple English) and the browser helper that
// asks the server and follows its job (public/v5/features/edit/window.model.js, window.view.js, edit.window.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { sectionAt, fromAnswer, fromJob, statusText, notesOf, IDLE } from '../public/v5/features/edit/window.model.js';
import { windowShell, windowParts } from '../public/v5/features/edit/window.view.js';
import { sideView } from '../public/v5/features/edit/preview.view.js';
import { askWindow } from '../public/v5/features/edit/edit.window.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const E = STRINGS.edit;
const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const clock = outputClock(doc, { rules: RULES, speed: 1 });
const URL1 = '/files/media/cnt_1/window-preview/aa.mp4';
const READY = Object.freeze({ url: URL1, from: 12.5, to: 20, seconds: 7.5, key: 'aa', approximate: [] });
const settle = () => new Promise((r) => setImmediate(r));

test('sectionAt: the sentence he is at, by its id, and where it stands in the video; none = the first of the video', () => {
  const kept = doc.lines.filter((l) => l.kind === 'kept');
  const starts = (l) => clock.starts[l.words.find((i) => clock.starts[i] !== null)];
  assert.deepEqual(sectionAt(doc, clock, kept[1].k), { line: kept[1].id, from: starts(kept[1]) });
  assert.deepEqual(sectionAt(doc, clock, null), { line: kept[0].id, from: starts(kept[0]) });
  const out = doc.lines.find((l) => l.kind !== 'kept' && l.k < kept.at(-1).k);
  const next = kept.find((l) => l.k > out.k);
  const as = (id) => ({ ...doc, lines: doc.lines.map((l) => (l === out ? { ...l, id } : l)) });
  assert.deepEqual(sectionAt(as('left_out'), clock, out.k), { line: 'left_out', from: starts(next) }, 'a sentence that is out: the server takes the next one, and so says the time');
  assert.deepEqual(sectionAt(as(null), clock, out.k), { line: next.id, from: starts(next) }, 'a retake that is not used has no id: the next sentence, never none');
  assert.deepEqual(sectionAt({ lines: [], words: [] }, { starts: [] }, null), { line: null, from: 0 });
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

test('fromAnswer: nothing to follow (no job and no own-file section) fails at once with the last good one, so he can ask again', () => {
  const failed = { phase: 'failed', from: 4, preview: READY, jobId: null, why: '' };
  assert.deepEqual(fromAnswer({ state: 'ready', preview: { ...READY, url: 'https://evil.example/x.mp4' }, job: null }, 4, READY), failed);
  assert.deepEqual(fromAnswer({ state: 'making', preview: null, job: null }, 4, READY), failed);
  assert.deepEqual(fromAnswer(null, 4, READY), failed);
  assert.deepEqual(fromAnswer({ state: 'making', preview: null, job: { id: 'job_1' } }, 4, READY), { phase: 'making', from: 4, preview: READY, jobId: 'job_1', why: '' }, 'the last good one stays while making');
  assert.equal(fromAnswer({ state: 'making', job: null }, 4).preview, null);
  assert.equal(fromAnswer({ state: 'making', job: { id: 'job_1' }, took: 59 }, 4).took, 59);
  assert.equal('took' in fromAnswer({ state: 'making', job: { id: 'job_1' }, took: null }, 4), false);
});

test('statusText and notesOf: simple English for every phase', () => {
  assert.equal(statusText(IDLE), E.winIdle);
  assert.match(E.winIdle, /finished video/, 'it says what he will see: the final look, not the plain player');
  assert.equal(statusText({ ...IDLE, phase: 'making', from: 75 }), E.winMaking.replace('{from}', '1:15'));
  assert.equal(statusText({ ...IDLE, phase: 'making', from: 75, preview: READY }), E.winMakingKept.replace('{from}', '1:15'));
  const asked = { ...IDLE, phase: 'making', from: 75, jobId: 'job_1' };
  assert.equal(statusText({ ...asked, took: 59 }), 'Making the section from 1:15. Last time it took 59 seconds.', 'what was measured, never a promise');
  assert.equal(statusText({ ...asked, took: 130 }), 'Making the section from 1:15. Last time it took about 2 minutes.');
  assert.equal(statusText(asked), 'Making the section from 1:15. It can take a minute.', 'none was made yet');
  assert.equal(statusText({ ...IDLE, phase: 'ready', preview: READY }), E.winReady.replace('{from}', '0:12').replace('{to}', '0:20'));
  assert.equal(statusText({ ...IDLE, phase: 'failed', why: 'A newer saved version is available' }), E.winFailed.replace('{why}', 'A newer saved version is available'));
  assert.equal(statusText({ ...IDLE, phase: 'failed' }), E.winGone);
  assert.deepEqual(notesOf(['layout of the first point']), [E.winLayout]);
  assert.deepEqual(notesOf(['something else', 7]), []);
  assert.deepEqual(notesOf(undefined), []);
  for (const s of [E.winButton, E.winIdle, E.winMaking, E.winTakes, E.winTook, E.winTookMin, E.winMakingKept, E.winReady, E.winFailed, E.winGone, E.winLayout, E.winSection]) {
    assert.doesNotMatch(s, /[\u{1F300}-\u{1FAFF}]|\b(hai|karo|nahi|aap|ka|ki)\b/iu, s);
  }
});

test('windowShell: drawn once; a visible text button, one lasting status line (role=status), an empty section slot', () => {
  const shell = String(windowShell());
  assert.match(shell, new RegExp(`<button type="button" class="btn sm" id="e-winbtn">${E.winButton}</button>`));
  assert.match(shell, new RegExp(`<p class="ewin-say" id="e-winsay" role="status" aria-live="polite">${E.winIdle}</p>`));
  assert.match(shell, /<div class="ewin-section" id="e-winsection"><\/div>/);
  assert.doesNotMatch(shell, /<video|\sdisabled/);
});

test('windowParts: busy while making (the button stays focusable: aria-disabled, never disabled), the status words, a section keyed by its preview', () => {
  const idle = windowParts(IDLE);
  assert.deepEqual([idle.busy, idle.say, idle.bad, idle.key, String(idle.section)], [false, E.winIdle, false, '', '']);
  const making = windowParts({ ...IDLE, phase: 'making', from: 3, preview: { ...READY, approximate: ['layout of the first point'] } });
  assert.deepEqual([making.busy, making.bad, making.key], [true, false, 'aa']);
  assert.equal(making.say, E.winMakingKept.replace('{from}', '0:03'));
  const section = String(making.section);
  assert.match(section, new RegExp(`<video class="screen" id="e-winvideo" src="${URL1}" controls preload="metadata" playsinline></video>`), 'the last good one keeps playing');
  assert.match(section, new RegExp(E.winLayout));
  assert.match(section, new RegExp(E.winSection.replace('{from}', '0:12').replace('{to}', '0:20')));
  assert.equal(windowParts({ ...IDLE, phase: 'ready', preview: READY }).key, 'aa', 'the same section: the same key (not redrawn)');
  const failed = windowParts({ ...IDLE, phase: 'failed', preview: READY });
  assert.deepEqual([failed.busy, failed.bad, failed.say], [false, true, E.winGone]);
  for (const url of ['https://evil.example/x.mp4', '/files/../x.mp4', 'javascript:alert(1)']) {
    const p = windowParts({ ...IDLE, phase: 'ready', preview: { ...READY, url } });
    assert.deepEqual([p.key, String(p.section)], ['', ''], url);
  }
  for (const out of [String(windowShell()), section]) {
    assert.doesNotMatch(out, /\sstyle\s*=/i);
    assert.doesNotMatch(out, /violet|purple/i);
  }
});

test('sideView: the section preview sits right under the platform chips, never behind a menu; its status line is in it once', () => {
  const out = String(sideView({ chips: { ready: '', fixes: [] } }));
  const slot = out.indexOf('id="e-win"');
  assert.ok(out.indexOf('id="e-pmeta"') >= 0 && slot > out.indexOf('id="e-pmeta"'), 'after the chips');
  assert.ok(out.indexOf('id="e-winbtn"') > slot && out.indexOf('id="e-winsay"') > slot, 'button and status line drawn with the column');
  assert.equal(out.match(/role="status"/g)?.length, 1);
  assert.doesNotMatch(out, /<details|<menu|role="menu"/);
});

function fakeTimers() {
  const due = [];
  let n = 0;
  return {
    setTimeout: (fn, ms) => { n += 1; due.push({ fn, ms, id: n }); return n; },
    clearTimeout: (id) => { const at = due.findIndex((d) => d.id === id); if (at >= 0) due.splice(at, 1); },
    due,
    run: async () => { const d = due.splice(0); for (const x of d) x.fn(); await settle(); },
  };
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
  assert.equal(t2.due.length, 1);
  stop.abort();
  assert.equal(t2.due.length, 0, 'leaving the screen clears the waiting check');
  await t2.run();
  assert.equal(after.length, 2, 'nothing after leaving the screen');
});

test('askWindow: an answer with nothing to follow ends failed at once (button free again), the last good one kept', async () => {
  const t = fakeTimers();
  const states = [];
  await askWindow({ ask: async () => ({ state: 'ready', preview: { ...READY, url: 'https://evil.example/x.mp4' }, job: null }), job: async () => assert.fail('no job'), from: 5, kept: READY, onState: (s) => states.push(s), timers: t });
  assert.deepEqual([states.at(-1).phase, states.at(-1).preview], ['failed', READY]);
  assert.equal(t.due.length, 0);
});

test('askWindow: a lost job check is tried again up to 3 times; a 4th loss in a row fails quietly', async () => {
  const run = async (losses) => {
    const t = fakeTimers();
    const states = [];
    let n = 0;
    askWindow({ ask: async () => ({ state: 'making', preview: null, job: { id: 'job_5' } }), job: async () => { n += 1; if (n <= losses) throw new Error('offline'); return { status: 'succeeded', result: READY }; }, from: 2, onState: (s) => states.push(s), timers: t });
    await settle();
    for (let i = 0; i < 6 && t.due.length; i += 1) await t.run();
    return { last: states.at(-1), asks: n };
  };
  const three = await run(3);
  assert.deepEqual([three.last.phase, three.asks], ['ready', 4]);
  const four = await run(4);
  assert.deepEqual([four.last.phase, four.last.why, four.asks], ['failed', '', 4]);
});

test('askWindow: a job that never ends stops being asked after `tries` and fails quietly; a connection that stays lost does too', async () => {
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
  for (let i = 0; i < 4; i += 1) await t2.run();
  assert.deepEqual([lost.at(-1).phase, lost.at(-1).why], ['failed', '']);

  const quiet = [];
  await askWindow({ ask: async () => { throw Object.assign(new Error('C:/Users/x broke'), { status: 500 }); }, job: async () => null, from: 2, onState: (s) => quiet.push(s), timers: fakeTimers() });
  assert.deepEqual([quiet.at(-1).phase, quiet.at(-1).why], ['failed', ''], 'only a refusal (409/422) is shown in its words');
});
