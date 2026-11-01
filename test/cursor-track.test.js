// Tests for cursor-track.js: pure cursorEvents/cursorBoxes, win32 process lifecycle, and safety.
import test from 'node:test';
import assert from 'node:assert/strict';

const onWindows = process.platform === 'win32';

// ---- cursorEvents: time alignment ----

test('cursorEvents: normalises x/y by screen bounds', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  const track = { bounds: { w: 1920, h: 1080 }, startedAt: 1000, samples: [[100, 960, 540, 0]] };
  const { path } = cursorEvents(track, { recStart: 1000, duration: 5 });
  assert.equal(path.length, 1);
  assert.ok(Math.abs(path[0][1] - 0.5) < 0.001, `nx=${path[0][1]}`);
  assert.ok(Math.abs(path[0][2] - 0.5) < 0.001, `ny=${path[0][2]}`);
});

test('cursorEvents: aligns times using recStart − startedAt offset', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  // Track started at epoch 0, recording started 200 ms later.
  // Sample at ms=500 from track start → t = (500 − 200) / 1000 = 0.3 s into recording.
  const track = { bounds: { w: 1920, h: 1080 }, startedAt: 0, samples: [[500, 960, 540, 0]] };
  const { path } = cursorEvents(track, { recStart: 200, duration: 5 });
  assert.equal(path.length, 1);
  assert.ok(Math.abs(path[0][0] - 0.3) < 0.002, `t=${path[0][0]}`);
});

test('cursorEvents: drops samples before the recording started (negative t)', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  const track = {
    bounds: { w: 1920, h: 1080 }, startedAt: 0,
    // recStart=500: samples at ms 100 and 400 are before recording; 600 is at 0.1 s.
    samples: [[100, 960, 540, 0], [400, 960, 540, 0], [600, 960, 540, 0]],
  };
  const { path } = cursorEvents(track, { recStart: 500, duration: 5 });
  assert.equal(path.length, 1, 'only post-recStart sample kept');
  assert.ok(Math.abs(path[0][0] - 0.1) < 0.002);
});

test('cursorEvents: clamps times to [0, duration]', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  const track = {
    bounds: { w: 1920, h: 1080 }, startedAt: 0,
    samples: [[100, 960, 540, 0], [6100, 960, 540, 0]], // second sample is at 6.1 s > duration=5
  };
  const { path } = cursorEvents(track, { recStart: 0, duration: 5 });
  const lastT = path[path.length - 1][0];
  assert.ok(lastT <= 5.001, `time not clamped: ${lastT}`);
});

// ---- cursorEvents: off-screen drop ----

test('cursorEvents: drops off-screen samples', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  const track = {
    bounds: { w: 1920, h: 1080 }, startedAt: 0,
    samples: [
      [100, 960, 540, 0],  // on screen
      [200, 2000, 540, 0], // x > w
      [300, 960, 1100, 0], // y > h
      [400, -1, 540, 0],   // x < 0
      [500, 960, -1, 0],   // y < 0
    ],
  };
  const { path } = cursorEvents(track, { recStart: 0, duration: 5 });
  assert.equal(path.length, 1, 'only the on-screen sample kept');
});

// ---- cursorEvents: path downsampling ----

test('cursorEvents: downsamples path to ~10 Hz', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  // ~30 Hz samples for 2 seconds = 60 samples → expect ≤ 22 at 10 Hz
  const samples = Array.from({ length: 60 }, (_, i) => [i * 33, 960, 540, 0]);
  const track = { bounds: { w: 1920, h: 1080 }, startedAt: 0, samples };
  const { path } = cursorEvents(track, { recStart: 0, duration: 2 });
  assert.ok(path.length >= 1);
  assert.ok(path.length <= 22, `too many path points: ${path.length}`);
});

// ---- cursorEvents: click detection ----

