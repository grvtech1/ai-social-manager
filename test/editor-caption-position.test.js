import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultSettings } from '../src/core/settings.js';
import { buildAss, captionPlacement, captionFontSize, cueFitter, CAPTION_OUTLINE, CAPTION_SHADOW, CAPTION_SPACING } from '../src/media/captions.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';
import { measure } from '../src/media/fonts.js';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';

const FRAME = { w: 858, captionBottom: 1450 };
const CUE = { start: 0, end: 3, text: 'Clear' };
const builds = [buildAss, buildKineticAss];
function settings(position) {
  const out = defaultSettings();
  out.production.captions.fontSize = 60;
  out.production.captions.popScale = false;
  out.production.captions.kinetic = { ...out.production.captions.kinetic, variant: 'word', previewNext: false };
  if (position) out.production.captions.position = position;
  return out;
}
const events = ass => ass.split('\n').filter(line => line.startsWith('Dialogue:'));
function pos(event) {
  const match = event.match(/\\pos\(([\d.]+),([\d.]+)\)/);
  assert.ok(match, 'the ASS event has a concrete output position');
  return { x: Number(match[1]), y: Number(match[2]) };
}
function sizeOf(ass, event) {
  const override = event.match(/\\fs([\d.]+)/);
  if (override) return Number(override[1]);
  const styleName = event.split(',')[3];
  return Number(ass.split('\n').find(line => line.startsWith(`Style: ${styleName},`)).split(',')[2]);
}

test('canvas x is output centre and y is output bottom for both ASS builders', () => {
  for (const build of builds) {
    const s = settings({ x: 0.65, y: 0.65, scale: 1 });
    const { ass, issues } = build([CUE], { settings: s, frame: FRAME });
    assert.equal(issues.length, 0);
    assert.deepEqual(pos(events(ass)[0]), { x: 702, y: 1248 });
    assert.ok(!build([CUE], { settings: settings(), frame: FRAME }).ass.includes('\\pos('), 'the legacy named band opts out of canvas coordinates');
  }
});

test('font scale changes the rendered size before wrapping and fit checks', () => {
  for (const build of builds) {
    const normal = build([CUE], { settings: settings({ x: 0.5, y: 0.65, scale: 1 }), frame: FRAME });
    const larger = build([CUE], { settings: settings({ x: 0.5, y: 0.65, scale: 1.5 }), frame: FRAME });
    assert.equal(sizeOf(larger.ass, events(larger.ass)[0]), Math.round(sizeOf(normal.ass, events(normal.ass)[0]) * 1.5));
  }
  const small = settings({ x: 0.5, y: 0.65, scale: 0.5 });
  const large = settings({ x: 0.5, y: 0.65, scale: 1.5 });
  const text = 'Machine';
  const smallWidth = measure(text, captionFontSize(small), 800);
  const largeWidth = measure(text, captionFontSize(large), 800);
  const tight = { ...FRAME, w: (smallWidth + largeWidth) / (2 * 0.97) };
  assert.equal(cueFitter(small, tight, 1)(text), true);
  assert.equal(cueFitter(large, tight, 1)(text), false, 'scaled glyphs, not the unscaled size, drive fitting');
  const overflow = buildAss([{ ...CUE, text }], { settings: large, frame: tight });
  assert.ok(overflow.issues.some(issue => /fit|safe area/.test(issue.reason)));
});

test('the actual rendered text width stays inside asymmetric safe edges', () => {
  for (const build of builds) for (const x of [0, 1]) {
    const s = settings({ x, y: 0.65, scale: 1.5 });
    const { ass } = build([CUE], { settings: s, frame: FRAME });
    const event = events(ass)[0];
    const location = pos(event);
    const size = sizeOf(ass, event);
    const width = measure(CUE.text, size, 800) + (CUE.text.length - 1) * CAPTION_SPACING;
    const edge = CAPTION_OUTLINE + CAPTION_SHADOW;
    assert.ok(location.x - width / 2 - edge >= s.production.safeArea.left - 0.1);
    assert.ok(location.x + width / 2 + edge <= 1080 - s.production.safeArea.right + 0.1);
  }
});

