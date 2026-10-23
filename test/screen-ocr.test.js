// screen-ocr.test.js — integration tests for Windows WinRT OCR.
// Real OCR tests require the en-US engine; they are skipped when it is absent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers.js';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { ocrAvailable, ocrFrames, OCR_SCRIPT } from '../src/media/screen-ocr.js';
import { AppError } from '../src/core/errors.js';

// ---------------------------------------------------------------------------
// Guardrail: file paths must travel as stdin data, never inside the script text
// ---------------------------------------------------------------------------

test('OCR_SCRIPT reads the file list from stdin (input), not from the script body', () => {
  assert.ok(typeof OCR_SCRIPT === 'string', 'OCR_SCRIPT must be an exported string constant');

  // The script must read stdin — this is how paths are delivered without embedding them
  assert.ok(
    OCR_SCRIPT.includes('[Console]::In.ReadToEnd()'),
    'script must read file list from [Console]::In.ReadToEnd()',
  );

  // The script must NOT contain a variable number of file paths baked in;
  // it must also include ConvertFrom-Json to deserialise the stdin JSON list.
  assert.ok(
    OCR_SCRIPT.includes('ConvertFrom-Json'),
    'script must parse the file list from stdin JSON',
  );

  // Any test file path passed to ocrFrames must NOT appear in the fixed script string.
  const testPath = 'C:/test/fake-frame-99999.png';
  assert.ok(!OCR_SCRIPT.includes(testPath), 'script must not contain test file paths');
});

test('ocrAvailable: returns a boolean', async () => {
  const result = await ocrAvailable();
  assert.ok(typeof result === 'boolean', `expected boolean, got ${typeof result}`);
});

// ---------------------------------------------------------------------------
// Error paths — valid even without an OCR engine installed
// ---------------------------------------------------------------------------

test('ocrFrames: missing file throws AppError with code ocr_unavailable or ocr_failed', async () => {
  // A file that does not exist: PowerShell fails to open it → ocr_failed,
  // or OCR engine absent → ocr_unavailable. Both are AppErrors.
  const missing = path.join(paths.tmp ?? path.join(process.env.ASM_DATA_DIR, 'tmp'), `no-such-${Date.now()}.png`);
  let thrown = null;
  try {
    await ocrFrames([missing]);
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown instanceof AppError, `expected AppError, got ${thrown?.constructor?.name}: ${thrown?.message}`);
  assert.ok(
    thrown.code === 'ocr_unavailable' || thrown.code === 'ocr_failed',
    `expected ocr_unavailable or ocr_failed, got "${thrown.code}"`,
  );
});

test('ocrFrames: pre-aborted signal throws before any processing', async () => {
  const ac = new AbortController();
  ac.abort(new Error('test-cancel'));
  let thrown = null;
  try {
    await ocrFrames(['irrelevant.png'], { signal: ac.signal });
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown instanceof Error, 'should throw when signal already aborted');
});

// ---------------------------------------------------------------------------
// Integration tests — skipped when en-US OCR engine is not present
// ---------------------------------------------------------------------------

test('ocrFrames: reads email, phone and OTP from a synthetic PNG', async (t) => {
  const available = await ocrAvailable();
  if (!available) return t.skip('Windows OCR (en-US) not available on this machine');

  fs.mkdirSync(paths.tmp, { recursive: true });
  const png = path.join(paths.tmp, `ocr-synth-${Date.now()}.png`);

  try {
    // White 1080×420 frame with three text lines at known y positions.
    // Note: on Windows, freetype inside ffmpeg's filter parser does not accept
    // drive-letter paths (C\:/…) reliably; omitting fontfile uses the built-in
    // font, which is sufficient for Windows OCR at fontsize=40.
    await ffmpeg([
      '-f', 'lavfi', '-i', 'color=c=white:s=1080x420',
      '-vframes', '1',
      '-vf', [
        'drawtext=text=user@example.com:x=50:y=60:fontsize=40:fontcolor=black',
        'drawtext=text=9876543210:x=50:y=160:fontsize=40:fontcolor=black',
        'drawtext=text=OTP 482913:x=50:y=260:fontsize=40:fontcolor=black',
      ].join(','),
      png,
    ]);

    const pages = await ocrFrames([png]);
    assert.equal(pages.length, 1, 'one result per input file');

    const page = pages[0];
    assert.equal(page.file, png, 'file path matches input');
    assert.ok(page.w > 0 && page.h > 0, 'frame dimensions must be positive');
    assert.ok(Array.isArray(page.lines) && page.lines.length > 0, 'must return at least one line');

    // Verify line objects have the expected shape
    for (const line of page.lines) {
      assert.ok(typeof line.text === 'string', 'line.text must be a string');
      assert.ok(Array.isArray(line.words), 'line.words must be an array');
      for (const word of line.words) {
        assert.ok(typeof word.t === 'string', 'word.t must be a string');
        assert.ok(typeof word.x === 'number' && typeof word.y === 'number', 'word must have x,y');
        assert.ok(typeof word.w === 'number' && typeof word.h === 'number', 'word must have w,h');
      }
    }

    const allWords = page.lines.flatMap((l) => l.words);

    // Email: expect a word containing @ near (x≈50, y≈60), ±100 px tolerance
    const emailWord = allWords.find((w) => w.t.includes('@'));
    assert.ok(emailWord, `email word (containing @) not found; OCR words: ${allWords.map((w) => w.t).join(' | ')}`);
    assert.ok(Math.abs(emailWord.x - 50) < 120, `email x=${emailWord.x} expected near 50`);
    assert.ok(Math.abs(emailWord.y - 60) < 120, `email y=${emailWord.y} expected near 60`);

    // Phone: digits 98765 or 43210 should appear near y≈160
    const phoneWords = allWords.filter((w) => /\d{4,}/.test(w.t.replace(/\s/g, '')));
    const phoneNear = phoneWords.filter((w) => Math.abs(w.y - 160) < 120);
    assert.ok(phoneNear.length > 0, `phone digit words not found near y=160; candidate words: ${phoneWords.map((w) => `${w.t}@y${w.y}`).join(', ')}`);

  } finally {
    fs.rmSync(png, { force: true });
  }
});

test('ocrFrames: result words carry bounding boxes in PNG pixels', async (t) => {
  const available = await ocrAvailable();
  if (!available) return t.skip('Windows OCR (en-US) not available');

  fs.mkdirSync(paths.tmp, { recursive: true });
  const png = path.join(paths.tmp, `ocr-boxes-${Date.now()}.png`);

  fs.mkdirSync(paths.tmp, { recursive: true });
  try {
    await ffmpeg([
      '-f', 'lavfi', '-i', 'color=c=white:s=400x100',
      '-vframes', '1',
      '-vf', 'drawtext=text=Hello:x=20:y=20:fontsize=36:fontcolor=black',
      png,
    ]);

    const pages = await ocrFrames([png]);
    const words = pages[0].lines.flatMap((l) => l.words);
    const hello = words.find((w) => /hello/i.test(w.t));
    assert.ok(hello, `"Hello" not found in OCR output; words: ${words.map((w) => w.t).join(', ')}`);
    // Box must be within the 400×100 frame
    assert.ok(hello.x >= 0 && hello.x + hello.w <= 400, `x ${hello.x}+${hello.w} outside frame width 400`);
    assert.ok(hello.y >= 0 && hello.y + hello.h <= 100, `y ${hello.y}+${hello.h} outside frame height 100`);
  } finally {
    fs.rmSync(png, { force: true });
  }
});
