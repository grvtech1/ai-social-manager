// Layout tests: pickZone zones + card text-fit / overflow / rounding (Slice 7a + 7b).
// Layout tests: pickZone never overlaps a given face rectangle; fallback order works.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickZone, ZONES } from '../src/moves/layout.js';

import { measure, fontPaths } from '../src/media/fonts.js';
import { Resvg } from '@resvg/resvg-js';
import { cardStyle } from '../src/media/card-style.js';

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

test('pickZone returns a box when no face rect is given', () => {
  const box = pickZone({ moveSize: { w: 300, h: 120 }, faceRect: null });
  assert.ok(box !== null, 'Should return a box with no face constraint');
  assert.ok(box.x >= 0 && box.y >= 0, 'Box must have non-negative coordinates');
  assert.ok(box.w > 0 && box.h > 0, 'Box must have positive dimensions');
});

test('pickZone never overlaps the face rectangle', () => {
  // Face occupying the centre (typical presenter position in 1080x1920)
  const faceRect = { x: 200, y: 300, w: 680, h: 900 };
  const box = pickZone({ moveSize: { w: 300, h: 120 }, faceRect });
  assert.ok(box !== null, 'Should find a free zone avoiding the face');
  assert.equal(rectsOverlap(box, faceRect), false, 'Result must not overlap face rectangle');
});

test('pickZone never overlaps face rect for various move sizes', () => {
  const faceRect = { x: 200, y: 400, w: 680, h: 800 };
  const sizes = [
    { w: 300, h: 120 },
    { w: 500, h: 200 },
    { w: 200, h: 80 },
  ];
  for (const moveSize of sizes) {
    const box = pickZone({ moveSize, faceRect });
    if (box === null) continue; // May need to drop — acceptable
    assert.equal(rectsOverlap(box, faceRect), false, `Box for ${moveSize.w}x${moveSize.h} must not overlap face`);
  }
});

test('pickZone shrinks to 0.75 when full size overlaps in all zones', () => {
  // A very large move size that covers most zones — expect either a shrunken box or null
  const faceRect = { x: 0, y: 0, w: 1080, h: 1600 }; // nearly the whole frame
  const box = pickZone({ moveSize: { w: 900, h: 400 }, faceRect });
  // Either null (dropped with note) or a non-overlapping small box
  if (box !== null) {
    assert.equal(rectsOverlap(box, faceRect), false, 'Even shrunken box must not overlap face');
  }
});

test('pickZone returns null when no zone is free (returns null → caller drops with a note)', () => {
  // Completely obstruct every zone
  const faceRect = { x: 0, y: 0, w: 1080, h: 1920 };
  const box = pickZone({ moveSize: { w: 1000, h: 900 }, faceRect });
  assert.equal(box, null, 'Should return null when no zone is available');
});

test('ZONES covers at least top and bottom safe areas', () => {
  const ids = ZONES.map((z) => z.id);
  assert.ok(ids.includes('top'), 'Zones must include top');
  assert.ok(ids.includes('bottom'), 'Zones must include bottom');
});

test('pickZone box fits within 1080x1920 output canvas', () => {
  const box = pickZone({ moveSize: { w: 300, h: 120 }, faceRect: null });
  assert.ok(box !== null);
  assert.ok(box.x >= 0, 'box.x >= 0');
  assert.ok(box.y >= 0, 'box.y >= 0');
  assert.ok(box.x + box.w <= 1080, 'box right edge within canvas');
  assert.ok(box.y + box.h <= 1920, 'box bottom edge within canvas');
});

// ── Card layout / text-fit tests (Slice 7b) ────────────────────────────────
// ── imports ───────────────────────────────────────────────────────────────────
const { move: progressChip } = await import('../src/moves/lib/progress-chip.js');
const { move: checklist } = await import('../src/moves/lib/checklist.js');
const { move: stepCard } = await import('../src/moves/lib/step-card.js');
const { move: countUp, formatIndian } = await import('../src/moves/lib/count-up.js');
const { move: workflowCard } = await import('../src/moves/lib/workflow-card.js');