test('dragging into the face or platform area clamps the complete block below the measured neck', () => {
  for (const build of builds) for (const y of [0, 1]) {
    const s = settings({ x: 0.5, y, scale: 1 });
    const frame = { ...FRAME, faceBottom: 1200 };
    const { ass } = build([CUE], { settings: s, frame });
    const event = events(ass)[0];
    const location = pos(event);
    const size = sizeOf(ass, event);
    const top = location.y - Math.ceil(size * 1.3 + CAPTION_OUTLINE * 2 + CAPTION_SHADOW);
    assert.ok(top >= frame.faceBottom + 28 - 0.1);
    assert.ok(location.y <= 1920 - s.production.safeArea.bottom);
    const fallback = build([CUE], { settings: s, frame: { ...FRAME, faceBottom: 1600 } });
    assert.ok(fallback.headerHeight > 0, 'an unreadable lower band reserves a header instead of failing');
    assert.ok(fallback.fallbacks.every(item => item.mode === 'header' && item.bottom < fallback.headerHeight));
  }
});

test('explicit multiline captions share the canvas position and preserve every manual break', () => {
  for (const build of builds) {
    const s = settings({ x: 0.6, y: 0.65, scale: 1.25 });
    const { ass, issues } = build([{ ...CUE, text: 'First line\nNext line' }], { settings: s, frame: FRAME });
    assert.equal(issues.length, 0);
    for (const event of events(ass)) {
      assert.deepEqual(pos(event), { x: 648, y: 1248 });
      assert.equal(sizeOf(ass, event), 75);
      assert.ok(event.includes('\\N'));
    }
  }
});

test('split-scene seam placement wins over global vertical canvas movement', () => {
  const s = settings({ x: 0.6, y: 0.1, scale: 1 });
  for (const build of builds) {
    const { ass } = build([{ ...CUE, marginV: 750 }], { settings: s, frame: FRAME });
    assert.deepEqual(pos(events(ass)[0]), { x: 648, y: 1170 });
    const fallback = build([{ ...CUE, marginV: 750, faceBottom: 1140 }], { settings: s, frame: FRAME });
    assert.ok(fallback.headerHeight > 0, 'an unsafe seam reserves a global header rather than moving over the face');
  }
});

test('malformed canvas values and an unreadably small scaled font fail before rendering', () => {
  for (const position of [{ x: NaN, y: 0.6, scale: 1 }, { x: -1, y: 0.6, scale: 1 }, { x: 0.5, y: 0.6, scale: 2 }]) {
    for (const build of builds) assert.throws(() => build([CUE], { settings: settings(position), frame: FRAME }), /Caption position/);
  }
  const s = settings({ x: 0.5, y: 0.6, scale: 0.5 });
  s.production.captions.fontSize = 24;
  assert.throws(() => buildAss([CUE], { settings: s, frame: FRAME }), /smaller than 24/);
});

test('libass burns both styles at their requested output position, including after kinetic resets', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-caption-position-'));
  try {
    fs.mkdirSync(path.join(dir, 'fonts'));
    for (const name of fs.readdirSync(paths.fonts).filter(name => name.endsWith('.ttf'))) fs.copyFileSync(path.join(paths.fonts, name), path.join(dir, 'fonts', name));
    for (const [i, build] of builds.entries()) {
      const s = settings({ x: 0.65, y: 0.6, scale: 1.25 });
      const { ass } = build([{ ...CUE, text: 'Clear words' }], { settings: s, frame: FRAME });
      fs.writeFileSync(path.join(dir, 'caption.ass'), ass);
      await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=1:d=1', '-vf', 'subtitles=filename=caption.ass:fontsdir=fonts,format=gray', '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', `${i}.gray`], { cwd: dir, timeoutMs: 20000 });
      const pixels = fs.readFileSync(path.join(dir, `${i}.gray`));
      let left = 1080, right = -1, top = 1920, bottom = -1;
      for (let y = 0; y < 1920; y += 1) for (let x = 0; x < 1080; x += 1) if (pixels[y * 1080 + x] > 100) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
      assert.ok(right > left && bottom > top, 'the test reads actual caption pixels');
      assert.ok(Math.abs((left + right) / 2 - 702) < 18, `style ${i}: visible text centre ${(left + right) / 2} follows x`);
      assert.ok(bottom <= 1152 && bottom >= 1100, `style ${i}: visible bottom ${bottom} follows y`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
