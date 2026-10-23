// The privacy scan's pages (src/media/screen-frames.js): which frames are read, boxes back in the video's pixels,
// and a real FFmpeg pass that reads a still screen once (plus a refresh) and a changed screen again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changedShare, framesToRead, scanPages, unscalePage, STEP } from '../src/media/screen-frames.js';
import { ffmpeg } from '../src/media/ffmpeg.js';

const grey = (v, n = 100) => new Uint8Array(n).fill(v);

test('changedShare counts pixels that changed by 24 or more', () => {
  assert.equal(changedShare(grey(10), grey(10)), 0);
  assert.equal(changedShare(grey(10), grey(30)), 0, 'a change under 24 is noise');
  const b = grey(10);
  b.fill(200, 0, 25);
  assert.equal(changedShare(grey(10), b), 0.25);
});

test('framesToRead: the first frame, a changed screen, and a refresh every 3 s; nothing for a still screen', () => {
  const a = grey(10);
  const changed = grey(10).fill(200, 0, 10); // 10 % of the pixels
  const grays = [a, a, a, a, a, a, a, changed, changed];
  const times = grays.map((_, k) => k * STEP);
  const { pick, last } = framesToRead(grays, times);
  assert.deepEqual(pick, [true, false, false, false, false, false, true, true, false]);
  assert.equal(last.t, 3.5);
  // Across chunks: the last frame read carries over (no re-read of an unchanged screen at a chunk's start).
  const next = framesToRead([changed], [4.5], last);
  assert.deepEqual(next.pick, [false]);
});

test('unscalePage puts a page read at 1.5× back in the video\'s pixels, text unchanged', () => {
  const page = { w: 1620, h: 2880, lines: [{ text: 'mail me at a@b.com', words: [{ t: 'a@b.com', x: 150, y: 300, w: 300, h: 45 }] }] };
  const back = unscalePage(page, 1.5, { w: 1080, h: 1920 });
  assert.deepEqual(back.lines[0].words[0], { t: 'a@b.com', x: 100, y: 200, w: 200, h: 30 });
  assert.equal(back.w, 1080);
  assert.equal(page.lines[0].words[0].x, 150, 'the input page is not changed');
});

test('scanPages reads a still screen once (and at its refresh), a changed screen again, in video pixels', { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-frames-'));
  try {
    const file = path.join(dir, 'screen.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=540x960:r=30:d=4', '-f', 'lavfi', '-i', 'color=c=blue:s=540x960:r=30:d=2', '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p', file]);
    const calls = [];
    // A fake reader: one word per page, placed as if read on the 1.5× frame.
    const ocr = async (files) => {
      calls.push(files.length);
      for (const f of files) assert.ok(fs.existsSync(f) && /\.jpg$/.test(f));
      return files.map(() => ({ lines: [{ text: 'x@y.com', words: [{ t: 'x@y.com', x: 150, y: 300, w: 300, h: 45 }] }] }));
    };
    let beats = 0;
    const { samples, read } = await scanPages(file, { w: 540, h: 960, seconds: 6, dir, ocr, heartbeat: () => { beats += 1; } });
    assert.equal(samples.length, 12, 'one sample every 0.5 s');
    const readAt = samples.filter((s) => s.page).map((s) => s.t);
    assert.ok(readAt.includes(0) && readAt.includes(3), `the first frame and the 3 s refresh: ${readAt}`);
    assert.ok(readAt.some((t) => t >= 4 && t <= 4.5), `the screen that changed at 4 s: ${readAt}`);
    assert.ok(read <= 5, `a still screen is not read every frame (${read} read)`);
    assert.equal(read, readAt.length);
    assert.deepEqual(samples.find((s) => s.page).page.lines[0].words[0], { t: 'x@y.com', x: 100, y: 200, w: 200, h: 30 });
    assert.ok(beats >= 1);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('screen-scan-')), [], 'no frames left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
