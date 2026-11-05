// Extra tests for apple-toggles fixes (issues found in independent review).
// These cover label-shrink, onColor injection, ticks validation, coercion,
// director hold window, scale ceiling, and form-string params.
// Run with the standard test command.

import test from 'node:test';
import assert from 'node:assert/strict';

const { styleTokens, DURATIONS } =
  await import('../src/moves/shared/motion.js');
const { cardStyle }       = await import('../src/media/card-style.js');
const { proposeInstances } = await import('../src/moves/director/rules.js');

let move = null;
try { ({ move } = await import('../src/moves/lib/apple-toggles.js')); } catch {}

const BLUE = styleTokens(cardStyle('blue'));
const CLIP  = 4.0;
const SWITCH_DUR = 0.2;
const EXIT_DUR   = 0.2;

// ── Label shrink ──────────────────────────────────────────────────────────────

test('AT-EX-01 label-shrink: 28-char label renders at font-size >= 28 px', () => {
  assert.ok(move);
  const longLabel = 'A'.repeat(28); // maximum allowed length
  const svg = move.frame(1.5, CLIP, { rows: [longLabel, 'VPN'] }, BLUE);
  const sizes = [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map((m) => parseFloat(m[1]));
  for (const sz of sizes) {
    assert.ok(sz >= 28, `font-size ${sz} is below minimum 28 px for a 28-char label`);
  }
});

test('AT-EX-02 label-shrink: short label (3 chars) renders at or near ideal 54 px', () => {
  assert.ok(move);
  const svg = move.frame(1.5, CLIP, { rows: ['VPN', 'SSH'] }, BLUE);
  const sizes = [...svg.matchAll(/\bfont-size="([0-9.]+)"/g)].map((m) => parseFloat(m[1]));
  const max = Math.max(...sizes);
  assert.ok(max >= 48, `short labels should render near ideal 54 px; got max ${max}`);
});

test('AT-EX-03 label-shrink: validate rejects label that cannot fit at 28 px', () => {
  assert.ok(move);
  // 'M' has a wide advance (~0.92); 28 M's at 28 px ≈ 718 px > 560 px column
  const tooWide = 'M'.repeat(28);
  const r = move.validate({ rows: [tooWide, 'VPN'] });
  assert.ok(!r.ok, 'validate must reject a label that cannot fit at 28 px');
  assert.ok(typeof r.reason === 'string', 'reason must be a string');
});

// ── onColor injection ─────────────────────────────────────────────────────────

test('AT-EX-10 onColor: validate rejects SVG-injection string', () => {
  assert.ok(move);
  const injection = '#00ff00"/><image href="localfile" /><rect fill="#00ff00';
  const r = move.validate({ rows: ['2FA', 'VPN'], onColor: injection });
  assert.ok(!r.ok, 'validate must reject onColor containing SVG injection');
});

test('AT-EX-11 onColor: validate rejects whitespace-only string', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], onColor: '  ' });
  assert.ok(!r.ok, 'validate must reject onColor="  " (blank "" is the editor "not set" value, see AT-EX-82)');
});

test('AT-EX-12 onColor: validate rejects numeric onColor', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], onColor: 5 });
  assert.ok(!r.ok, 'validate must reject numeric onColor');
});

test('AT-EX-13 onColor: validate accepts valid #RRGGBB', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], onColor: '#3a5bff' });
  assert.ok(r.ok, `validate must accept #3a5bff; got: ${JSON.stringify(r)}`);
});

test('AT-EX-14 onColor: frame() does not embed raw injection string in SVG', () => {
  assert.ok(move);
  const injection = '#00ff00"/><image href="bad" /><rect fill="#bad';
  const svg = move.frame(1.5, CLIP, { rows: ['2FA', 'VPN'], onColor: injection }, BLUE);
  assert.ok(!svg.includes('<image href="bad"'),
    'frame() must not embed an injected <image> element from onColor');
});