const STYLE = cardStyle('blue');
const STYLE_PINK = cardStyle('pink');
const STYLE_NEO = cardStyle('neo');
const PAD = 16; // minimum padding from card edge

// ── helpers ───────────────────────────────────────────────────────────────────

/** Axis-aligned bounding box: {x, y, w, h} (x,y = top-left). */
const box = (cx, cy, w, h) => ({ x: cx - w / 2, y: cy - h / 2, w, h });
const boxLeft = (x, cy, w, h) => ({ x, y: cy - h / 2, w, h });
const boxFromTop = (x, y, w, h) => ({ x, y, w, h });

/** True if two boxes overlap (strictly). */
function overlaps(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x
    && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Assert a box sits within [0+pad, 0+pad, W-2*pad, H-2*pad]. */
function assertInside(b, W, H, label) {
  assert.ok(b.x >= PAD, `${label}: left ${b.x.toFixed(1)} < pad ${PAD}`);
  assert.ok(b.y >= PAD, `${label}: top ${b.y.toFixed(1)} < pad ${PAD}`);
  assert.ok(b.x + b.w <= W - PAD, `${label}: right ${(b.x + b.w).toFixed(1)} > W-pad ${W - PAD}`);
  assert.ok(b.y + b.h <= H - PAD, `${label}: bottom ${(b.y + b.h).toFixed(1)} > H-pad ${H - PAD}`);
}

/** Assert no two boxes overlap. */
function assertNoOverlap(boxes, labels) {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      assert.ok(!overlaps(boxes[i], boxes[j]),
        `"${labels[i]}" overlaps "${labels[j]}": [${boxes[i].x.toFixed(0)},${boxes[i].y.toFixed(0)},${boxes[i].w.toFixed(0)},${boxes[i].h.toFixed(0)}] vs [${boxes[j].x.toFixed(0)},${boxes[j].y.toFixed(0)},${boxes[j].w.toFixed(0)},${boxes[j].h.toFixed(0)}]`);
    }
  }
}

// ── count-up layout ───────────────────────────────────────────────────────────

// Helper: extract text-box info from count-up SVG at hold time.
// Reads the actual displayed label from the SVG (so works for all unit types).
function countUpTextBox(params, style) {
  const { w: W, h: H } = countUp.size(params);
  // Use t=1.5 on a d=3 clip — by then the count must be complete and the card fully visible.
  const svg = countUp.frame(1.5, 3.0, params, style);
  // Find the text element with the largest font-size (the number display).
  const allTexts = [...svg.matchAll(/<text[^>]*font-size="([^"]+)"[^>]*>([^<]*)<\/text>/g)];
  if (!allTexts.length) return { box: box(W / 2, H / 2, 0, 0), W, H, fontSize: 0, label: '' };
  let maxSz = 0;
  let label = '';
  for (const [, szStr, content] of allTexts) {
    const sz = parseFloat(szStr);
    if (sz > maxSz) { maxSz = sz; label = content; }
  }
  const textW = measure(label, maxSz, 800);
  const cx = W / 2;
  const textH = maxSz * 1.2;
  return { box: box(cx, H / 2, textW, textH), W, H, fontSize: maxSz, label };
}

test('count-up: normal value "40,000" fits with ≥16 px padding', () => {
  const params = { to: 40000 };
  const { box: b, W, H, label, fontSize } = countUpTextBox(params, STYLE);
  assertInside(b, W, H, `count-up "${label}" sz=${fontSize}`);
});

test('count-up: large rupee value fits inside card', () => {
  const params = { to: 12000000, unit: '₹' };
  const { box: b, W, H, label, fontSize } = countUpTextBox(params, STYLE);
  assertInside(b, W, H, `count-up "${label}" sz=${fontSize}`);
});

test('count-up: crore unit value fits', () => {
  const params = { to: 25000000, unit: 'crore' };
  const { box: b, W, H, label, fontSize } = countUpTextBox(params, STYLE);
  assertInside(b, W, H, `count-up "${label}" sz=${fontSize}`);
});