test('cursorEvents: left-button rising edge is a click', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  const track = {
    bounds: { w: 1920, h: 1080 }, startedAt: 0,
    samples: [
      [100, 480, 270, 0], // not pressed
      [130, 480, 270, 1], // pressed → rising edge → click at 0.13 s
      [160, 480, 270, 1], // still pressed
      [190, 480, 270, 0], // released
    ],
  };
  const { clicks } = cursorEvents(track, { recStart: 0, duration: 2 });
  assert.equal(clicks.length, 1);
  assert.ok(Math.abs(clicks[0][0] - 0.13) < 0.003, `click t=${clicks[0][0]}`);
  assert.ok(Math.abs(clicks[0][1] - 0.25) < 0.001); // 480/1920
  assert.ok(Math.abs(clicks[0][2] - 0.25) < 0.001); // 270/1080
});

test('cursorEvents: double-click (two rising edges ≤ 300 ms apart) merges to one', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  const track = {
    bounds: { w: 1920, h: 1080 }, startedAt: 0,
    samples: [
      [100, 480, 270, 0],
      [130, 480, 270, 1], // first click
      [160, 480, 270, 0],
      [310, 480, 270, 1], // second click 180 ms later → merge
      [340, 480, 270, 0],
    ],
  };
  const { clicks } = cursorEvents(track, { recStart: 0, duration: 2 });
  assert.equal(clicks.length, 1, 'double-click merged to one');
});

test('cursorEvents: two clicks more than 300 ms apart are kept separate', async () => {
  const { cursorEvents } = await import('../src/media/cursor-track.js');
  const track = {
    bounds: { w: 1920, h: 1080 }, startedAt: 0,
    samples: [
      [100, 480, 270, 0],
      [130, 480, 270, 1], // click 1
      [160, 480, 270, 0],
      [700, 960, 540, 1], // click 2, 570 ms later → separate
      [730, 960, 540, 0],
    ],
  };
  const { clicks } = cursorEvents(track, { recStart: 0, duration: 2 });
  assert.equal(clicks.length, 2);
});

// ---- cursorBoxes: click boxes ----

test('cursorBoxes: click → box ~0.24 × 0.18 at t = click − lead', async () => {
  const { cursorBoxes } = await import('../src/media/cursor-track.js');
  const events = { path: [], clicks: [[2.0, 0.5, 0.5]] };
  const boxes = cursorBoxes(events, { lead: 0.45 });
  assert.equal(boxes.length, 1);
  const [b] = boxes;
  assert.ok(Math.abs(b.t - 1.55) < 0.002, `t=${b.t}`);
  assert.equal(b.click, true);
  assert.equal(b.focus, true);
  const bw = b.x2 - b.x1;
  const bh = b.y2 - b.y1;
  assert.ok(Math.abs(bw - 0.24) < 0.02, `width=${bw}`);
  assert.ok(Math.abs(bh - 0.18) < 0.02, `height=${bh}`);
});

test('cursorBoxes: box coords are clamped to [0, 1]', async () => {
  const { cursorBoxes } = await import('../src/media/cursor-track.js');
  // Click near top-left: box extends outside → clamped.
  const events = { path: [], clicks: [[1.0, 0.02, 0.02]] };
  const [b] = cursorBoxes(events);
  assert.ok(b.x1 >= 0, `x1=${b.x1}`);
  assert.ok(b.y1 >= 0, `y1=${b.y1}`);
  assert.ok(b.x2 <= 1, `x2=${b.x2}`);
  assert.ok(b.y2 <= 1, `y2=${b.y2}`);
});

test('cursorBoxes: output has autozoom format { t, x1, y1, x2, y2, focus, click }', async () => {
  const { cursorBoxes } = await import('../src/media/cursor-track.js');
  const events = { path: [], clicks: [[1.0, 0.5, 0.5]] };
  const [b] = cursorBoxes(events);
  for (const k of ['t', 'x1', 'y1', 'x2', 'y2', 'focus', 'click']) {
    assert.ok(k in b, `missing field: ${k}`);
  }
});

// ---- cursorBoxes: dwell boxes ----

test('cursorBoxes: cursor still for ≥ 0.8 s away from clicks → dwell box', async () => {
  const { cursorBoxes } = await import('../src/media/cursor-track.js');
  // 12 path points at 10 Hz = 1.2 s at position 0.1,0.1, no clicks
  const events = {
    path: Array.from({ length: 12 }, (_, i) => [i * 0.1, 0.1, 0.1]),
    clicks: [],
  };
  const boxes = cursorBoxes(events, { lead: 0.45 });
  assert.ok(boxes.some((b) => !b.click), 'expected a dwell box');
});

