// apple-toggles, review round 2 (independent reviews). Our own tests; the acceptance file is untouched.
// Covers: rendered-pixel hold, single knob ring, control characters, review-script paths,
// spans() coverage, and the director's grouping / label cleaning.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const { styleTokens, DURATIONS } = await import('../src/moves/shared/motion.js');
const { cardStyle }        = await import('../src/media/card-style.js');
const { fontPaths }        = await import('../src/media/fonts.js');
const { countMoveFrames }  = await import('../src/moves/engine-svg.js');
const { proposeInstances } = await import('../src/moves/director/rules.js');
const { move }             = await import('../src/moves/lib/apple-toggles.js');
await import('../src/moves/index.js'); // registers every move for countMoveFrames

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FPS = 30;
const EXIT_DUR = 0.2;
const BLUE = styleTokens(cardStyle('blue'));

/** Raw RGBA pixels of an SVG, drawn the way the app draws it (resvg + the app fonts). */
function pixels(svg) {
  return new Resvg(svg, {
    fitTo: { mode: 'original' },
    font: { fontFiles: fontPaths(), loadSystemFonts: false, defaultFontFamily: 'Inter' },
  }).render().pixels;
}
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

// ── Never frozen, measured on RENDERED pixels (SVG text can differ while the pixels do not) ──

for (const styleId of ['blue', 'pink', 'neo']) {
  test(`AT-EX-100 hold (${styleId}): every 0.5 s window between entrance end and exit start changes rendered pixels`, () => {
    const tokens = styleTokens(cardStyle(styleId));
    const params = { rows: ['2FA', 'Auto-update', 'VPN'], ticks: [0.45, 0.79, 1.13] };
    const d = 3.0;
    const first = Math.ceil(DURATIONS.short * FPS);          // entrance finished
    const last = Math.floor((d - EXIT_DUR) * FPS);           // exit not started
    const hashes = new Map();
    const hashAt = (f) => {
      if (!hashes.has(f)) hashes.set(f, md5(pixels(move.frame(f / FPS, d, params, tokens))));
      return hashes.get(f);
    };
    const win = Math.round(0.5 * FPS);
    for (let f0 = first; f0 + win <= last; f0 += 3) {
      const set = new Set();
      for (let f = f0; f <= f0 + win; f++) set.add(hashAt(f));
      assert.ok(set.size > 1,
        `${styleId}: frames ${f0}..${f0 + win} (${(f0 / FPS).toFixed(2)}-${((f0 + win) / FPS).toFixed(2)} s) are pixel-identical`);
    }
  });
}

test('AT-EX-101 hold: the ambient motion changes a visible number of pixels (not a 1-pixel flicker)', () => {
  const params = { rows: ['2FA', 'Auto-update'], ticks: [0.45, 0.79] };
  // 1.5 s and 2.5 s are the two extremes of the 2 s breathe
  const a = pixels(move.frame(1.5, 4, params, BLUE));
  const b = pixels(move.frame(2.5, 4, params, BLUE));
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) diff += 1;
  }
  assert.ok(diff >= 150, `breathe must change at least 150 pixels between its extremes; changed ${diff}`);
  assert.ok(diff <= 20000, `breathe must stay subtle; changed ${diff} pixels`);
});

// ── The hold must be VISIBLY alive on a phone (not 1-2 grey levels inside a knob shadow) ────
// Real hold = after the last switch has landed (1.13 + 0.2 s) until the exit starts (3.0 - 0.2 s).

function diffStats(a, b) {
  let changed = 0;
  let big = 0;
  for (let i = 0; i < a.length; i += 4) {
    const m = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (m > 0) changed += 1;
    if (m >= 12) big += 1;
  }
  return { changed, big };
}
const HOLD_PARAMS = { rows: ['2FA', 'Auto-update', 'VPN'], ticks: [0.45, 0.79, 1.13] };
const HOLD_FIRST = 42;  // 1.4 s
const HOLD_LAST = 84;   // 2.8 s