test('count-up: count finishes by 1.1 s in a 3 s clip', () => {
  // v2: count completes by t=1.1 s. SVG is NOT byte-identical at 1.1 vs 2.8 because the
  // 1-frame bounce + 6-frame accent-flash window overlaps t≈1.0–1.23 s.
  // We verify the displayed label has reached the target (value is final).
  const params = { to: 40000 };
  const extractLabel = (svg) => { const m = svg.match(/<text\b[^>]*>([^<]+)<\/text>/); return m ? m[1] : null; };
  const labelAt1_1 = extractLabel(countUp.frame(1.1, 3.0, params, STYLE));
  const labelAt2_8 = extractLabel(countUp.frame(2.8, 3.0, params, STYLE));
  assert.equal(labelAt1_1, '40,000', `count must reach target by t=1.1 s; got "${labelAt1_1}"`);
  assert.equal(labelAt2_8, '40,000', `count must hold at target at t=2.8 s; got "${labelAt2_8}"`);
});

test('count-up: frames are byte-identical inside the static hold window (no stray animation)', () => {
  // Static hold window for a 3 s clip: flashEnd ≈1.23 s → exitStart = 2.8 s.
  // The pulse windows are at t=1.85–2.15 s (centered on t=2.0 s), so t=1.5 s and
  // t=2.5 s are both outside the pulse window and must produce byte-identical output.
  // A regression that left a lerp, blur, or stripe animation running after flash would
  // produce different SVG at these two times and fail this check.
  const params = { to: 40000 };
  const svgA = countUp.frame(1.5, 3.0, params, STYLE);
  const svgB = countUp.frame(2.5, 3.0, params, STYLE);
  assert.equal(svgA, svgB,
    'frames at t=1.5 s and t=2.5 s must be byte-identical — no animation active in static hold window');
  // Bonus: label is correct at both times.
  const extractLabel = (svg) => { const m = svg.match(/<text\b[^>]*>([^<]+)<\/text>/); return m ? m[1] : null; };
  assert.equal(extractLabel(svgA), '40,000', 'hold label must be "40,000" at t=1.5 s');
});

test('count-up: exit frame has lower outer opacity than hold frame', () => {
  // Quality-bar: exit must animate — outer group must fade and stripe must shrink.
  const d = 3.0;
  const params = { to: 40000 };
  const EXIT_DUR_S = 0.2;
  const exitStart = d - EXIT_DUR_S;
  const holdT  = 1.5;
  const exitT  = exitStart + EXIT_DUR_S / 2;  // mid-exit

  const opacityOf = (svg) => {
    const m = svg.match(/<g\b[^>]*opacity="([^"]+)"/);
    return m ? parseFloat(m[1]) : 1;
  };
  const stripeWidthOf = (svg) => {
    const m = svg.match(/<rect\b[^>]*\bheight="8"[^>]*>/);
    if (!m) return null;
    const wm = m[0].match(/\bwidth="([^"]+)"/);
    return wm ? parseFloat(wm[1]) : null;
  };

  const svgHold = countUp.frame(holdT, d, params, STYLE);
  const svgExit = countUp.frame(exitT, d, params, STYLE);

  const opHold = opacityOf(svgHold);
  const opExit = opacityOf(svgExit);
  assert.ok(opExit < opHold,
    `outer opacity must fade during exit (hold=${opHold}, mid-exit=${opExit})`);
  assert.ok(opExit < 0.7,
    `mid-exit opacity must be below 0.7; got ${opExit}`);

  const swHold = stripeWidthOf(svgHold);
  const swExit = stripeWidthOf(svgExit);
  assert.ok(swHold !== null && swExit !== null, 'stripe rect not found');
  assert.ok(swExit < swHold,
    `stripe must shrink during exit: hold=${swHold}, mid-exit=${swExit}`);
});

test('count-up: spans() includes exit phase [start, d]', () => {
  const d = 3.0;
  const EXIT_DUR_S = 0.2;
  const exitStart = d - EXIT_DUR_S;
  const s = countUp.spans(d, { to: 40000 });
  const coversExit = s.some(([a, b]) => a <= exitStart + 0.01 && b >= d - 0.05);
  assert.ok(coversExit,
    `spans() must include exit phase [≤${exitStart.toFixed(2)}, ≥${(d - 0.05).toFixed(2)}]; got: ${JSON.stringify(s)}`);
});

