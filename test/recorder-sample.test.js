import test from 'node:test';
import assert from 'node:assert/strict';
// UI helpers only read the CSRF meta tag at import. These lifecycle tests simulate
// MediaRecorder; they do not claim an actual browser/camera session was exercised.
const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const { recordSample, verdictHtml } = await import('../public/js/views/take-check.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;

test('a cancelled sample stops its MediaRecorder and never becomes an uploadable successful take', async () => {
  const original = globalThis.MediaRecorder;
  let recorder;
  class FakeRecorder {
    static isTypeSupported() { return true; }
    constructor() { recorder = this; this.state = 'inactive'; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['partial']) }); this.onstop?.(); }
  }
  globalThis.MediaRecorder = FakeRecorder;
  try {
    const controller = new AbortController();
    const result = recordSample({ getTracks: () => [{ readyState: 'live' }] }, 60, { signal: controller.signal });
    controller.abort();
    await assert.rejects(result, { name: 'AbortError' });
    assert.equal(recorder.state, 'inactive');
  } finally { globalThis.MediaRecorder = original; }
});

test('disconnected inputs and empty samples are rejected; an intact sample remains usable', async () => {
  const original = globalThis.MediaRecorder;
  let recorder;
  class FakeRecorder {
    static isTypeSupported() { return true; }
    constructor() { recorder = this; this.state = 'inactive'; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
  }
  globalThis.MediaRecorder = FakeRecorder;
  try {
    const track = { readyState: 'live' };
    const stream = { getTracks: () => [track] };
    const disconnected = recordSample(stream, 60);
    track.readyState = 'ended';
    recorder.ondataavailable({ data: new Blob(['old device']) });
    recorder.stop();
    await assert.rejects(disconnected, /input disconnected/);
    track.readyState = 'live';
    const empty = recordSample(stream, 60); recorder.stop();
    await assert.rejects(empty, /empty/);
    const good = recordSample(stream, 60);
    recorder.ondataavailable({ data: new Blob(['valid take']) }); recorder.stop();
    assert.equal(await (await good).text(), 'valid take');
  } finally { globalThis.MediaRecorder = original; }
});

test('a passed setup check does not certify focus or delivery', () => {
  const text = String(verdictHtml({ ok: true, measured: { width: 1080, height: 1920 }, advice: [] }));
  assert.match(text, /Play back/);
  assert.doesNotMatch(text, /Lens, light and sound look right/);
});
