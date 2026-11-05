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

// ── torn ends ──────────────────────────────────────────────────────────────────
const firstPath = (svg) => /<path d="([^"]+)" fill="#FFE14D"\/>/.exec(svg)[1];
const coords = (d) => [...d.matchAll(/[ML] (-?[0-9.]+) (-?[0-9.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
const svgSize = (svg) => ({
  w: Number(/<svg[^>]*\bwidth="(\d+)"/.exec(svg)[1]),
  h: Number(/<svg[^>]*\bheight="(\d+)"/.exec(svg)[1]),
});

test('torn ends: every tooth is 6-10 px deep and nothing sticks out of the strip body', () => {
  const { w: bodyW, h: bodyH } = move.size(P, blue);
  const pts = coords(firstPath(move.frame(0.8, D, P, blue)));
  assert.ok(pts.every((p) => p.x >= 0 && p.x <= bodyW && p.y >= 0 && p.y <= bodyH),
    'all outline points must stay inside the strip box (a tooth outside would be cut off)');
  const leftTips = pts.filter((p) => p.x === 0);
  const rightTips = pts.filter((p) => p.x === bodyW);
  assert.ok(leftTips.length >= 6 && rightTips.length >= 6, 'both ends need a row of teeth');
  const inner = (p) => (p.x < bodyW / 2 ? p.x : bodyW - p.x);
  for (const p of pts.filter((q) => q.x !== 0 && q.x !== bodyW && (q.x < 12 || q.x > bodyW - 12))) {
    const depth = inner(p);
    assert.ok(depth >= 6 && depth <= 10, `tooth depth ${depth} must be 6-10 px`);
  }
});

test('torn ends are visible: the body rect does not fill the gaps between the teeth', () => {
  const svg = move.frame(0.8, D, P, blue);
  const { w: bodyW } = move.size(P, blue);
  const rectW = Math.max(...[...svg.matchAll(/<rect\b[^>]*\bwidth="([0-9.]+)"/g)].map((m) => Number(m[1])));
  assert.ok(rectW <= bodyW - 20, `rect width ${rectW} must stay inside the valleys (<= ${bodyW - 20})`);
});

// ── neo outline stays inside its own box ───────────────────────────────────────
test('neo: the 8 px outline and the hard shadow are not cut by the strip box', () => {
  const svg = move.frame(0.8, D, P, neo);
  const { w, h } = svgSize(svg);
  const pts = coords(firstPath(svg));
  assert.ok(Math.min(...pts.map((p) => p.x)) >= 4 && Math.min(...pts.map((p) => p.y)) >= 4,
    'outline half-width (4 px) must fit above and left of the strip');
  for (const m of svg.matchAll(/<rect x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)" height="([0-9.]+)"[^>]*fill="#111111"/g)) {
    assert.ok(Number(m[1]) + Number(m[3]) <= w && Number(m[2]) + Number(m[4]) <= h, 'shadow must end inside the box');
  }
});

// ── plain-English save errors and control characters ───────────────────────────
const { Resvg } = await import('@resvg/resvg-js');
const { fontPaths } = await import('../src/media/fonts.js');
const draw = (svg) => new Resvg(svg, {
  fitTo: { mode: 'original' },
  font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
}).render();
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

test('validate: control characters in the label text are rejected with a plain message', () => {
  for (const code of [0x01, 0x08, 0x0b, 0x0c, 0x0e, 0x1f, 0x7f]) {
    const r = move.validate({ text: `AI${String.fromCharCode(code)} hai` });
    assert.equal(r.ok, false, `U+${code.toString(16)} must be rejected`);
    assert.match(r.reason, /plain text|control/i);
  }
  assert.equal(move.validate({ text: 'AI se ho raha hai' }).ok, true); // hinglish-ok: on-video sample
});

test('validate: save errors are plain English, no internal "spec" wording', () => {
  const bad = [
    { text: 'x'.repeat(41) },
    { text: 'W'.repeat(40) },
    { text: '' },
    { text: 'ok', angle: 9 },
    { text: 'ok', angle: 'a' },
    { text: 5 },
  ];
  for (const p of bad) {
    const r = move.validate(p);
    assert.equal(r.ok, false);
    assert.ok(!/spec/i.test(r.reason), `reason must not say "spec": ${r.reason}`);
  }
});

test('frame: control characters never reach the drawing, so a render cannot fail on them', () => {
  const svg = move.frame(0.8, D, { text: `AI\u0001 se\u000b ho\u001f raha hai` }, blue); // hinglish-ok: on-video sample
  assert.ok(!CONTROL.test(svg), 'no control character may be in the SVG');
  assert.doesNotThrow(() => draw(svg));
});

// ── director: the label is the attributed line, wherever it sits in the scene ──
test('director: attribution in the middle of a scene starts the label at the source name', () => {
  const text = 'Security ke liye yeh tip hai. Google ke mutabik 2FA zaroor on karo'; // hinglish-ok: narration sample
  const [tl] = proposeFor(text);
  assert.ok(tl, 'must propose tape-label');
  assert.equal(tl.params.text, 'Google ke mutabik 2FA zaroor on karo');
});

test('director: "ne bataya" in the middle of a scene starts at the source, not at the scene start', () => {
  const text = 'Maine kal tumhe bataya tha ki Reuters ne bataya ki rate badhega'; // hinglish-ok: narration sample
  const [tl] = proposeFor(text);
  assert.ok(tl, 'must propose tape-label');
  assert.ok(tl.params.text.startsWith('Reuters ne bataya'), `got "${tl.params.text}"`);
  assert.ok(tl.params.text.length <= 40);
  assert.ok(text.includes(tl.params.text), 'verbatim from the narration');
});

test('director: label cut on a word boundary when the line after the source is long', () => {
  const text = 'Pehle suno Google ke mutabik 2FA on karne se account bahut safe rehta hai'; // hinglish-ok: narration sample
  const [tl] = proposeFor(text);
  assert.ok(tl.params.text.startsWith('Google ke mutabik'));
  assert.ok(tl.params.text.length <= 40 && text.includes(tl.params.text));
  const after = text[text.indexOf(tl.params.text) + tl.params.text.length];
  assert.ok(after === undefined || after === ' ', 'cut falls on a word boundary');
});

test('director: control characters in narration words never end up in the label', () => {
  const words = ['Reuters', 'ne', 'bataya', 'ki', 'ra\u0001te'].map((w, idx) => ({ text: w, start: idx * 0.4, end: idx * 0.4 + 0.3, idx }));
  const [tl] = proposeInstances([{ text: 'x', words }], words).filter((p) => p.move === 'tape-label');
  assert.ok(tl);
  assert.ok(!CONTROL.test(tl.params.text));
});
