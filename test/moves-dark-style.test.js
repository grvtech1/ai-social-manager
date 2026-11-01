// Test: every move listed in the 207-LOOK dark-tech preview renders in 'dark'
// without throwing, and the panel area is dark (luma < 0.12).
//
// Run:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test \
//     --test-concurrency=1 test/moves-dark-style.test.js

import test from 'node:test';
import assert from 'node:assert/strict';

import { cardStyle }     from '../src/media/card-style.js';
import { styleTokens }   from '../src/moves/shared/motion.js';
import { move as countUp }      from '../src/moves/lib/count-up.js';
import { move as checklist }    from '../src/moves/lib/checklist.js';
import { move as infoCard }     from '../src/moves/lib/info-card.js';
import { move as progressChip } from '../src/moves/lib/progress-chip.js';
import { move as kineticWord }  from '../src/moves/lib/kinetic-word.js';
import { move as dotGrid }      from '../src/moves/lib/dot-grid.js';
import { Resvg }         from '@resvg/resvg-js';

// ── Helpers ───────────────────────────────────────────────────────────────────

const cs     = cardStyle('dark');
const tokens = styleTokens(cs);

/** Render an SVG string to a pixel array (RGBA Uint8Array). */
function renderPixels(svg) {
  const resvg = new Resvg(svg, {
    font:  { loadSystemFonts: false, fontFiles: [] },
    fitTo: { mode: 'original' },
  });
  return resvg.render().pixels; // Uint8Array RGBA
}

/** Average luma of the first 50×50 px rectangle starting at (x, y) in an
 *  RGBA pixel buffer of the given total width. */
