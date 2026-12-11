// tape-label: everything painted (strip, tilt and sway, torn ends, shadow, neo outline) must fit INSIDE the
// move's own SVG box. If it does not, the box edge cuts the strip flat (self-clipping).
// Pixel test: render real frames with resvg and check that no pixel on the four edges of the box is painted.
import test from 'node:test';
import assert from 'node:assert/strict';

const { move } = await import('../src/moves/lib/tape-label.js');
const { styleTokens } = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');
const { Resvg } = await import('@resvg/resvg-js');
const { fontPaths } = await import('../src/media/fonts.js');
const { pickZone, rectsOverlap } = await import('../src/moves/layout.js');

const FPS = 30;
const D = 3.5;
const STYLES = ['blue', 'pink', 'neo'].map((id) => [id, styleTokens(cardStyle(id))]);
const SHORT = 'AI se ho raha hai'; // hinglish-ok: on-video sample
const LONG = 'Danfoss ke mutabik: purana software'; // hinglish-ok: on-video sample
const FORTY = 'Reuters ne bataya ki rate badhega kal se'; // hinglish-ok: on-video sample, 40 characters
const CASES = [
  ['short text, default tilt', { text: SHORT }],
  ['short text, tilt +3', { text: SHORT, angle: 3 }],
  ['short text, tilt -3', { text: SHORT, angle: -3 }],
  ['very short text, tilt 3', { text: 'AI hai', angle: 3 }], // hinglish-ok: on-video sample
  ['long text, default tilt', { text: LONG }],
  ['long text, tilt +3', { text: LONG, angle: 3 }],
  ['long text, tilt -3', { text: LONG, angle: -3 }],
  ['40 characters, tilt 3', { text: FORTY, angle: 3 }],
];

const draw = (svg) => new Resvg(svg, {
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
}).render();

/** Number of painted (alpha > 0) pixels on each side of the picture. */
function edgePixels(img) {
  const { width: w, height: h, pixels } = img;
  const a = (x, y) => pixels[(y * w + x) * 4 + 3];
  const out = { top: 0, bottom: 0, left: 0, right: 0 };
  for (let x = 0; x < w; x += 1) { if (a(x, 0) > 0) out.top += 1; if (a(x, h - 1) > 0) out.bottom += 1; }
  for (let y = 0; y < h; y += 1) { if (a(0, y) > 0) out.left += 1; if (a(w - 1, y) > 0) out.right += 1; }
  return out;
}

// Landing frames (corner lift is at frames 7-8) and then every 3rd frame of the hold, up to the start of the exit.
const LAST_HOLD = Math.floor((D - 0.2) * FPS) - 1;
const FRAMES = [6, 7, 8, 9];
for (let f = 12; f <= LAST_HOLD; f += 3) FRAMES.push(f);

for (const [style, tokens] of STYLES) {
  for (const [name, params] of CASES) {
    test(`fit: ${style}, ${name}: no painted pixel touches the box edge from landing to exit`, () => {
      assert.equal(move.validate(params).ok, true, 'case must be a valid label');
      const { w, h } = move.size(params, tokens);
      for (const f of FRAMES) {
        const img = draw(move.frame(f / FPS, D, params, tokens));
        assert.equal(img.width, w);
        assert.equal(img.height, h);
        const e = edgePixels(img);
        assert.deepEqual(e, { top: 0, bottom: 0, left: 0, right: 0 }, `frame ${f}: painted pixels on the box edge`);
      }
    });
  }
}