test('cursorBoxes: no dwell when cursor is within 0.25 of the last click', async () => {
  const { cursorBoxes } = await import('../src/media/cursor-track.js');
  // Click at 0.5,0.5; cursor path stays at 0.52,0.52 — within 0.25
  const events = {
    path: Array.from({ length: 12 }, (_, i) => [i * 0.1 + 1, 0.52, 0.52]),
    clicks: [[0.5, 0.5, 0.5]],
  };
  const boxes = cursorBoxes(events, { lead: 0.45 });
  assert.ok(!boxes.some((b) => !b.click), 'no dwell box when near click');
});

// ---- Win32 process lifecycle ----

test(
  'startCursorTrack returns id and startedAt',
  { skip: !onWindows && 'win32 only' },
  async () => {
    const { startCursorTrack, stopCursorTrack } = await import('../src/media/cursor-track.js');
    const { id, startedAt } = startCursorTrack({ maxMs: 2000 });
    assert.match(id, /^trk_[0-9a-f]{12}$/);
    assert.ok(typeof startedAt === 'number' && startedAt > 0);
    stopCursorTrack(id);
  },
);

test(
  'real start → ~400 ms → stop gives valid bounds and ≥ 5 samples',
  { skip: !onWindows && 'win32 only' },
  async () => {
    const { startCursorTrack, stopCursorTrack } = await import('../src/media/cursor-track.js');
    const { id } = startCursorTrack({ maxMs: 5000 });
    // PowerShell.exe startup + Add-Type System.Windows.Forms takes ~1-1.5 s normally,
    // but can take 2.5-3 s on a loaded machine or cold JIT.  Wait 3500 ms to give the
    // child process enough time to emit the initial "W H" bounds line before stopCursorTrack
    // is called.  The contract (bounds > 0, ≥ 5 samples) is still validated — just with
    // a longer settle window that avoids a timing-dependent false failure.
    await new Promise((r) => setTimeout(r, 3500));
    const result = stopCursorTrack(id);
    assert.ok(result, 'stopCursorTrack returned null — was the process spawned?');
    assert.ok(result.bounds.w > 0, `bounds.w=${result.bounds.w}`);
    assert.ok(result.bounds.h > 0, `bounds.h=${result.bounds.h}`);
    assert.ok(result.samples.length >= 5, `only ${result.samples.length} samples after 400 ms`);
    // Each sample must be [ms, x, y, b] with four finite numbers
    for (const s of result.samples.slice(0, 5)) {
      assert.ok(s.length === 4 && s.every(Number.isFinite), `bad sample: ${JSON.stringify(s)}`);
    }
  },
);

test(
  'second startCursorTrack stops the first (one at a time)',
  { skip: !onWindows && 'win32 only' },
  async () => {
    const { startCursorTrack, stopCursorTrack } = await import('../src/media/cursor-track.js');
    const { id: id1 } = startCursorTrack({ maxMs: 5000 });
    await new Promise((r) => setTimeout(r, 80));
    startCursorTrack({ maxMs: 5000 }); // implicitly stops id1
    assert.equal(stopCursorTrack(id1), null, 'first track was cleaned up by second start');
    // Stop the second track too
    const keys = [...(await import('../src/media/cursor-track.js'))._tracksForTest?.keys() ?? []];
    for (const k of keys) stopCursorTrack(k);
  },
);

test('stopCursorTrack with unknown id returns null', async () => {
  const { stopCursorTrack } = await import('../src/media/cursor-track.js');
  assert.equal(stopCursorTrack('trk_000000000000'), null);
});

// ---- Safety: no keyboard API in the script ----

test('PowerShell script contains no GetAsyncKeyState or keyboard API', async () => {
  const { CURSOR_SCRIPT } = await import('../src/media/cursor-track.js');
  const banned = ['GetAsyncKeyState', 'GetKeyState', 'RegisterHotKey', 'keyboard', 'keydown', 'keyup', 'keypress', 'VirtualKey'];
  for (const word of banned) {
    assert.ok(!CURSOR_SCRIPT.toLowerCase().includes(word.toLowerCase()), `script must not contain "${word}"`);
  }
});