// ── Ticks validation ──────────────────────────────────────────────────────────

test('AT-EX-20 ticks: validate rejects NaN in ticks array', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], ticks: [NaN, 1.0] });
  assert.ok(!r.ok, 'validate must reject NaN in ticks');
});

test('AT-EX-21 ticks: validate rejects string in ticks array', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], ticks: ['a', 'b'] });
  assert.ok(!r.ok, 'validate must reject string ticks (before coercion in raw validate)');
});

test('AT-EX-22 ticks: validate rejects negative tick', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], ticks: [-5, 1.0] });
  assert.ok(!r.ok, 'validate must reject negative tick');
});

test('AT-EX-23 ticks: empty ticks [] treated as null (defaults used)', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], ticks: [] });
  assert.ok(r.ok, 'empty ticks array must be treated as null (use defaults); validate must pass');
  // frame() must not throw and must render default ticks
  const svg = move.frame(1.5, CLIP, { rows: ['2FA', 'VPN'], ticks: [] }, BLUE);
  assert.ok(svg.startsWith('<svg'), 'frame() must render with default ticks when ticks=[]');
});

test('AT-EX-24 ticks: validate rejects null inside ticks array', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['2FA', 'VPN'], ticks: [null, 1.0] });
  assert.ok(!r.ok, 'validate must reject null inside ticks array');
});

// ── Form-string coercion ──────────────────────────────────────────────────────

test('AT-EX-30 coerce: off=[\'1\'] (string) must be accepted (coerced to 1)', () => {
  assert.ok(move);
  const r = move.validate({ rows: ['A', 'B', 'C'], off: ['1'] });
  assert.ok(r.ok, `off=['1'] with 3 rows should be accepted after string→number coercion; got: ${JSON.stringify(r)}`);
});

test('AT-EX-31 coerce: string ticks are coerced and work in frame()', () => {
  assert.ok(move);
  const svg = move.frame(1.5, CLIP, { rows: ['2FA', 'VPN'], ticks: ['0.45', '0.79'] }, BLUE);
  assert.ok(svg.startsWith('<svg'), 'frame() must render correctly with string ticks');
  // After coercion, ticks [0.45, 0.79] both fire before t=1.5, so both switches should be ON.
  // The OFF-grey fill should not dominate (both tracks in accent color).
  // We just check it doesn't throw and renders a valid SVG.
});

test('AT-EX-32 coerce: string ticks do not cause NaN geometry', () => {
  assert.ok(move);
  const svg = move.frame(0.6, CLIP, { rows: ['2FA', 'VPN'], ticks: ['0.45', '0.79'] }, BLUE);
  assert.ok(!svg.includes('NaN'), 'SVG must not contain NaN after string ticks coercion');
});

// ── Director hold window ──────────────────────────────────────────────────────

test('AT-EX-40 director-hold: proposal duration gives >= 0.5 s hold window', () => {
  // relativeLastTick = 2.3 s → formula result > 3.0 → formula is active.
  // OLD formula: dur = 2.3+0.8 = 3.1 → hold = 3.1-2.3-0.4 = 0.4 s (< 0.5)
  // NEW formula: dur = 2.3+0.9 = 3.2 → hold = 3.2-2.3-0.4 = 0.5 s (>= 0.5)
  const anchorStart = 0.3;
  const words = [
    { text: '2FA',    start: anchorStart, end: 0.65,  idx: 0 },
    { text: 'ON',     start: 0.75,        end: 1.05,  idx: 1 },
    { text: 'karo',   start: 1.15,        end: 1.5,   idx: 2 }, // hinglish-ok: Hinglish action word parsed from narration transcript
    { text: 'backup', start: 2.3,         end: 2.6,   idx: 3 },
    { text: 'ON',     start: 2.6,         end: 2.9,   idx: 4 },
    { text: 'karo',   start: 3.0,         end: 3.3,   idx: 5 }, // hinglish-ok: Hinglish action word parsed from narration transcript
  ];
  const scenes = [{ id: 's1', words }];
  const proposals = proposeInstances(scenes, words);
  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(hit, 'director must propose apple-toggles for 2+ "ON karo" patterns');

  const { duration, params: { ticks } } = hit;
  const relativeLastTick = ticks[ticks.length - 1];
  const tAllOn    = relativeLastTick + 0.2; // SWITCH_DUR = 0.2
  const exitStart = duration - 0.2;          // EXIT_DUR = 0.2
  const hold      = exitStart - tAllOn;

  assert.ok(
    hold >= 0.5 - 0.001,
    `director hold must be >= 0.5 s; relativeLastTick=${relativeLastTick.toFixed(3)}, ` +
    `dur=${duration.toFixed(3)}, tAllOn=${tAllOn.toFixed(3)}, exitStart=${exitStart.toFixed(3)}, ` +
    `hold=${hold.toFixed(3)} s`,
  );
});