function sampleLuma(pixels, imgW, x, y, sW = 50, sH = 50) {
  let total = 0;
  let count = 0;
  for (let row = y; row < y + sH; row++) {
    for (let col = x; col < x + sW; col++) {
      const i = (row * imgW + col) * 4;
      const r = pixels[i] / 255;
      const g = pixels[i + 1] / 255;
      const b = pixels[i + 2] / 255;
      // Relative luminance (WCAG)
      const toLinear = (c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      total += 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
      count++;
    }
  }
  return total / count;
}

// ── count-up ──────────────────────────────────────────────────────────────────
test('count-up renders in dark without throwing', () => {
  const svg = countUp.frame(0.5, 2.0, { from: 0, to: 36269, unit: 'GPUs' }, tokens);
  assert.ok(typeof svg === 'string' && svg.length > 0, 'must return an SVG string');
  assert.ok(svg.startsWith('<svg'), 'must start with <svg>');
});

test('count-up panel is dark (luma < 0.12)', () => {
  const svg = countUp.frame(0.5, 2.0, { from: 0, to: 36269, unit: 'GPUs' }, tokens);
  const pixels = renderPixels(svg);
  // Card fill is the entire SVG background — sample near the centre bottom
  const luma = sampleLuma(pixels, 420, 5, 5);
  assert.ok(luma < 0.12, `panel luma should be < 0.12, got ${luma.toFixed(4)}`);
});

// ── checklist ─────────────────────────────────────────────────────────────────
test('checklist renders in dark without throwing', () => {
  const svg = checklist.frame(1.2, 4.0,
    { items: ['Real projects', 'Production scale', 'AI integration'] }, tokens);
  assert.ok(typeof svg === 'string' && svg.length > 0);
  assert.ok(svg.startsWith('<svg'));
});

test('checklist panel is dark (luma < 0.12)', () => {
  const svg = checklist.frame(1.2, 4.0,
    { items: ['Real projects', 'Production scale', 'AI integration'] }, tokens);
  const pixels = renderPixels(svg);
  const luma = sampleLuma(pixels, 680, 5, 5);
  assert.ok(luma < 0.12, `panel luma should be < 0.12, got ${luma.toFixed(4)}`);
});

// ── info-card ─────────────────────────────────────────────────────────────────
test('info-card renders in dark without throwing', () => {
  const svg = infoCard.frame(0.6, 3.0,
    { headline: 'GitHub Copilot', bullets: ['AI pair programmer', '35% faster'] }, tokens);
  assert.ok(typeof svg === 'string' && svg.length > 0);
  assert.ok(svg.startsWith('<svg'));
});

test('info-card panel is dark (luma < 0.12)', () => {
  const svg = infoCard.frame(0.6, 3.0,
    { headline: 'GitHub Copilot', bullets: ['AI pair programmer', '35% faster'] }, tokens);
  const pixels = renderPixels(svg);
  const luma = sampleLuma(pixels, 900, 5, 5);
  assert.ok(luma < 0.12, `panel luma should be < 0.12, got ${luma.toFixed(4)}`);
});

// ── progress-chip ─────────────────────────────────────────────────────────────
test('progress-chip renders in dark without throwing', () => {
  const svg = progressChip.frame(0.5, 2.0, { current: 2, total: 5, label: '' }, tokens);
  assert.ok(typeof svg === 'string' && svg.length > 0);
  assert.ok(svg.startsWith('<svg'));
});

test('progress-chip chip is lime (accent) — not a dark panel', () => {
  // progress-chip uses accent as the card fill for non-neo styles (by design).
  // Verify it renders as a bright element (luma > 0.3) — this is the lime pill.
  const svg = progressChip.frame(0.5, 2.0, { current: 2, total: 5, label: '' }, tokens);
  const pixels = renderPixels(svg);
  // The chip occupies the centre of the SVG (+BURST_MARGIN padding)
  // Sample near the centre of the 400×208 canvas (BURST_MARGIN=60 on each side)
  const luma = sampleLuma(pixels, 400, 165, 85, 70, 40);
  assert.ok(luma > 0.3, `chip centre should be bright lime, got luma ${luma.toFixed(4)}`);
});

// ── kinetic-word ──────────────────────────────────────────────────────────────
test('kinetic-word renders in dark without throwing', () => {
  const params = {
    words:     [{ text: '36,269', isAccent: true }, { text: 'GPUs', isAccent: false }],
    wordTimes: [{ start: 0.0, duration: 0.5 }, { start: 0.6, duration: 0.5 }],
  };
  const svg = kineticWord.frame(0.2, 2.0, params, tokens);
  assert.ok(typeof svg === 'string' && svg.length > 0);
  assert.ok(svg.startsWith('<svg'));
});

test('kinetic-word uses style accent for accent words (no second colour)', () => {
  // When tokens are passed, accent word fill must equal tokens.accent (#C8F04A for dark).
  const params = {
    words:     [{ text: '36,269', isAccent: true }],
    wordTimes: [{ start: 0.0, duration: 1.0 }],
  };
  const svg = kineticWord.frame(0.3, 2.0, params, tokens);
  // The accent colour should appear in the SVG fill attribute, not the hardcoded orange.
  assert.ok(svg.includes(tokens.accent), 'accent word must use tokens.accent (#C8F04A)');
  assert.ok(!svg.includes('#FF6B2B'), 'hardcoded orange must not appear when tokens provided');
});

test('kinetic-word keeps the approved orange key words in the other styles', () => {
  const params = {
    words:     [{ text: '36,269', isAccent: true }],
    wordTimes: [{ start: 0.0, duration: 1.0 }],
  };
  for (const id of ['blue', 'pink', 'neo']) {
    const svg = kineticWord.frame(0.3, 2.0, params, styleTokens(cardStyle(id)));
    assert.ok(svg.includes('#FF6B2B'), `${id}: key word must stay orange`);
  }
});

test('kinetic-word background is dark (luma < 0.05)', () => {
  const params = {
    words:     [{ text: '36,269', isAccent: true }, { text: 'GPUs', isAccent: false }],
    wordTimes: [{ start: 0.0, duration: 0.5 }, { start: 0.6, duration: 0.5 }],
  };
  const svg = kineticWord.frame(0.2, 2.0, params, tokens);
  const pixels = renderPixels(svg);
  // Sample far from the word (bottom-left corner)
  const luma = sampleLuma(pixels, 1080, 5, 1000);
  assert.ok(luma < 0.05, `background luma should be < 0.05, got ${luma.toFixed(4)}`);
});

// ── dot-grid ──────────────────────────────────────────────────────────────────
test('dot-grid renders in dark without throwing', () => {
  const svg = dotGrid.frame(1.5, 3.0, { value: 36, label: 'Countries' }, tokens);
  assert.ok(typeof svg === 'string' && svg.length > 0);
  assert.ok(svg.startsWith('<svg'));
});

test('dot-grid panel is dark (luma < 0.12)', () => {
  const svg = dotGrid.frame(1.5, 3.0, { value: 36, label: 'Countries' }, tokens);
  const pixels = renderPixels(svg);
  const luma = sampleLuma(pixels, 860, 5, 5);
  assert.ok(luma < 0.12, `panel luma should be < 0.12, got ${luma.toFixed(4)}`);
});