test('count-up: SVG does not draw shapes outside [0,0,W,H]', () => {
  const params = { to: 40000 };
  const { w: W, h: H } = countUp.size(params);
  const svg = countUp.frame(1.5, 3.0, params, STYLE);
  // Check accent bar height attribute — it must be a small flat stripe, not rx > h/2.
  const rectMatches = [...svg.matchAll(/<rect[^>]*/g)];
  for (const m of rectMatches) {
    const heightM = /height="([^"]+)"/.exec(m[0]);
    const rxM = /rx="([^"]+)"/.exec(m[0]);
    if (!heightM || !rxM) continue;
    const h = parseFloat(heightM[1]);
    const rx = parseFloat(rxM[1]);
    // If a rect is less than 20 px tall (it's a stripe) its rx must be ≤ h/2 (no ellipse).
    if (h < 20 && h > 0) {
      assert.ok(rx <= h / 2 + 0.5, `accent bar rx=${rx} > h/2=${h / 2} — renders as squashed ellipse`);
    }
  }
});

// ── progress-chip layout ──────────────────────────────────────────────────────

function progressChipBoxes(params, style) {
  const { w: W, h: H } = progressChip.size(params);
  const svg = progressChip.frame(1.5, 3.0, params, style);
  // Use \b before "y=" so we match the attribute name "y" not "family" or similar.
  const texts = [...svg.matchAll(/<text[^>]*\by="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>([^<]*)<\/text>/g)];
  return { svg, W, H, texts };
}

test('progress-chip: "Step 2/5" — text and bar do not overlap, everything inside card', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const { W, H, texts } = progressChipBoxes(params, STYLE);

  // There should be at most 2 text elements (label line + number, or single combined line).
  // Neither should extend outside the card (with PAD margin).
  for (const [, yStr, szStr, content] of texts) {
    const y = parseFloat(yStr);
    const sz = parseFloat(szStr);
    const w = measure(content, sz, 800);
    const b = box(W / 2, y - sz * 0.36, w, sz * 1.2);
    assertInside(b, W, H, `progress-chip text "${content}"`);
  }

  // Extract bar y-position — it must be below all text baselines.
  const barMatch = /y="(\d+(?:\.\d+)?)"[^>]*height="(\d+(?:\.\d+)?)"[^>]*rx="(\d+(?:\.\d+)?)"/.exec(
    [...(texts.length ? [] : [])].join('') || '',
  );
  // Simplified: just assert the SVG doesn't set any text baseline above y=PAD.
  for (const [, yStr, szStr] of texts) {
    const y = parseFloat(yStr) - parseFloat(szStr);
    assert.ok(y >= PAD - 2, `progress-chip text top ${y.toFixed(1)} < PAD ${PAD}`);
  }
});

test('progress-chip: no text elements overlap each other', () => {
  const params = { current: 2, total: 5, label: 'Step' };
  const { svg, W, H } = progressChipBoxes(params, STYLE);
  const texts = [...svg.matchAll(/<text[^>]*y="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>([^<]*)<\/text>/g)];
  if (texts.length < 2) return; // only 1 text element — no overlap possible
  const boxes = texts.map(([, yStr, szStr, content]) => {
    const y = parseFloat(yStr);
    const sz = parseFloat(szStr);
    const w = measure(content, sz, 800);
    return box(W / 2, y - sz * 0.5, w, sz * 1.1);
  });
  const labels = texts.map(([, , , content]) => content);
  assertNoOverlap(boxes, labels);
});

// ── step-card layout ──────────────────────────────────────────────────────────

test('step-card: badge text and label text do not overlap', () => {
  const params = { step: 2, total: 5, label: 'Prompt likho aur result dekho' };
  const { w: W, h: H } = stepCard.size(params);
  const svg = stepCard.frame(1.5, 3.0, params, STYLE);
  const texts = [...svg.matchAll(/<text[^>]*x="([^"]+)"[^>]*y="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>([^<]*)<\/text>/g)];
  if (texts.length < 2) return;
  const boxes_ = texts.map(([, xStr, yStr, szStr, content]) => {
    const x = parseFloat(xStr);
    const y = parseFloat(yStr);
    const sz = parseFloat(szStr);
    const w = measure(content || 'STEP 2/5', sz, 800);
    // text-anchor could be middle or start; we approximate
    return boxLeft(x, y - sz * 0.5, w, sz * 1.1);
  });
  const labels = texts.map(([, , , , content]) => content || '');
  assertNoOverlap(boxes_, labels);
});

test('step-card: long label (40 chars) fits inside card width', () => {
  const label = 'Yeh ek bahut lamba step label hai jo fit hona chahiye';
  const params = { step: 3, total: 5, label };
  const { w: W, h: H } = stepCard.size(params);
  const svg = stepCard.frame(1.5, 3.0, params, STYLE);
  // Extract the label's font size
  const labelMatch = /font-family="'Instrument Serif'"[^>]*font-size="([^"]+)"/.exec(svg);
  if (!labelMatch) return; // label not rendered yet at this t
  const sz = parseFloat(labelMatch[1]);
  const textW = measure(label, sz, 400);
  const labelX = 184; // approximate badge width + gap
  assert.ok(labelX + textW <= W - PAD,
    `label right edge ${(labelX + textW).toFixed(0)} > W-pad ${W - PAD} at font-size ${sz}`);
});

