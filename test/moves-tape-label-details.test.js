// tape-label: details the acceptance file does not pin down (own tests, acceptance file untouched).
//   - corner lift is a real 6 px rise of one end, for 2 frames only
//   - the "lower" zone puts the strip centre at y=1560 and keeps it inside y 1500-1620
//   - director: no false positives ("open source", bare "bataya"), label text cut on a word boundary
//   - never frozen: no 0.5 s window between landing and exit is byte-identical
import test from 'node:test';
import assert from 'node:assert/strict';

const { move } = await import('../src/moves/lib/tape-label.js');
const { styleTokens } = await import('../src/moves/shared/motion.js');
const { cardStyle } = await import('../src/media/card-style.js');
const { pickZone, ZONES } = await import('../src/moves/layout.js');
const { proposeInstances } = await import('../src/moves/director/rules.js');

const FPS = 30;
const D = 4;
const P = { text: 'Danfoss ke mutabik: v3.1' }; // hinglish-ok: on-video sourced claim
const blue = styleTokens(cardStyle('blue'));
const neo = styleTokens(cardStyle('neo'));

const rotations = (svg) => [...svg.matchAll(/rotate\((-?[0-9.]+),(-?[0-9.]+),(-?[0-9.]+)\)/g)]
  .map((m) => ({ deg: Number(m[1]), px: Number(m[2]), py: Number(m[3]) }));

// ── corner lift ────────────────────────────────────────────────────────────────
test('corner lift: one end rises 6 px at the lift frame (rotation about the other end)', () => {
  const { w: bodyW } = move.size(P, blue); // blue pad is 0, so w is the body width
  const rots = rotations(move.frame(7 / FPS, D, P, blue));
  assert.equal(rots.length, 2, 'base rotation plus a lift rotation expected at frame 7');
  const lift = rots[1];
  assert.equal(lift.px, bodyW, 'lift pivots on the right end of the strip');
  const rise = bodyW * Math.sin((lift.deg * Math.PI) / 180);
  assert.ok(Math.abs(rise - 6) < 0.1, `left end must rise 6 px, got ${rise.toFixed(2)}`);
});

test('corner lift: only during the 2 frames after landing', () => {
  for (const f of [0, 3, 6, 9, 15, 60, 90]) {
    assert.equal(rotations(move.frame(f / FPS, D, P, blue)).length, 1, `no lift at frame ${f}`);
  }
});

// ── lower zone ─────────────────────────────────────────────────────────────────
test('lower zone: strip centre is y=1560 and the whole strip is inside y 1500-1620', () => {
  const lower = ZONES.find((z) => z.id === 'lower');
  assert.ok(lower, 'lower zone must exist');
  assert.deepEqual([lower.y, lower.y + lower.h], [1500, 1620]);
  for (const tokens of [blue, neo]) {
    const size = move.size(P, tokens);
    const spot = pickZone({ moveSize: size, faceRect: null, preferredZone: 'lower' });
    assert.ok(spot, 'strip must fit the lower zone at full size');
    assert.equal(spot.w, size.w, 'must not be shrunk');
    assert.ok(spot.y >= 1500 && spot.y + spot.h <= 1620, `inside 1500-1620, got ${spot.y}-${spot.y + spot.h}`);
  }
  const blueSize = move.size(P, blue);
  const blueSpot = pickZone({ moveSize: blueSize, faceRect: null, preferredZone: 'lower' });
  assert.ok(Math.abs(blueSpot.y + blueSpot.h / 2 - 1560) <= 1, 'blue strip centre is y=1560');
});

// ── never frozen ───────────────────────────────────────────────────────────────
test('never frozen: no 0.5 s window from landing to exit is a single byte-identical frame', () => {
  const half = FPS / 2;
  const last = Math.round((D - 0.2) * FPS);
  for (const tokens of [blue, neo]) {
    for (let f = 6; f + half <= last; f += 1) {
      const set = new Set();
      for (let k = 0; k <= half; k += 1) set.add(move.frame((f + k) / FPS, D, P, tokens));
      assert.ok(set.size > 1, `frame window ${f}-${f + half} is frozen`);
    }
  }
});

test('entrance overshoot stays within 7 % of the final scale', () => {
  for (let f = 0; f <= 12; f += 1) {
    const svg = move.frame(f / FPS, D, P, blue);
    const sc = Number(/scale\(([0-9.]+)\)/.exec(svg)[1]);
    assert.ok(sc <= 1.07, `scale ${sc} at frame ${f}`);
  }
});

// ── director ───────────────────────────────────────────────────────────────────
const wordsOf = (text) => text.split(' ').map((w, idx) => ({ text: w, start: idx * 0.4, end: idx * 0.4 + 0.3, idx }));
const proposeFor = (text) => {
  const words = wordsOf(text);
  return proposeInstances([{ text, words }], words).filter((p) => p.move === 'tape-label');
};

test('director: "open source" and plain past tense "bataya" are not source attributions', () => {
  assert.equal(proposeFor('yeh tool open source hai bilkul free').length, 0); // hinglish-ok: narration sample
  assert.equal(proposeFor('maine kal tumhe bataya tha').length, 0); // hinglish-ok: narration sample
});

test('director: long sourced line is cut on a word boundary, max 40 chars, lower zone', () => {
  const text = 'Danfoss ke mutabik purana software ab bilkul nahi chalega yaar'; // hinglish-ok: narration sample
  const [tl] = proposeFor(text);
  assert.ok(tl, 'must propose tape-label');
  assert.ok(tl.params.text.length <= 40, `max 40 chars, got ${tl.params.text.length}`);
  assert.ok(text.startsWith(tl.params.text), 'text is verbatim from the narration');
  assert.ok(text[tl.params.text.length] === ' ', 'cut falls on a word boundary');
  assert.deepEqual(tl.place, { zone: 'lower', layer: 'above' });
  assert.equal(move.validate(tl.params).ok, true);
});
