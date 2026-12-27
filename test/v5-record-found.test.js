// The strip for a take that was recorded and never saved (found.view.js, found.wire.js) and what "Keep it" does (record.controller.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { foundView, whenText } from '../public/v5/features/record/found.view.js';
import { wireFound } from '../public/v5/features/record/found.wire.js';
import { createRecordController } from '../public/v5/features/record/record.controller.js';
import { createSession } from '../public/v5/features/record/capture.session.js';
import { captureView } from '../public/v5/features/record/capture.view.js';
import * as C from '../public/v5/features/record/capture.model.js';
import { CAPTURE, FOUND } from '../public/v5/strings/en.record.js';

const at = (day, h, m) => new Date(2026, 11, day, h, m).getTime();
const NOW = at(27, 22, 0);
const TAKE = Object.freeze({ id: 't1', video: 'v1', line: 2, source: 'camera', version: 'ver1', startedAt: at(27, 21, 14), seconds: 48 });
const tick = () => new Promise((r) => setImmediate(r));

test('the strip says when and how long, and offers Keep it and Throw it away', () => {
  const page = foundView({ takes: [TAKE], now: NOW });
  assert.match(page, /A take from 21:14 \(0:48\) was not saved\./);
  assert.match(page, /data-found="keep" data-id="t1">Keep it</);
  assert.match(page, /data-found="throw" data-id="t1">Throw it away</);
  assert.equal(foundView({ takes: [], now: NOW }), '');
  assert.match(foundView({ takes: [TAKE], busy: true, now: NOW }), /data-found="keep" data-id="t1" disabled/);
  assert.equal(whenText(at(26, 9, 5), NOW), '26 Dec, 09:05', 'another day says the day');
});

test('Throw it away asks once, in a question box whose safe button the press guard knows', () => {
  const page = foundView({ takes: [TAKE], asking: 't1', now: NOW });
  assert.match(page, /class="confirm rec-found-ask"/);
  assert.match(page, /Throw away the take from 21:14\?/);
  assert.match(page, /data-found="throw-cancel"/);
  assert.match(page, /data-found="throw-yes"/);
  assert.doesNotMatch(page, /data-found="keep"/);
});

function wired({ takes = [TAKE], keepTake = () => '', free = () => true, busy = () => false, blob = { size: 5, type: 'video/webm' } } = {}) {
  const log = [];
  let listen;
  const box = { innerHTML: '', addEventListener: (type, fn) => { listen = fn; }, querySelector: (q) => ({ focus: () => log.push(['focus', q]) }) };
  const keep = {
    sweep: async () => log.push(['sweep']), found: async () => takes.filter((t) => free(t.id)),
    blobOf: async () => blob, drop: async (id) => log.push(['drop', id]),
  };
  const strip = wireFound({ box, keep, video: 'v1', busy, keepTake: (take, b) => { log.push(['keep', take.id, b.size]); return keepTake(); }, say: (text) => log.push(['say', text]), now: () => NOW });
  const press = async (found, id = 't1') => {
    listen({ target: { closest: () => ({ dataset: { found, id }, disabled: false }) } });
    for (let i = 0; i < 4; i += 1) await tick();
  };
  return { box, log, press, strip, of: (what) => log.filter((l) => l[0] === what) };
}

test('old pieces go first, then the strip is drawn and read out', async () => {
  const r = wired();
  await tick(); await tick();
  assert.equal(r.log[0][0], 'sweep');
  assert.match(r.box.innerHTML, /was not saved/);
  assert.deepEqual(r.of('say'), [['say', 'A take from 21:14 (0:48) was not saved.']]);
});

test('Keep it hands the one file to the page and takes the strip away', async () => {
  const r = wired();
  await tick(); await tick();
  await r.press('keep');
  assert.deepEqual(r.of('keep'), [['keep', 't1', 5]]);
  assert.equal(r.box.innerHTML, '');
  assert.equal(r.of('say').at(-1)[1], FOUND.kept);
  assert.deepEqual(r.of('drop'), [], 'the pieces stay until the take is saved or deleted');
});

test('Keep it that the page refuses says why and keeps the strip; a take another tab has is left to that tab', async () => {
  const r = wired({ keepTake: () => CAPTURE.memoryFull });
  await tick(); await tick();
  await r.press('keep');
  assert.match(r.box.innerHTML, /use a lot of memory/);
  let mine = true;
  const other = wired({ free: () => mine });
  await tick(); await tick();
  mine = false;
  await other.press('keep');
  assert.deepEqual(other.of('keep'), []);
  assert.equal(other.box.innerHTML, '');
  assert.equal(other.of('say').at(-1)[1], FOUND.elsewhere);
});