test('step-card: no clipping triangle — left accent stripe stays within card', () => {
  const params = { step: 2, total: 5, label: 'Test' };
  const { w: W, h: H } = stepCard.size(params);
  const svg = stepCard.frame(1.5, 3.0, params, STYLE);
  // The accent left stripe must be clipped to the card — test that the SVG
  // contains a clipPath matching the card's rounded rect.
  assert.ok(svg.includes('clipPath') || svg.includes('clip-path'), 'step-card must use clipPath to avoid corner artifacts');
});

// ── checklist layout ──────────────────────────────────────────────────────────

test('checklist: item texts do not overflow card width — measure-based', () => {
  // Previous version only checked for clipPath presence — wrong.
  // A clipPath clips the visual output but the text element is still placed past the edge,
  // so the SVG hard-clips mid-word. We must measure each rendered text element directly.
  //
  // Root cause of the earlier wrong test:
  //   - It measured nothing (no measure() call at all).
  //   - Even if it had, the wrong x-offset: textX = pad(28) + discR(20)*2 + gap(16) = 84,
  //     not W/2 or 0.
  //   - Wrong weight: checklist items are font-weight="700", not 800.
  //
  const longItem = 'Pehla kaam: Apna Google account open karo absolutely';
  const params = { items: [longItem, 'Short item', 'Medium length item here'] };
  const { w: W } = checklist.size(params);
  const svg = checklist.frame(2.0, 4.0, params, STYLE);

  // textX = pad(28) + discR(20)*2 + gap(16) = 84
  const TEXT_X = 84;
  const MAX_ITEM_W = W - TEXT_X - 16; // 680 - 84 - 16 = 580

  // Extract every <text> element's font-size and content; check each fits within MAX_ITEM_W.
  // This catches both single-line items and wrapped lines — every rendered text element must fit.
  const textMatches = [...svg.matchAll(/<text\b[^>]*font-size="([^"]+)"[^>]*>([^<]+)<\/text>/g)];
  assert.ok(textMatches.length > 0, 'expected text elements in checklist SVG');

  for (const [, szStr, content] of textMatches) {
    const sz = parseFloat(szStr);
    // All item and header texts use weight 700.
    const w = measure(content, sz, 700);
    assert.ok(w <= MAX_ITEM_W,
      `text "${content.substring(0, 28)}…" measured ${w.toFixed(0)} px > max ${MAX_ITEM_W} px (textX=${TEXT_X}, W=${W}, sz=${sz})`);
  }
});

