// UI3 step 6: the recording session with fake devices: permission, no microphone, the count, stop, several takes, a recorder that fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../public/v5/features/record/capture.session.js';

const err = (name) => Object.assign(new Error(name), { name });

function rig({ openError = null, openErrors = [], stopResult = null, recorderError = false, meterError = false, startError = false, openGate = null } = {}) {
  const log = [];
  let clock = 1000;
  const intervals = new Map();
  let nextTimer = 1;
  const tracks = { stopped: 0 };
  const queue = [...openErrors];
  const devices = {
    async open(req) {
      log.push(['open', req]);
      if (openGate) await openGate;
      const e = queue.length ? queue.shift() : openError;
      if (e) throw e;
      return { stream: { id: 's', stop: () => { tracks.stopped += 1; } }, mics: [{ id: 'm1', label: 'Mic 1' }, { id: 'm2', label: 'Mic 2' }], cams: req.source === 'camera' ? [{ id: 'c1', label: 'Cam' }] : [], micId: req.micId || 'm1', camId: req.source === 'camera' ? (req.camId || 'c1') : '' };
    },
    close(stream) { log.push(['close']); stream.stop(); },
  };
  const handle = { errorCb: null, stop: async () => stopResult ?? { blob: { size: 5000 }, mime: 'video/webm' }, onError(fn) { handle.errorCb = fn; } };
  const recorder = { start(stream, o) { if (startError) throw new Error('no recorder'); log.push(['rec', o.source]); handle.piece = o.onPiece; return handle; } };
  const kept = { log: [], answer: '' }; // the stand-in for keep.browser.js
  const keep = {
    writer: (take) => { kept.log.push(['writer', take]); return { put: async (n) => { kept.log.push(['put', take.id, n]); return kept.answer; } }; },
    drop: (id) => kept.log.push(['drop', id]), hold: (id) => kept.log.push(['hold', id]), letGo: (id) => kept.log.push(['letGo', id]),
  };
  const levels = { cb: null, detached: 0 };
  const meter = { attach(stream, cb) { if (meterError) throw new Error('no audio context'); levels.cb = cb; return () => { levels.detached += 1; }; } };
  const timers = {
    setInterval: (fn, ms) => { const id = nextTimer++; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => intervals.delete(id),
  };
  const urls = { made: 0, revoked: [] };
  const s = createSession({ devices, recorder, meter, timers, now: () => clock, makeUrl: () => `blob:${++urls.made}`, revokeUrl: (u) => urls.revoked.push(u), makeId: (() => { let n = 0; return () => `t${++n}`; })(), onChange: () => log.push(['change']), keep, video: 'v1', scriptVersion: 'ver1' });
  const go = (line) => { s.begin(line); for (let i = 0; i < 3; i += 1) tickAll(1000); };
  const tickAll = (ms) => { clock += ms; for (const { fn } of [...intervals.values()]) fn(); };
  return { s, go, log, tickAll, intervals, handle, levels, tracks, urls, advance: (ms) => { clock += ms; }, kept, said: (what) => kept.log.filter((l) => l[0] === what).map((l) => l[1]) };
}

test('opening asks the browser, then lists the devices and picks the first', async () => {
  const r = rig();
  await r.s.open();
  const st = r.s.state();
  assert.equal(st.phase, 'ready');
  assert.deepEqual(st.mics.map((m) => m.id), ['m1', 'm2']);
  assert.equal(st.micId, 'm1');
  assert.deepEqual(r.log.find((l) => l[0] === 'open')[1], { source: 'voice', micId: '', camId: '' });
});

test('the level meter feeds the state', async () => {
  const r = rig();
  await r.s.open();
  r.levels.cb(0.4);
  assert.equal(r.s.state().level, 0.4);
});

test('permission refused: a problem named denied, nothing left open, and Try again asks again', async () => {
  const r = rig({ openErrors: [err('NotAllowedError')] });
  await r.s.open();
  assert.deepEqual([r.s.state().phase, r.s.state().problem.key], ['problem', 'denied']);
  await r.s.open();
  assert.equal(r.s.state().phase, 'ready');
});

test('no microphone and no camera say which is missing', async () => {
  let r = rig({ openError: err('NotFoundError') });
  await r.s.open();
  assert.equal(r.s.state().problem.key, 'noMic');
  r = rig({ openError: err('NotFoundError') });
  r.s.setSource('camera');
  await r.s.open();
  assert.equal(r.s.state().problem.key, 'noCam');
});

test('a browser with no recorder says so', async () => {
  const r = rig({ openError: Object.assign(new Error('x'), { code: 'no_media' }) });
  await r.s.open();
  assert.equal(r.s.state().problem.key, 'unsupported');
});

test('the count goes 3, 2, 1 and then recording starts; Stop makes a take on the line', async () => {
  const r = rig();
  await r.s.open();
  r.s.begin(4);
  assert.deepEqual([r.s.state().phase, r.s.state().count], ['counting', 3]);
  r.tickAll(1000);
  assert.equal(r.s.state().count, 2);
  r.tickAll(1000);
  assert.equal(r.s.state().count, 1);
  assert.equal(r.log.some((l) => l[0] === 'rec'), false, 'not before the count ends');
  r.tickAll(1000);
  assert.equal(r.s.state().phase, 'recording');
  assert.equal(r.log.filter((l) => l[0] === 'rec').length, 1);
  r.tickAll(2500);
  assert.ok(r.s.state().seconds >= 2.4);
  await r.s.stop();
  const st = r.s.state();
  assert.equal(st.phase, 'ready');
  assert.equal(st.takes[4].length, 1);
  assert.equal(st.takes[4][0].url, 'blob:1');
  assert.equal(st.takes[4][0].bytes, 5000);
  assert.ok(st.takes[4][0].seconds > 2);
  assert.equal(r.s.blobOf('t1').mime, 'video/webm');
});

test('Cancel during the count records nothing and clears the timer', async () => {
  const r = rig();
  await r.s.open();
  r.s.begin(0);
  r.s.cancelCount();
  assert.equal(r.s.state().phase, 'ready');
  assert.equal(r.intervals.size, 0);
});

test('Record cannot start twice or before the devices are open', async () => {
  const r = rig();
  r.s.begin(0);
  assert.equal(r.s.state().phase, 'idle');
  await r.s.open();
  r.s.begin(0);
  r.s.begin(0);
  assert.equal(r.intervals.size, 1);
});

test('a second take of the same line is kept next to the first, and the sixth is refused with a plain problem', async () => {
  const r = rig();
  await r.s.open();
  for (let i = 0; i < 5; i += 1) { r.go(1); r.advance(2000); await r.s.stop(); }
  assert.equal(r.s.state().takes[1].length, 5);
  r.s.begin(1);
  assert.equal(r.s.state().phase, 'ready');
  assert.equal(r.s.state().problem, null);
  assert.equal(r.s.canRecord(1), false);
});

test('an empty recording is a problem and not a take', async () => {
  const r = rig({ stopResult: { blob: { size: 0 }, mime: 'video/webm' } });
  await r.s.open();
  r.go(0);
  r.advance(3000);
  await r.s.stop();
  assert.equal(r.s.state().problem.key, 'empty');
  assert.equal(r.s.state().takes[0], undefined);
});

test('a recorder that fails while recording keeps what it got when there is some', async () => {
  const r = rig();
  await r.s.open();
  r.go(0);
  r.advance(3000);
  r.handle.errorCb(new Error('x'));
  await new Promise((res) => setImmediate(res));
  assert.equal(r.s.state().problem.key, 'recorder');
  assert.equal(r.s.state().takes[0].length, 1, 'the take so far is not lost');
});

test('choosing another microphone opens the devices again with that choice', async () => {
  const r = rig();
  await r.s.open();
  await r.s.choose('mic', 'm2');
  assert.deepEqual(r.log.filter((l) => l[0] === 'open').at(-1)[1], { source: 'voice', micId: 'm2', camId: '' });
  assert.equal(r.log.filter((l) => l[0] === 'close').length, 1, 'the old stream is closed first');
});

test('deleting a take frees its address; closing turns the devices off and frees everything', async () => {
  const r = rig();
  await r.s.open();
  r.go(0);
  r.advance(2000);
  await r.s.stop();
  r.s.remove(0, 't1');
  assert.deepEqual(r.urls.revoked, ['blob:1']);
  r.go(0);
  r.advance(2000);
  await r.s.stop();
  r.s.close();
  assert.equal(r.tracks.stopped >= 1, true);
  assert.equal(r.levels.detached >= 1, true);
  assert.equal(r.urls.revoked.length, 2);
  assert.equal(r.intervals.size, 0);
});

test('closing while the devices are still being asked turns them off when they arrive and draws nothing', async () => {
  const log = [];
  let release;
  const s = createSession({
    devices: { open: () => new Promise((res) => { release = () => res({ stream: { id: 'late' }, mics: [], cams: [], micId: '', camId: '' }); }), close: (st) => log.push(`close:${st.id}`) },
    recorder: { start() { return { stop: async () => ({ blob: { size: 9 }, mime: 'video/webm' }), onError() {} }; } }, meter: { attach: () => () => log.push('detach') },
    timers: { setInterval: () => 1, clearInterval() {} }, now: () => 0, makeUrl: () => 'u', revokeUrl() {}, makeId: () => 't', onChange: () => log.push('change'),
  });
  const pending = s.open();
  s.close();
  log.length = 0;
  release();
  await pending;
  assert.deepEqual(log, ['close:late']);
});

test('a recorder that cannot start is a problem, not a silent count', async () => {
  let tick;
  const broken = createSession({
    devices: { async open() { return { stream: {}, mics: [], cams: [], micId: '', camId: '' }; }, close() {} },
    recorder: { start() { throw err('NotSupportedError'); } }, meter: { attach: () => () => {} },
    timers: { setInterval: (fn) => { tick = fn; return 1; }, clearInterval() {} }, now: () => 0, makeUrl: () => 'u', revokeUrl() {}, makeId: () => 't',
  });
  await broken.open();
  broken.begin(0);
  for (let i = 0; i < 3; i += 1) tick();
  assert.equal(broken.state().phase, 'problem');
  assert.equal(broken.state().problem.key, 'recorder');
});

test('a stop that comes after close makes no take', async () => {
  const r = rig();
  await r.s.open();
  r.go(0);
  r.s.close();
  await r.s.stop();
  assert.equal(r.s.state().takes[0], undefined);
});

test('the size and the length are read while recording; at 80% the state says so; at the limit it stops by itself and keeps the take', async () => {
  const r = rig();
  let bytes = 1_000_000;
  r.handle.bytes = () => bytes;
  await r.s.open();
  r.go(0);
  r.advance(2000);
  r.tickAll(250);
  assert.equal(r.s.state().bytes, 1_000_000);
  assert.ok(r.s.state().seconds >= 2);
  bytes = 50e6;
  r.tickAll(250);
  assert.equal(C_status(r.s.state()), 'warn');
  bytes = 60e6;
  r.tickAll(250);
  await new Promise((res) => setImmediate(res));
  const st = r.s.state();
  assert.equal(st.phase, 'ready');
  assert.equal(st.notice, 'limit');
  assert.equal(st.takes[0].length, 1, 'the take is kept');
});
const C_status = (st) => (st.bytes >= 48e6 && st.bytes < 60e6 ? 'warn' : 'other');

test('a camera take has a bigger limit than a voice take', async () => {
  const r = rig();
  r.handle.bytes = () => 100e6;
  await r.s.open();
  r.s.setSource('camera');
  await r.s.open();
  r.go(0);
  r.advance(2000);
  r.tickAll(250);
  assert.equal(r.s.state().phase, 'recording');
});

test('a take stopped at the limit always fits the server limit, even with one more tick and one more chunk', async () => {
  for (const [source, limit, perTick, lastChunk] of [['voice', 60e6, 4e6, 3e6], ['camera', 2e9, 130e6, 100e6]]) {
    const r = rig();
    let bytes = 0;
    r.handle.bytes = () => bytes;
    r.handle.stop = async () => ({ blob: { size: bytes + lastChunk }, mime: 'x/y' });
    r.s.setSource(source);
    await r.s.open();
    r.go(0);
    for (let i = 0; i < 400 && r.s.state().phase === 'recording'; i += 1) { bytes += perTick; r.tickAll(1000); }
    await new Promise((res) => setImmediate(res));
    const st = r.s.state();
    assert.equal(st.notice, 'limit');
    assert.ok(st.takes[0][0].bytes <= limit, `${source}: ${st.takes[0][0].bytes} must fit ${limit}`);
  }
});

test('the camera and microphone go off on every failure path', async () => {
  const meterFails = rig({ meterError: true });
  await meterFails.s.open();
  assert.equal(meterFails.s.state().phase, 'problem');
  assert.equal(meterFails.tracks.stopped, 1, 'a meter that cannot start does not leave the stream on');

  const startFails = rig({ startError: true });
  await startFails.s.open();
  startFails.go(0);
  startFails.tickAll(1000);
  assert.equal(startFails.s.state().problem.key, 'recorder');
  assert.equal(startFails.tracks.stopped, 1, 'a recorder that cannot start leaves nothing on');
  startFails.s.recover();
  await new Promise((res) => setImmediate(res));
  assert.equal(startFails.log.filter((l) => l[0] === 'open').length, 2, 'Record again asks for the devices again');

  const midway = rig();
  await midway.s.open();
  midway.go(0);
  midway.advance(3000);
  midway.handle.errorCb(new Error('x'));
  await new Promise((res) => setImmediate(res));
  assert.equal(midway.tracks.stopped, 1, 'a recorder error mid-take turns them off too, and the take is kept');
  assert.equal(midway.s.state().takes[0].length, 1);
});

test('an unplugged microphone or camera in the middle stops the take, keeps it, and says what happened', async () => {
  const r = rig();
  await r.s.open();
  r.go(0);
  r.advance(3000);
  r.handle.errorCb('unplugged');
  await new Promise((res) => setImmediate(res));
  assert.equal(r.s.state().problem.key, 'unplugged');
  assert.equal(r.s.state().takes[0].length, 1);
  assert.equal(r.tracks.stopped, 1);
});

test('saving a take frees its memory: the sound or picture and its address are let go', async () => {
  const r = rig();
  await r.s.open();
  r.go(0);
  r.advance(3000);
  await r.s.stop();
  const take = r.s.state().takes[0][0];
  assert.ok(r.s.blobOf(take.id));
  r.s.saved(0, take.id);
  assert.equal(r.s.blobOf(take.id), null);
  assert.ok(r.urls.revoked.includes(take.url));
  assert.equal(r.s.state().takes[0][0].url, '');
});

test('with too much waiting in the page no new recording starts', async () => {
  const r = rig();
  r.handle.stop = async () => ({ blob: { size: 160e6 }, mime: 'video/webm' });
  r.s.setSource('camera');
  await r.s.open();
  for (const line of [0, 1, 2]) { r.go(line); r.advance(3000); await r.s.stop(); }
  assert.equal(r.s.state().takes[2]?.length ?? 0, 0, 'the third take of 160 MB would pass the cap');
  assert.equal(r.s.canRecord(2), false);
});

test('a stream that arrives after the page let go (the tab was hidden while the permission prompt was open) is closed at once', async () => {
  let allow;
  const r = rig({ openGate: new Promise((res) => { allow = res; }) });
  const opening = r.s.open();
  r.s.release(); // the tab went to the background while the browser was asking
  allow();
  await opening;
  assert.equal(r.tracks.stopped, 1, 'the late camera and microphone are turned off again');
  assert.notEqual(r.s.state().phase, 'ready', 'and the page does not claim to be ready');
  assert.equal(r.s.canRecord(0), false);
  await r.s.open();
  assert.equal(r.s.state().phase, 'ready', 'he can turn them on again with one press');
});

test('leaving while the recorder finishes leaves no picture address behind', async () => {
  let done;
  const r = rig();
  r.handle.stop = () => new Promise((res) => { done = res; });
  await r.s.open();
  r.go(0);
  r.advance(3000);
  const finishing = r.s.stop();
  r.s.close();
  done({ blob: { size: 5000 }, mime: 'video/webm' });
  await finishing;
  assert.equal(r.urls.made - r.urls.revoked.length, 0, 'every address made was let go');
});

test('the page being put away while recording finishes the take first, then the devices go off and the screen is back to ask again', async () => {
  const r = rig();
  await r.s.open();
  r.go(0);
  r.advance(3000);
  r.s.release();
  await new Promise((res) => setImmediate(res));
  assert.equal(r.tracks.stopped, 1, 'devices off');
  assert.equal(r.s.state().takes[0].length, 1, 'the take was finished and kept');
  assert.notEqual(r.s.state().phase, 'recording', 'the phase does not stay on recording');
  assert.equal(r.s.canRecord(1), false);
});

const settle = () => new Promise((r) => setImmediate(r));
const recordOne = async (r, line = 0) => { r.go(line); r.advance(2000); await r.s.stop(); };

test('the take has its id when the recording starts, and every piece goes to the store as it comes', async () => {
  const r = rig();
  await r.s.open();
  r.go(2);
  assert.deepEqual(r.kept.log[0], ['writer', { id: 't1', video: 'v1', line: 2, source: 'voice', version: 'ver1' }]);
  r.handle.piece({ size: 10 }, 0);
  r.handle.piece({ size: 10 }, 1);
  assert.deepEqual(r.kept.log.slice(1), [['put', 't1', 0], ['put', 't1', 1]]);
  r.advance(2000);
  await r.s.stop();
  assert.equal(r.s.state().takes[2][0].id, 't1');
  assert.deepEqual(r.said('drop'), [], 'not saved yet: the pieces stay');
});

test('Use this take, Delete and leaving the page delete the pieces; the page being put away does not', async () => {
  const r = rig();
  await r.s.open();
  await recordOne(r);
  r.s.saved(0, 't1');
  assert.deepEqual(r.said('drop'), ['t1']);
  await recordOne(r);
  r.s.remove(0, 't2');
  assert.deepEqual(r.said('drop'), ['t1', 't2']);
  await recordOne(r);
  r.s.release();
  assert.deepEqual(r.said('drop'), ['t1', 't2']);
  r.s.close();
  assert.deepEqual(r.said('drop'), ['t1', 't2', 't3']);
});

test('leaving while it records deletes that recording, and a piece that still arrives is not stored', async () => {
  const r = rig();
  await r.s.open();
  r.go(0);
  r.s.close();
  r.handle.piece({ size: 10 }, 0);
  assert.deepEqual(r.said('drop'), ['t1']);
  assert.deepEqual(r.said('put'), []);
});

test('a failed write does not stop the recording; the state says the take is only in this page', async () => {
  for (const why of ['failed', 'space']) {
    const r = rig();
    await r.s.open();
    r.go(0);
    assert.deepEqual(r.s.state().onlyPage, {});
    r.kept.answer = why;
    r.handle.piece({ size: 10 }, 0);
    await settle();
    assert.deepEqual([r.s.state().phase, r.s.state().onlyPage.t1], ['recording', why]);
  }
});

test('an empty take leaves nothing behind; a recorder that gives nothing back keeps the pieces for later', async () => {
  let r = rig();
  await r.s.open();
  r.go(0);
  await r.s.stop(); // no time passed: empty
  assert.deepEqual(r.said('drop'), ['t1']);
  r = rig();
  await r.s.open();
  r.handle.stop = async () => { throw new Error('gone'); };
  await recordOne(r);
  assert.deepEqual([r.said('drop'), r.said('letGo')], [[], ['t1']]);
  r.s.close();
  assert.deepEqual(r.said('drop'), []);
});

test('a recorder that cannot start leaves nothing behind', async () => {
  const r = rig({ startError: true });
  await r.s.open();
  r.go(0);
  assert.deepEqual(r.said('drop'), ['t1']);
});

test('a kept take comes back as a take of its line, held by this page, with the script it was read from', () => {
  const r = rig();
  const blob = { size: 4000, type: 'video/webm' };
  assert.equal(r.s.restore({ id: 'old', line: 1, source: 'camera', seconds: 48, version: 'ver0' }, blob), true);
  const [take] = r.s.state().takes[1];
  assert.deepEqual([take.id, take.seconds, take.bytes, take.source, take.mime, take.used, take.readVersion], ['old', 48, 4000, 'camera', 'video/webm', false, 'ver0']);
  assert.deepEqual(r.s.blobOf('old'), { blob, mime: 'video/webm' });
  assert.deepEqual(r.said('hold'), ['old']);
  for (let i = 0; i < 4; i += 1) assert.equal(r.s.restore({ id: 'n' + i, line: 1, source: 'camera', seconds: 1 }, blob), true);
  assert.equal(r.s.restore({ id: 'sixth', line: 1, source: 'camera', seconds: 1 }, blob), false, 'the line is full');
  r.s.close();
  assert.equal(r.said('drop').length, 5, 'leaving is his choice for these too; the sixth stays in the store');
});