test('a take is thrown away only after the second, plain answer; the safe one gets the focus', async () => {
  const r = wired();
  await tick(); await tick();
  await r.press('throw');
  assert.deepEqual(r.of('drop'), []);
  assert.equal(r.of('focus').at(-1)[1], '[data-found="throw-cancel"]');
  await r.press('throw-cancel');
  assert.deepEqual(r.of('drop'), []);
  await r.press('throw');
  await r.press('throw-yes');
  assert.deepEqual(r.of('drop'), [['drop', 't1']]);
  assert.equal(r.box.innerHTML, '');
});

test('while a recording runs, Keep it does nothing', async () => {
  const r = wired({ busy: () => true });
  await tick(); await tick();
  await r.press('keep');
  assert.deepEqual(r.of('keep'), []);
});

function page({ source = 'voice' } = {}) {
  const session = createSession({
    devices: { close: () => {} }, recorder: {}, meter: {}, timers: { setInterval: () => 1, clearInterval: () => {} }, now: () => 0,
    makeUrl: () => 'blob:1', revokeUrl: () => {}, makeId: () => 'n', onChange: () => {},
  });
  if (source !== 'voice') session.setSource(source);
  const painted = [];
  const ctl = createRecordController({
    id: 'v1', model: { lines: [{}, {}, {}], title: 'T' }, storage: null, session,
    prompter: { state: () => ({}), stop: () => {} }, wake: { hold: () => {} }, upload: async () => ({}),
    fullscreen: { active: () => false, supported: () => false }, paint: (parts) => painted.push(parts), live: () => {},
  });
  return { session, ctl, painted };
}
const BLOB = Object.freeze({ size: 9000, type: 'video/webm' });

test('a kept camera take goes to its own line, and the page shows that line', () => {
  const r = page();
  assert.equal(r.ctl.keepFound(TAKE, BLOB), '');
  assert.equal(r.session.state().source, 'camera');
  assert.equal(r.ctl.pos().index, 2);
  assert.deepEqual(r.session.state().takes[2].map((t) => t.id), ['t1']);
  assert.ok(r.painted.length > 0);
  assert.equal(r.ctl.unsavedCount(), 1, 'leaving now asks first');
});

test('a kept take of the whole script, or of a line the script no longer has, shows in the prompter; a voice take with the whole script', () => {
  let r = page();
  r.ctl.keepFound({ ...TAKE, line: C.WHOLE }, BLOB);
  assert.equal(r.ctl.ui().mode, 'prompter');
  r = page();
  r.ctl.keepFound({ ...TAKE, line: 7 }, BLOB);
  assert.deepEqual(Object.keys(r.session.state().takes), [C.WHOLE]);
  r = page({ source: 'camera' });
  r.ctl.keepFound({ ...TAKE, source: 'voice', line: C.WHOLE }, { size: 100, type: 'audio/webm' });
  assert.deepEqual([r.session.state().source, r.ctl.ui().mode, r.session.state().takes[C.WHOLE].length], ['voice', 'lines', 1]);
});

test('a line that is full says so and nothing changes', () => {
  const r = page({ source: 'camera' });
  for (let i = 0; i < C.MAX_TAKES; i += 1) r.session.restore({ id: `n${i}`, line: 2, source: 'camera', seconds: 1 }, BLOB);
  assert.match(r.ctl.keepFound(TAKE, BLOB), /Delete one/);
  assert.equal(r.session.state().takes[2].length, C.MAX_TAKES);
});

test('the recorder says once that a take is only in this page: while it records, and while that take is not saved', () => {
  const ui = { consent: false, consentMsg: false, id: 'v1' };
  const ready = C.ready(C.initial(), { mics: [], cams: [], micId: '', camId: '' });
  const count = (st) => String(captureView(st, 0, ui)).split(CAPTURE.onlyPage).length - 1;
  const running = C.onlyPage(C.recording(ready, 'a'), 'a', 'failed');
  assert.equal(count(running), 1);
  assert.equal(count(C.onlyPage(C.recording(ready, 'b'), 'a', 'failed')), 0, 'the next recording is its own');
  const made = C.addTake(C.toReady(running), 0, { id: 'a', url: 'blob:1', seconds: 2, bytes: 5, source: 'voice' });
  assert.equal(count(made), 1);
  assert.equal(count(C.saved(made, 0, 'a')), 0);
  assert.match(String(captureView(C.onlyPage(C.recording(ready, 'a'), 'a', 'space'), 0, ui)), /not much free space/);
});