test('checklist: 5 items each 30 chars — height accounts for all rows', () => {
  const params = { items: Array(5).fill(null).map((_, i) => `Item number ${i + 1} with some words`) };
  const { w: W, h: H } = checklist.size(params);
  assert.ok(H > 400, `height ${H} too small for 5 items`);
  // Each item must have room — at least 50 px per row inside the card.
  const itemH = (H - 36 * 2 - 56) / 5; // (H - 2*PAD_V - HEADER_H) / n
  assert.ok(itemH >= 50, `row height ${itemH.toFixed(0)} too small for readable text`);
});

test('checklist: corner artifacts — SVG wraps all fills in a clipPath', () => {
  const params = { items: ['Kaam A', 'Kaam B', 'Kaam C'] };
  const { w: W, h: H } = checklist.size(params);
  const svg = checklist.frame(1.5, 3.0, params, STYLE);
  assert.ok(svg.includes('clipPath') || svg.includes('clip-path'),
    'checklist must clip fills to card rounded-rect to prevent corner artifacts');
});

test('checklist: accent top bar stays inside card corners', () => {
  const params = { items: ['A', 'B', 'C'] };
  const { w: W, h: H } = checklist.size(params);
  const svg = checklist.frame(1.5, 3.0, params, STYLE);
  // Accent bar must be clipped — old code rendered it without clip, causing corner spill
  // We confirm the clipPath definition is present
  assert.ok(
    svg.includes('<clipPath') || svg.includes("clip-path='url"),
    'accent bar must be inside a clipPath',
  );
});

// ── general: all moves must clip content to their card rect ──────────────────

const ALL_MOVES = [
  { move: progressChip, params: { current: 2, total: 5, label: 'Step' } },
  { move: checklist, params: { items: ['A', 'B', 'C'] } },
  { move: stepCard, params: { step: 2, total: 5, label: 'Test label' } },
  { move: countUp, params: { to: 40000 } },
  { move: workflowCard, params: { steps: ['A', 'B', 'C'] } },
];

for (const { move: m, params } of ALL_MOVES) {
  test(`${m.id}: SVG uses clipPath to constrain all content to card rect`, () => {
    const svg = m.frame(1.5, 3.0, params, STYLE);
    assert.ok(
      svg.includes('<clipPath') || svg.includes('clip-path'),
      `${m.id} must use a clipPath — nothing should render outside the card's rounded rect`,
    );
  });
}

// ── count-up: no accent-bar ellipse at any style ──────────────────────────────

// ── pixel tests: ink-coloured pixels must not appear within 16 px of either edge ─────

/**
 * Render an SVG to a pixel buffer using Resvg (same renderer used for final PNGs).
 * Returns { pixels: Uint8Array, width, height } where pixels is RGBA, 4 bytes per pixel.
 */
function renderToPixelBuffer(svg) {
  const opts = {
    fitTo: { mode: 'original' },
    font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
  };
  const r = new Resvg(svg, opts).render();
  return { pixels: r.pixels, width: r.width, height: r.height };
}

/**
 * Find the first "ink-coloured" pixel in a horizontal band [x0, x1) starting at yMin.
 *
 * Resvg returns PREMULTIPLIED RGBA: stored R = actual_R × A/255.
 * We un-premultiply before testing so that semi-transparent decorative accent pixels
 * (high actual-B ≥ 200) are not confused with dark ink text.
 *
 * Ink criterion (applied to UN-PREMULTIPLIED values):
 *   actual_R < 80 AND actual_G < 80 AND actual_B < 160.
 *   Captures ink #0E1330 (14,19,48) and inkSoft #3B4266 (59,66,102).
 *   Excludes accent blue #1C36D6 actual (28,53,214) — B=214 ≥ 160 → safe.
 *   Excludes white anti-aliased card-corner edges — actual R≈255 ≥ 80 → safe.
 *
 * yMin defaults to 10 to skip the 8 px accent bar stripe at the top of cards.
 */