for (const styleId of ['blue', 'pink', 'neo']) {
  test(`AT-EX-103 hold (${styleId}): every 0.5 s window of the real hold shows >= 300 changed pixels, >= 20 of them by 12+ grey levels`, () => {
    const tokens = styleTokens(cardStyle(styleId));
    for (let f0 = HOLD_FIRST; f0 + 15 <= HOLD_LAST; f0 += 3) {
      const base = pixels(move.frame(f0 / FPS, 3.0, HOLD_PARAMS, tokens));
      let changed = 0;
      let big = 0;
      for (const k of [5, 10, 15]) {
        const s = diffStats(base, pixels(move.frame((f0 + k) / FPS, 3.0, HOLD_PARAMS, tokens)));
        changed = Math.max(changed, s.changed);
        big = Math.max(big, s.big);
      }
      assert.ok(changed >= 300, `${styleId} ${(f0 / FPS).toFixed(2)}-${((f0 + 15) / FPS).toFixed(2)} s: only ${changed} pixels change`);
      assert.ok(big >= 20, `${styleId} ${(f0 / FPS).toFixed(2)}-${((f0 + 15) / FPS).toFixed(2)} s: only ${big} pixels change by 12+ grey levels`);
    }
  });

  test(`AT-EX-104 hold (${styleId}): never 3 identical frames in a row (no 0.1 s stall)`, () => {
    const tokens = styleTokens(cardStyle(styleId));
    let prev = null;
    let run = 1;
    for (let f = HOLD_FIRST; f <= HOLD_LAST; f++) {
      const h = md5(pixels(move.frame(f / FPS, 3.0, HOLD_PARAMS, tokens)));
      run = h === prev ? run + 1 : 1;
      prev = h;
      assert.ok(run < 3, `${styleId}: frames ${f - 2}..${f} (${((f - 2) / FPS).toFixed(2)}-${(f / FPS).toFixed(2)} s) are pixel-identical`);
    }
  });

  test(`AT-EX-105 hold (${styleId}): the card float stays inside its own box (scale <= 1) and is 1-2 percent deep`, () => {
    const tokens = styleTokens(cardStyle(styleId));
    const scaleAt = (t) => parseFloat(move.frame(t, 3.0, HOLD_PARAMS, tokens).match(/transform="[^"]*\bscale\(([^),]+)/)[1]);
    let lo = 1;
    for (let f = 0; f <= 90; f++) {
      const s = scaleAt(f / FPS);
      assert.ok(s <= 1.0 + 1e-9, `frame ${f}: scale ${s} would push the card outside its box`);
      if (f >= HOLD_FIRST && f <= HOLD_LAST) lo = Math.min(lo, s);
    }
    assert.ok(lo <= 0.99 && lo >= 0.975, `float depth in the hold must be 1-2 percent; lowest scale ${lo}`);
  });
}

// ── One ring around the knob in every frame (no second, offset halo) ─────────────────────

for (const styleId of ['blue', 'pink', 'neo']) {
  test(`AT-EX-102 knob (${styleId}): exactly one circle per row in every frame, no outline ring`, () => {
    const tokens = styleTokens(cardStyle(styleId));
    const params = { rows: ['2FA', 'Auto-update', 'VPN'], ticks: [0.45, 0.79, 1.13] };
    for (let f = 0; f <= 90; f++) {
      const svg = move.frame(f / FPS, 3.0, params, tokens);
      const circles = svg.match(/<circle\b[^>]*>/g) ?? [];
      assert.equal(circles.length, 3, `frame ${f}: expected 3 knob circles, got ${circles.length}`);
      assert.ok(circles.every((c) => /fill="#ffffff"/.test(c)), `frame ${f}: every circle must be a white knob`);
      assert.ok(!/stroke=/.test(circles.join('')), `frame ${f}: a knob must not carry an extra outline ring`);
    }
  });
}

// ── Control characters in a row label ────────────────────────────────────────────────────

const BAD_CHARS = [0x01, 0x08, 0x0b, 0x0c, 0x0e, 0x1f, 0x200b, 0x202e].map((c) => String.fromCodePoint(c));

test('AT-EX-110 label: validate rejects control and invisible characters with a plain-English reason', () => {
  for (const ch of BAD_CHARS) {
    const r = move.validate({ rows: [`VP${ch}N`, '2FA'] });
    assert.ok(!r.ok, `validate must reject U+${ch.codePointAt(0).toString(16).padStart(4, '0')} in a label`);
    assert.match(r.reason, /control|hidden/i, `reason must say what is wrong; got: ${r.reason}`);
  }
});

test('AT-EX-111 label: validate still accepts normal labels (letters, digits, dash, space, Devanagari)', () => {
  // hinglish-ok: Devanagari sample label, on-video content
  assert.ok(move.validate({ rows: ['Auto-update', '2FA ON', 'पासवर्ड'] }).ok);
});

test('AT-EX-112 label: frame() strips control characters so resvg can always draw the card', () => {
  const svg = move.frame(1.5, 4, { rows: ['VP\u0001N', 'A\u000bB'] }, BLUE);
  const illegal = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
  assert.ok(!illegal.test(svg), 'SVG must not contain XML-illegal control characters');
  assert.ok(pixels(svg).length > 0, 'resvg must draw the card');
  assert.ok(svg.includes('>VPN<') && svg.includes('>AB<'), 'label text is kept, only the control characters go');
});

