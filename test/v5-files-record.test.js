// Recording the screen from "Your files" (public/v5/features/files/record.*), with a stand-in for the browser's screen
// sharing and recorder: no real screen is ever asked for. The rule under test: what was recorded stays until the server
// says it has it, or he throws it away himself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createScreenSession } from '../public/v5/features/files/record.session.js';
import { MAX_MS, clockOf, fileNameOf, pickType, uploadParams } from '../public/v5/features/files/record.model.js';
import { RECORD_DIALOG, recordBodyView } from '../public/v5/features/files/record.view.js';
import { headView } from '../public/v5/features/files/files.view.js';
import { RECORDING } from '../public/v5/strings/en.files-more.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function standIn({ surface = 'monitor', refuse = null, hold = false, uploads = [] } = {}) {
  const track = {
    readyState: 'live', stopped: false, ended: null,
    stop() { this.stopped = true; this.readyState = 'ended'; },
    getSettings: () => ({ displaySurface: surface }),
    addEventListener(type, fn) { if (type === 'ended') this.ended = fn; },
  };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  let give = null;
  const media = {
    getDisplayMedia: () => {
      if (refuse) return Promise.reject(refuse);
      return hold ? new Promise((resolve) => { give = () => resolve(stream); }) : Promise.resolve(stream);
    },
  };
  const made = [];
  class Recorder {
    static isTypeSupported(type) { return type.startsWith('video/webm'); }
    constructor(source, options) { this.source = source; this.options = options; this.state = 'inactive'; made.push(this); }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(['a made-up picture']) }); this.onstop?.(); });
    }
  }
  const calls = {
    sent: [], stopped: [],
    trackStart: async () => ({ trackId: 'trk_0123456789ab' }),
    trackStop: async (id) => { calls.stopped.push(id); },
    add: async (file, params) => {
      calls.sent.push({ file, params });
      const answer = uploads.shift() ?? { id: 'ast_new' };
      if (answer instanceof Promise) return answer;
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const timers = { fire: null, ms: 0, setTimeout(fn, ms) { this.fire = fn; this.ms = ms; return 1; }, clearTimeout() {} };
  const seen = [];
  const session = createScreenSession({ media, Recorder, calls, timers, now: () => Date.UTC(2026, 11, 20, 8, 30), onChange: (s) => seen.push(s.phase) });
  return { session, calls, track, made, timers, seen, give: () => give() };
}

async function recorded(options) {
  const kit = standIn(options);
  await kit.session.start();
  kit.session.stop();
  await settle();
  return kit;
}

test('an upload that fails keeps the recording, and the next press sends the same one', async () => {
  const kit = await recorded({ uploads: [Object.assign(new Error('The app did not answer.'), { hint: 'Check that it runs.' })] });
  const kept = kit.session.state().blob;
  assert.equal(await kit.session.save(), null);
  const state = kit.session.state();
  assert.equal(state.phase, 'ready');
  assert.equal(state.blob, kept);
  assert.deepEqual(state.problem, { code: 'upload', why: 'The app did not answer. Check that it runs.' });
  assert.equal(kit.session.unsaved(), 1, 'leaving the page still asks');
  assert.deepEqual(kit.calls.stopped, [], 'the mouse data is kept for the next try');
  assert.deepEqual(await kit.session.save(), { id: 'ast_new' });
  assert.equal(kit.calls.sent[1].file, kept);
  assert.deepEqual(kit.calls.sent[1].params, kit.calls.sent[0].params);
  assert.deepEqual([kit.session.state().phase, kit.session.unsaved()], ['saved', 0]);
});

test('a second "stop" from the recorder never replaces what was kept with nothing', async () => {
  const kit = await recorded();
  const kept = kit.session.state().blob;
  kit.made[0].onstop();
  assert.equal(kit.session.state().blob, kept);
  assert.equal(kit.session.state().phase, 'ready');
});

test('while it is being saved it cannot be thrown away, and leaving does not cut its mouse data', async () => {
  let finish;
  const kit = await recorded({ uploads: [new Promise((resolve) => { finish = resolve; })] });
  const saving = kit.session.save();
  kit.session.drop();
  assert.equal(kit.session.state().phase, 'saving');
  assert.equal(await kit.session.save(), null, 'no second upload');
  kit.session.destroy();
  assert.deepEqual(kit.calls.stopped, []);
  finish({ id: 'ast_new' });
  assert.deepEqual(await saving, { id: 'ast_new' });
  assert.equal(kit.calls.sent.length, 1);
});

test('the mouse is noted for a whole screen only, and goes with the upload', async () => {
  const whole = await recorded();
  await whole.session.save();
  assert.deepEqual(whole.calls.sent[0].params, {
    kind: 'screen_recording', usage_rights: 'owned', filename: fileNameOf('video/webm', Date.UTC(2026, 11, 20, 8, 30)),
    via: 'recorder', track: 'trk_0123456789ab', rec_start: String(Date.UTC(2026, 11, 20, 8, 30)), surface: 'monitor',
  });
  const part = await recorded({ surface: 'window' });
  await part.session.save();
  assert.equal(part.calls.sent[0].params.track, undefined);
});

test('throwing it away stops the sharing and the mouse notes, and nothing is sent', async () => {
  const kit = await recorded();
  kit.session.drop();
  assert.deepEqual([kit.session.state().phase, kit.session.state().blob, kit.session.unsaved()], ['idle', null, 0]);
  assert.deepEqual(kit.calls.stopped, ['trk_0123456789ab']);
  assert.equal(kit.track.stopped, true);
  assert.equal(kit.calls.sent.length, 0);
});

test('nothing chosen, or a browser that cannot, is said and nothing starts', async () => {
  const no = standIn({ refuse: Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }) });
  await no.session.start();
  assert.deepEqual([no.session.state().phase, no.session.state().problem.code], ['idle', 'cancelled']);
  const old = createScreenSession({ media: {}, Recorder: undefined, calls: {} });
  await old.start();
  assert.equal(old.state().problem.code, 'unsupported');
});