// ── Scale ceiling (viewport clipping fix) ────────────────────────────────────

test('AT-EX-50 scale-ceiling: outer scale never exceeds 1.0 at any frame', () => {
  assert.ok(move);
  const params = { rows: ['2FA', 'Auto-update'] };
  // Sample 40 frames from t=0 to t=ENTRANCE_DUR to catch the pop peak.
  const ENT = DURATIONS.short;
  for (let f = 0; f <= 40; f++) {
    const t = (f / 40) * ENT;
    const svg = move.frame(t, CLIP, params, BLUE);
    const m = svg.match(/transform="[^"]*\bscale\(([^),]+)/);
    if (m) {
      const sc = parseFloat(m[1]);
      assert.ok(sc <= 1.001,
        `scale at t=${t.toFixed(4)} s must be <= 1.0 (no viewport overflow); got ${sc}`);
    }
  }
});

// ── Director filler-word stripping ───────────────────────────────────────────

test('AT-EX-60 director-filler: "bhi" is not included in a row label', () => {
  // "notifications bhi ON karo" must produce label "notifications", not "notifications bhi".
  const words = [
    { text: '2FA',           start: 0.3,  end: 0.65, idx: 0 },
    { text: 'ON',            start: 0.75, end: 1.05, idx: 1 },
    { text: 'karo',          start: 1.15, end: 1.5,  idx: 2 }, // hinglish-ok: Hinglish action word parsed from narration transcript
    { text: 'notifications', start: 1.8,  end: 2.2,  idx: 3 },
    { text: 'bhi',           start: 2.3,  end: 2.5,  idx: 4 }, // hinglish-ok: Hinglish filler word in narration, should be stripped
    { text: 'ON',            start: 2.6,  end: 2.9,  idx: 5 },
    { text: 'karo',          start: 3.0,  end: 3.3,  idx: 6 }, // hinglish-ok: Hinglish action word parsed from narration transcript
  ];
  const proposals = proposeInstances([{ id: 's1', words }], words);
  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(hit, 'director must propose apple-toggles for 2+ "ON karo" patterns');
  assert.ok(
    !hit.params.rows.some((r) => /\bbhi\b/i.test(r)),
    `rows must not contain Hinglish filler "bhi"; got: ${JSON.stringify(hit.params.rows)}`,
  );
  assert.ok(
    hit.params.rows.some((r) => r === 'notifications'),
    `rows must include "notifications" after stripping "bhi"; got: ${JSON.stringify(hit.params.rows)}`,
  );
});