test('fit: the tilt is kept, only trimmed: short default label still leans on average at least 1.2 degrees', () => {
  const tilts = FRAMES.map((f) => Number(/<g transform="rotate\((-?[0-9.]+),/.exec(move.frame(f / FPS, D, { text: SHORT }, styleTokens(cardStyle('blue'))))[1]));
  const mean = tilts.reduce((a, b) => a + b, 0) / tilts.length;
  assert.ok(tilts.every((t) => t < 0) && mean <= -1.2, `mean tilt ${mean.toFixed(2)} (the default is -1.5)`);
});

test('fit: a long label with tilt 3 keeps its direction (leans the same way, just less)', () => {
  const tokens = styleTokens(cardStyle('blue'));
  for (const [angle, sign] of [[3, 1], [-3, -1]]) {
    const tilts = FRAMES.map((f) => Number(/<g transform="rotate\((-?[0-9.]+),/.exec(move.frame(f / FPS, D, { text: LONG, angle }, tokens))[1]));
    assert.ok(tilts.every((r) => r * sign > 0.3), `angle ${angle}: tilts ${tilts.join(',')}`);
  }
});

test('fit: size contract still holds (box <= 120 px tall for blue and pink, neo adds the 18 px pad)', () => {
  const [blue, pink, neo] = STYLES.map(([, t]) => move.size({ text: SHORT }, t));
  assert.ok(blue.h <= 120 && blue.h >= 90);
  assert.deepEqual(pink, blue);
  assert.deepEqual(neo, { w: blue.w + 18, h: blue.h + 18 });
});

// ── the lower zone holds every box at full size and centres the strip on y=1560 ─
test('lower zone: boxes of all three styles fit at full size, blue centre is y=1560', () => {
  for (const [style, tokens] of STYLES) {
    for (const [name, params] of CASES) {
      const size = move.size(params, tokens);
      const spot = pickZone({ moveSize: size, faceRect: null, preferredZone: 'lower' });
      assert.ok(spot, `${style} ${name}: must fit the lower zone`);
      assert.equal(spot.w, size.w, `${style} ${name}: must not be shrunk`);
      assert.equal(spot.h, size.h);
      if (style !== 'neo') assert.ok(Math.abs(spot.y + spot.h / 2 - 1560) <= 1, `${style} ${name}: centre ${spot.y + spot.h / 2}`);
      assert.ok(spot.y >= 1480 && spot.y + spot.h <= 1640, 'inside the lower zone');
    }
  }
});

// ── the entrance is visible inside the box ──────────────────────────────────────
function paintedTop(img) {
  const { width: w, height: h, pixels } = img;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) if (pixels[(y * w + x) * 4 + 3] > 0) return y;
  }
  return null;
}
test('entrance: the strip drops in. The top of the painted strip moves down between frame 1 and frame 6', () => {
  const tokens = styleTokens(cardStyle('blue'));
  const tops = [1, 2, 3, 4, 5, 6].map((f) => paintedTop(draw(move.frame(f / FPS, D, { text: SHORT }, tokens))));
  assert.ok(tops.every((t) => t !== null), `strip painted at every entrance frame: ${tops}`);
  assert.ok(tops[0] < tops[5], `strip is higher at frame 1 than at frame 6: ${tops}`);
});

// ── face check on real renders ────────────────────────────────────────────────────
// Face rectangles measured on two real 1080x1920 renders (frames cut from the finished videos
// 187-VIDEO-cursor-cc.mp4 at 20 s and 196-VIDEO-ai-bijli.mp4 at 12 s): the presenter's head, hair to chin, sits at
// y 1250-1620 (centred) or y 1325-1625 (right), not at y 700-1500 as the nominal face zone says.
const REAL_FACES = [['cursor render', { x: 390, y: 1250, w: 290, h: 370 }], ['bijli render', { x: 735, y: 1325, w: 235, h: 300 }]];

test('face: at the spec position (y 1500-1620) the strip would cover the real presenter face', () => {
  const size = move.size({ text: SHORT }, styleTokens(cardStyle('blue')));
  const spec = { x: Math.round(540 - size.w / 2), y: 1500, w: size.w, h: size.h };
  for (const [name, face] of REAL_FACES) assert.equal(rectsOverlap(spec, face), true, `${name}: spec position overlaps the face`);
});

test('face: given the real face rect, the engine never places the tape over the face', () => {
  for (const [name, face] of REAL_FACES) {
    for (const [style, tokens] of STYLES) {
      for (const [caseName, params] of CASES) {
        const spot = pickZone({ moveSize: move.size(params, tokens), faceRect: face, preferredZone: 'lower' });
        if (spot) assert.equal(rectsOverlap(spot, face), false, `${name} ${style} ${caseName}: tape at ${JSON.stringify(spot)}`);
      }
    }
  }
});
