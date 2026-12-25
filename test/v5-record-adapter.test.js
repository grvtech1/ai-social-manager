// UI3 step 6: the real recorder adapter, with a fake MediaRecorder. When a microphone is pulled out the browser stops the recorder by itself;
// its last piece arrives just before its stop event, and the take must have it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recorder } from '../public/v5/features/record/adapters.browser.js';

class FakeRecorder extends EventTarget {
  static isTypeSupported() { return true; }
  constructor(stream, opts) { super(); this.state = 'inactive'; this.mimeType = opts.mimeType ?? 'audio/webm'; FakeRecorder.last = this; }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.emit('dataavailable', { data: new Blob(['last'.padEnd(10, '.')]) }); this.emit('stop', {}); }
  emit(name, ev) { this[`on${name}`]?.(ev); this.dispatchEvent(Object.assign(new Event(name), ev)); }
}
const track = () => { const t = new EventTarget(); t.stop = () => {}; return t; };
const streamOf = (tracks) => ({ getVideoTracks: () => [], getAudioTracks: () => tracks, getTracks: () => tracks });

test('a device pulled out mid-take: the recorder\'s last piece is in the take, and the screen is told', async () => {
  globalThis.MediaRecorder = FakeRecorder;
  try {
    const t = track();
    const handle = recorder.start(streamOf([t]), { source: 'voice' });
    const told = [];
    handle.onError((why) => told.push(why));
    const rec = FakeRecorder.last;
    rec.emit('dataavailable', { data: new Blob(['first-piece']) });
    assert.equal(handle.bytes(), 11);
    t.dispatchEvent(new Event('ended')); // unplugged
    rec.state = 'inactive'; // the browser stopped the recorder by itself; its last piece and stop event come a moment later
    setTimeout(() => { rec.emit('dataavailable', { data: new Blob(['0123456789']) }); rec.emit('stop', {}); }, 5);
    assert.deepEqual(told, ['unplugged']);
    const out = await handle.stop();
    assert.equal(out.blob.size, 21, 'the first piece and the last piece');
  } finally { delete globalThis.MediaRecorder; }
});

test('a normal stop still gives the whole take', async () => {
  globalThis.MediaRecorder = FakeRecorder;
  try {
    const handle = recorder.start(streamOf([track()]), { source: 'voice' });
    FakeRecorder.last.state = 'recording';
    FakeRecorder.last.emit('dataavailable', { data: new Blob(['abc']) });
    const out = await handle.stop();
    assert.equal(out.blob.size, 3 + 10);
  } finally { delete globalThis.MediaRecorder; }
});