test('AT-EX-61 director-filler: connector words phir/aur/toh are stripped from labels', () => {
  // "2FA ON karo. Phir Auto-update ON karo. aur VPN ON karo. toh Backups ON karo"
  // Expected rows: ["2FA", "Auto-update", "VPN", "Backups"] — no Hinglish connectors.
  // Note: "pehle" is NOT used here because it maps to ordinal 1 in the ORDINAL_WORD table,
  // which would trigger a step-card proposal 0.3 s before the apple-toggles anchor and
  // then be dropped by the 0.35 s spacing rule. "pehle" filler-stripping is covered by
  // the separate anchor-offset fixture where start times provide the needed gap.
  const words = [
    { text: '2FA',         start: 0.3,  end: 0.65, idx: 0 },
    { text: 'ON',          start: 0.75, end: 1.05, idx: 1 },
    { text: 'karo',        start: 1.15, end: 1.5,  idx: 2 }, // hinglish-ok: Hinglish action word parsed from narration
    { text: 'Phir',        start: 1.6,  end: 1.8,  idx: 3 }, // hinglish-ok: Hinglish connector in narration, stripped from label
    { text: 'Auto-update', start: 1.9,  end: 2.3,  idx: 4 },
    { text: 'ON',          start: 2.4,  end: 2.7,  idx: 5 },
    { text: 'karo',        start: 2.8,  end: 3.1,  idx: 6 }, // hinglish-ok: Hinglish action word parsed from narration
    { text: 'aur',         start: 3.2,  end: 3.4,  idx: 7 }, // hinglish-ok: Hinglish connector in narration, stripped from label
    { text: 'VPN',         start: 3.5,  end: 3.8,  idx: 8 },
    { text: 'ON',          start: 3.9,  end: 4.2,  idx: 9 },
    { text: 'karo',        start: 4.3,  end: 4.6,  idx: 10 }, // hinglish-ok: Hinglish action word parsed from narration
  ];
  const proposals = proposeInstances([{ id: 's1', words }], words);
  const hit = proposals.find((p) => p.move === 'apple-toggles');
  assert.ok(hit, 'director must propose apple-toggles for 3 "ON karo" patterns');

  const FILLERS = ['phir', 'aur', 'bhi', 'toh'];
  for (const row of hit.params.rows) {
    for (const filler of FILLERS) {
      assert.ok(
        !new RegExp(`\\b${filler}\\b`, 'i').test(row),
        `row "${row}" must not contain connector filler "${filler}"; rows: ${JSON.stringify(hit.params.rows)}`,
      );
    }
  }
  assert.strictEqual(hit.params.rows[0], '2FA',
    `first row must be "2FA", got "${hit.params.rows[0]}"`);
  assert.ok(
    hit.params.rows.some((r) => r === 'Auto-update'),
    `rows must include "Auto-update" after stripping "Phir"; rows: ${JSON.stringify(hit.params.rows)}`,
  );
  assert.ok(
    hit.params.rows.some((r) => r === 'VPN'),
    `rows must include "VPN" after stripping "aur"; rows: ${JSON.stringify(hit.params.rows)}`,
  );
});

// ── Hold-period animation (never frozen) ─────────────────────────────────────

test('AT-EX-70 hold: SVG output changes within every 0.5 s window during hold phase', () => {
  assert.ok(move);
  const params = { rows: ['2FA', 'Auto-update'] };
  const dur = 4.0;
  // Default ticks: 0.45 and 0.79; last tick = 0.79, all ON after 0.79+0.2=0.99 s.
  const tAllOn  = 0.79 + SWITCH_DUR;   // 0.99 s
  const holdEnd = dur - EXIT_DUR - 0.1; // 3.7 s

  // Sample every 0.5 s window; SVG must change within each window.
  for (let winStart = tAllOn; winStart + 0.5 <= holdEnd; winStart += 0.5) {
    const svgA = move.frame(winStart,        dur, params, BLUE);
    const svgB = move.frame(winStart + 0.5,  dur, params, BLUE);
    assert.notStrictEqual(
      svgA, svgB,
      `SVG must change within 0.5 s window starting at t=${winStart.toFixed(2)} s — ` +
      'hold phase must not be a frozen static frame (spec quality extra)',
    );
  }
});

// ── Knob landing overshoot (spec quality extra: tiny overshoot <= 6 % of travel) ─────