// ── Review scripts never default to a personal path ──────────────────────────────────────

test('AT-EX-120 scripts: the apple-toggles review scripts have no hard-coded user path and no in-repo default', () => {
  for (const f of ['gen-at-strips.mjs', 'gen-at-sidebyside.mjs', 'gen-at-event-strips.mjs']) {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8');
    assert.ok(!/[A-Za-z]:[\\/]+Users/i.test(src), `${f}: hard-coded C:/Users path`);
    assert.ok(!/Gaurav/i.test(src), `${f}: personal name in a path`);
    assert.ok(!/process\.cwd\(\)/.test(src), `${f}: default output must not be inside the working tree`);
  }
});

// ── spans(): every frame of the clip is written (a gap would remove time from the video) ──

const SPAN_CASES = [
  { d: 5.3, params: { rows: ['A', 'B'], ticks: [0.4, 4.4] } },
  { d: 3.0, params: { rows: ['A', 'B'], ticks: [0.4, 1.4] } },
  { d: 4.0, params: { rows: ['A', 'B'] } },
  { d: 9.0, params: { rows: ['A', 'B', 'C'], ticks: [0.5, 4.0, 8.0] } },
];

test('AT-EX-130 spans: cover every frame time 0..d, so frame i is the picture for time i/30', () => {
  for (const { d, params } of SPAN_CASES) {
    const spans = move.spans(d, params);
    const n = Math.ceil(d * FPS);
    for (let i = 0; i < n; i++) {
      const t = i / FPS;
      assert.ok(spans.some(([a, b]) => t >= a - 1e-9 && t <= b + 1e-9),
        `d=${d} ticks=${JSON.stringify(params.ticks)}: frame ${i} (t=${t.toFixed(2)} s) is not inside any span`);
    }
  }
});

test('AT-EX-131 spans: the engine writes ceil(d*30) frames plus one hold frame', () => {
  for (const { d, params } of SPAN_CASES) {
    const frames = countMoveFrames({ move: move.id, version: move.version, start: 0, end: d, params, spans: move.spans(d, params) });
    assert.equal(frames, Math.ceil(d * FPS) + 1, `d=${d}: frame count`);
  }
});

// ═══ Director pass 1c ═══════════════════════════════════════════════════════════════════
// Narration is built from [text, startSeconds] pairs so tests control the timing exactly.

function wordsFrom(pairs) {
  return pairs.map(([text, start], idx) => ({ text, start, end: start + 0.3, idx }));
}
/** One "<label words> ON karo" item whose ON word is spoken at onStart. */
function item(labelWords, onStart, pre = []) {
  const out = [];
  const all = [...pre, ...labelWords];
  all.forEach((w, k) => out.push([w, onStart - 0.35 * (all.length - k)]));
  out.push(['ON', onStart]);
  out.push(['karo', onStart + 0.35]); // hinglish-ok: Hinglish action word parsed from narration
  return out;
}
const toggles = (props) => props.filter((p) => p.move === 'apple-toggles');
const wordStart = (words, idx) => words.find((w) => w.idx === idx).start;

test('AT-EX-140 director M1: ON words 13 s apart never give one card whose last switch is cut off', () => {
  const words = wordsFrom([...item(['2FA'], 1.0), ...item(['VPN'], 14.0)]);
  const out = toggles(proposeInstances([{ id: 's1', words }], words));
  for (const p of out) {
    assert.ok(p.duration <= 10, `duration ${p.duration} must stay within the 10 s render cap`);
    const lastTick = p.params.ticks[p.params.ticks.length - 1];
    assert.ok(lastTick + 0.2 <= p.duration, `last switch (tick ${lastTick}) must finish inside the card (${p.duration} s)`);
  }
  assert.equal(out.length, 0, 'two lone items 13 s apart are not one settings card');
});

test('AT-EX-141 director M1: a long run starts a new card once the span from the first label to the last ON passes 8.5 s', () => {
  const words = wordsFrom([
    ...item(['Alpha'], 1.0), ...item(['Bravo'], 4.0), ...item(['Charlie'], 8.0),
    ...item(['Delta'], 12.0), ...item(['Echo'], 15.0),
  ]);
  const out = toggles(proposeInstances([{ id: 's1', words }], words));
  assert.ok(out.length >= 2, `expected 2 cards, got ${out.length}`);
  for (const p of out) {
    assert.ok(p.duration <= 10, `duration ${p.duration} must stay within 10 s`);
    const lastTick = p.params.ticks[p.params.ticks.length - 1];
    assert.ok(lastTick <= 8.5 + 1e-6, `ticks must stay within 8.5 s of the first label; got ${lastTick}`);
    assert.ok(move.validate(p.params).ok, `params must validate: ${JSON.stringify(p.params)}`);
  }
});