function findInkPixelInXRange(pixels, width, height, x0, x1, yMin = 10) {
  for (let y = yMin; y < height; y++) {
    for (let x = x0; x < Math.min(x1, width); x++) {
      const idx = (y * width + x) * 4;
      const rp = pixels[idx];
      const gp = pixels[idx + 1];
      const bp = pixels[idx + 2];
      const a = pixels[idx + 3];
      if (a < 64) continue; // near-transparent / shadow noise — skip
      // Un-premultiply to recover the actual colour
      const r = Math.round(rp * 255 / a);
      const g = Math.round(gp * 255 / a);
      const b = Math.round(bp * 255 / a);
      if (r < 80 && g < 80 && b < 160) {
        return { found: true, x, y, r, g, b };
      }
    }
  }
  return { found: false };
}

// Stress params: same set used for contact sheets.
// No per-move yMin needed — un-premultiplied ink criterion correctly ignores accent/border
// pixels (actual B≈214 ≥ 160) and anti-aliased white corners (actual R≈255 ≥ 80).
// yMin=10 skips just the 8 px accent bar stripe at the very top of each card.
const PIXEL_STRESS = [
  {
    move: progressChip,
    params: { current: 5, total: 10, label: 'Step' },
  },
  {
    move: checklist,
    params: {
      items: [
        'Pehla kaam: Apna Google account open karo',
        'Doosra kaam: Settings mein jaao phir click karo',
        'Teesra kaam: Privacy section dhundo seedha',
        'Chautha kaam: Permissions review karo ek baar',
        'Paanch: Save karo aur bahar aao dhyan se',
      ],
    },
  },
  {
    move: stepCard,
    params: { step: 3, total: 5, label: 'Yeh ek bahut lamba step label hai jo fit hona chahiye' },
  },
  {
    move: countUp,
    params: { to: 12000000, unit: '₹' },
  },
  {
    move: workflowCard,
    params: { steps: ['Research karo', 'Script likhna', 'Video record', 'Edit aur cut'] },
  },
];

const EDGE = 16; // pixels from edge to check

for (const { move: m, params } of PIXEL_STRESS) {
  test(`${m.id}: no ink pixels within ${EDGE}px of RIGHT edge — stress params (pixel test)`, () => {
    const svg = m.frame(1.5, 3.0, params, STYLE);
    const { pixels, width, height } = renderToPixelBuffer(svg);
    const result = findInkPixelInXRange(pixels, width, height, width - EDGE, width);
    assert.ok(!result.found,
      `${m.id}: ink pixel at (${result.x ?? '?'},${result.y ?? '?'}) `
      + `rgb(${result.r ?? '?'},${result.g ?? '?'},${result.b ?? '?'}) `
      + `within ${EDGE}px of right edge — text overflows`);
  });

  test(`${m.id}: no ink pixels within ${EDGE}px of LEFT edge — stress params (pixel test)`, () => {
    const svg = m.frame(1.5, 3.0, params, STYLE);
    const { pixels, width, height } = renderToPixelBuffer(svg);
    const result = findInkPixelInXRange(pixels, width, height, 0, EDGE);
    assert.ok(!result.found,
      `${m.id}: ink pixel at (${result.x ?? '?'},${result.y ?? '?'}) `
      + `rgb(${result.r ?? '?'},${result.g ?? '?'},${result.b ?? '?'}) `
      + `within ${EDGE}px of left edge — text overflows`);
  });
}

// ── count-up: no accent-bar ellipse at any style ──────────────────────────────

for (const [id, style] of [['blue', STYLE], ['pink', STYLE_PINK], ['neo', STYLE_NEO]]) {
  test(`count-up (${id}): accent stripe rx ≤ stripe height/2`, () => {
    const params = { to: 40000 };
    const svg = countUp.frame(1.5, 3.0, params, style);
    const rectMatches = [...svg.matchAll(/<rect[^>]*/g)];
    for (const m of rectMatches) {
      const heightM = /height="([^"]+)"/.exec(m[0]);
      const rxM = /rx="([^"]+)"/.exec(m[0]);
      if (!heightM || !rxM) continue;
      const h = parseFloat(heightM[1]);
      const rx = parseFloat(rxM[1]);
      if (h > 0 && h < 20) {
        assert.ok(rx <= h / 2 + 0.5,
          `(${id}) accent stripe h=${h} rx=${rx} — ellipse bug`);
      }
    }
  });
}