function knobCx(svg, rowIdx) {
  const m = [...svg.matchAll(/<circle cx="([0-9.]+)" cy="([0-9.]+)" r="38" fill="#ffffff"/g)];
  return parseFloat(m[rowIdx][1]);
}

test('AT-EX-80 knob: overshoots the ON end by >0 and <=6 % of its travel, then rests exactly at ON', () => {
  assert.ok(move);
  const params = { rows: ['2FA', 'VPN'], ticks: [0.45, 0.79] };
  const x0   = knobCx(move.frame(0.2, CLIP, params, BLUE), 0);          // OFF end
  const xOn  = knobCx(move.frame(1.5, CLIP, params, BLUE), 0);          // ON end
  const travel = xOn - x0;
  assert.ok(travel > 50, `travel should be ~60 px; got ${travel}`);
  let peak = x0;
  for (let f = 0; f <= 6; f++) {
    peak = Math.max(peak, knobCx(move.frame(0.45 + f / 30, CLIP, params, BLUE), 0));
  }
  const over = (peak - xOn) / travel;
  assert.ok(over > 0.005, `knob must overshoot the ON end a little; overshoot ${over}`);
  assert.ok(over <= 0.06, `overshoot must be <= 6 % of travel; got ${over}`);
  const xEnd = knobCx(move.frame(0.45 + SWITCH_DUR, CLIP, params, BLUE), 0);
  assert.equal(xEnd, xOn, 'knob must rest exactly at the ON end when the 0.2 s window ends');
});

test('AT-EX-81 knob: a row in off[] never moves (no overshoot either)', () => {
  assert.ok(move);
  const params = { rows: ['2FA', 'VPN'], ticks: [0.45, 0.79], off: [0] };
  const a = knobCx(move.frame(0.2, CLIP, params, BLUE), 0);
  for (let f = 0; f <= 8; f++) {
    assert.equal(knobCx(move.frame(0.45 + f / 30, CLIP, params, BLUE), 0), a);
  }
});

// ── Blank onColor from the editor means "not set" ─────────────────────────────────────

test('AT-EX-82 onColor: blank string (cleared editor box) is treated as not set', () => {
  assert.ok(move);
  assert.ok(move.validate({ rows: ['2FA', 'VPN'], onColor: '' }).ok, 'blank onColor must validate as "not set"');
  const withBlank = move.frame(1.5, CLIP, { rows: ['2FA', 'VPN'], onColor: '' }, BLUE);
  const without   = move.frame(1.5, CLIP, { rows: ['2FA', 'VPN'] }, BLUE);
  assert.equal(withBlank, without, 'blank onColor must render exactly like no onColor');
});

// ── Director: more than 5 spoken toggles must be split, never produce an invalid card ─────

test('AT-EX-90 director-split: 7 "X ON karo" items give proposals whose rows are all valid (2-5 rows)', () => {
  assert.ok(move);
  const labels = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'];
  const words = [];
  let t = 0.3;
  for (const label of labels) {
    words.push({ text: label, start: t,        end: t + 0.3, idx: words.length });
    words.push({ text: 'ON',   start: t + 0.35, end: t + 0.6, idx: words.length });
    words.push({ text: 'karo', start: t + 0.65, end: t + 0.9, idx: words.length }); // hinglish-ok: Hinglish action word parsed from narration
    t += 1.2;
  }
  const hits = proposeInstances([{ id: 's1', words }], words).filter((p) => p.move === 'apple-toggles');
  assert.ok(hits.length >= 2, `expected the 7 items to be split into 2+ cards; got ${hits.length}`);
  for (const h of hits) {
    const v = move.validate(h.params);
    assert.ok(v.ok, `proposal params must validate; ${JSON.stringify(h.params.rows)} -> ${JSON.stringify(v)}`);
  }
  const all = hits.flatMap((h) => h.params.rows);
  assert.deepEqual(all, labels.slice(0, all.length), 'rows keep the spoken order and text, no label is invented');
});