test('a page left while the browser still asks: whatever is then shared is stopped at once', async () => {
  const kit = standIn({ hold: true });
  const starting = kit.session.start();
  kit.session.destroy();
  kit.give();
  await starting;
  assert.equal(kit.track.stopped, true);
  assert.equal(kit.made.length, 0);
});

test('it stops by itself after 10 minutes, and when sharing is stopped in the browser', async () => {
  const kit = standIn();
  await kit.session.start();
  assert.equal(kit.timers.ms, MAX_MS);
  kit.timers.fire();
  await settle();
  assert.deepEqual([kit.session.state().phase, kit.session.state().atLimit], ['ready', true]);
  const bar = standIn();
  await bar.session.start();
  bar.track.ended();
  await settle();
  assert.equal(bar.session.state().phase, 'ready');
});

test('one too big for the app is not sent, and stays for him to download', async () => {
  const kit = await recorded();
  Object.defineProperty(kit.session.state().blob, 'size', { value: 260e6 });
  assert.equal(await kit.session.save(), null);
  assert.equal(kit.calls.sent.length, 0);
  assert.equal(kit.session.state().problem.code, 'tooBig');
  const view = String(recordBodyView(kit.session.state(), { url: 'blob:made-up' }));
  assert.match(view, /260 MB/);
  assert.match(view, /download="screen recording [^"]+\.webm"/);
});

test('the rules: the type, the name, the address and the clock', () => {
  assert.equal(pickType((t) => t === 'video/webm'), 'video/webm');
  assert.equal(pickType(() => false), null);
  assert.match(fileNameOf('video/mp4;codecs=avc1', 0), /^screen recording \d{4}-\d\d-\d\d \d\d\.\d\d\.mp4$/);
  assert.equal(uploadParams({ type: 'video/webm', startedAt: 0 }).track, undefined);
  assert.equal(clockOf(65_900), '1:05');
});

test('the box says it stays on this laptop; a failed save offers Save again and a copy, and never closes itself', () => {
  assert.match(String(RECORD_DIALOG), /stays on this laptop/);
  const ready = String(recordBodyView({ phase: 'ready', type: 'video/webm', startedAt: 0, problem: { code: 'upload', why: 'No answer.' } }, { url: 'blob:made-up' }));
  assert.match(ready, /The recording is still here/);
  assert.match(ready, /data-rec="save"/);
  assert.match(ready, /href="blob:made-up" download=/);
  const saving = String(recordBodyView({ phase: 'saving', type: 'video/webm', startedAt: 0, problem: null }, { url: 'blob:made-up' }));
  assert.match(saving, /Keep this page open/);
  assert.doesNotMatch(saving, /data-rec="(ask-drop|drop|close)"/);
});

test('on the phone there is no way to record, and it says where', () => {
  const phone = String(headView({ laptop: false }));
  assert.doesNotMatch(phone, /data-act="(record|stock)"/);
  assert.match(phone, /done at the laptop/);
  assert.match(String(headView()), /data-act="record"/);
});

test('the promise says the one way it leaves: a video that uses it, made in the cloud', () => {
  assert.equal(RECORDING.stays, 'The recording stays on this laptop unless a video that uses it is made in the cloud.');
});