test('AT-EX-142 director M2: two cards from one run never overlap in time (7 items, 0.9 s apart)', () => {
  const labels = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'];
  const pairs = [];
  labels.forEach((l, k) => pairs.push(...item([l], 1.0 + 0.9 * k)));
  const words = wordsFrom(pairs);
  const out = toggles(proposeInstances([{ id: 's1', words }], words));
  assert.equal(out.length, 2, `expected 2 cards, got ${out.length}`);
  const starts = out.map((p) => wordStart(words, p.anchor.wordIdx));
  assert.ok(starts[0] + out[0].duration <= starts[1] + 1e-6,
    `card 1 (${starts[0]}..${starts[0] + out[0].duration}) must end before card 2 starts (${starts[1]})`);
  for (const p of out) {
    const lastTick = p.params.ticks[p.params.ticks.length - 1];
    assert.ok(lastTick + 0.2 <= p.duration + 1e-6, 'the last switch of each card still finishes inside the card');
  }
});

test('AT-EX-143 director M2: a single card keeps its 0.5 s hold before the exit', () => {
  const words = wordsFrom([...item(['2FA'], 1.0), ...item(['VPN'], 2.5)]);
  const [p] = toggles(proposeInstances([{ id: 's1', words }], words));
  const lastTick = p.params.ticks[1];
  assert.ok(p.duration - EXIT_DUR - (lastTick + 0.2) >= 0.5 - 1e-6, 'hold before exit must be at least 0.5 s');
});

test('AT-EX-144 director M4: ordinals before a label are not part of the row', () => {
  const words = wordsFrom([
    ...item(['2FA'], 2.0, ['pehla']), // hinglish-ok: Hinglish ordinal in narration
    ...item(['VPN'], 4.0, ['doosra']), // hinglish-ok: Hinglish ordinal in narration
    ...item(['Backup'], 6.0, ['teesra']), // hinglish-ok: Hinglish ordinal in narration
    ...item(['Alerts'], 8.0, ['fourth']),
  ]);
  const [p] = toggles(proposeInstances([{ id: 's1', words }], words));
  assert.deepEqual(p.params.rows, ['2FA', 'VPN', 'Backup', 'Alerts']);
});

test('AT-EX-145 director M4: every ordinal word the director knows is stripped, not just "pehle"', () => {
  const ords = ['pehla', 'pehli', 'doosra', 'doosri', 'dusra', 'teesra', 'chautha', 'paanchva', 'second', 'third', 'fifth']; // hinglish-ok: ordinal words
  for (const o of ords) {
    const words = wordsFrom([...item(['2FA'], 2.0, [o]), ...item(['VPN'], 4.0)]);
    const [p] = toggles(proposeInstances([{ id: 's1', words }], words));
    assert.ok(p, `no card for ordinal "${o}"`);
    assert.deepEqual(p.params.rows, ['2FA', 'VPN'], `ordinal "${o}" leaked into a row`);
  }
});

test('AT-EX-146 director M4: attribution words ("ke mutabik", "ne bataya") are not part of the row', () => {
  const words = wordsFrom([
    ...item(['2FA'], 2.0, ['ke', 'mutabik']), // hinglish-ok: Hinglish attribution words in narration
    ...item(['VPN'], 4.0, ['ne', 'bataya']), // hinglish-ok: Hinglish attribution words in narration
  ]);
  const [p] = toggles(proposeInstances([{ id: 's1', words }], words));
  assert.deepEqual(p.params.rows, ['2FA', 'VPN']);
});

test('AT-EX-147 director M4: the card starts on the first label word, not on the ordinal', () => {
  const words = wordsFrom([...item(['2FA'], 2.0, ['pehla']), ...item(['VPN'], 4.0)]); // hinglish-ok: ordinal in narration
  const [p] = toggles(proposeInstances([{ id: 's1', words }], words));
  assert.equal(words.find((w) => w.idx === p.anchor.wordIdx).text, '2FA');
});

test('AT-EX-148 director: the previous sentence does not leak into a label ("hai. VPN ON karo")', () => {
  const pairs = [...item(['2FA'], 1.0), ['hota', 1.8], ['hai.', 2.1], ['VPN', 2.6], ['ON', 2.95], ['karo', 3.3]]; // hinglish-ok: Hinglish narration
  const words = wordsFrom(pairs);
  const [p] = toggles(proposeInstances([{ id: 's1', words }], words));
  assert.deepEqual(p.params.rows, ['2FA', 'VPN']);
});
