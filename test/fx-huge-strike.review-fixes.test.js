// huge-strike — fixes from the independent reviews (5 Nov):
//  1 no blank band under the word before the replacement pops (card hugs, then grows),
//  2 neo word and its shadow are separable and dim as one,
//  3 breathing room (replacement vs struck word, word vs card edges),
//  4 strips script has no hard-coded user path and no mkdir at import,
//  5 control / invisible characters never reach the SVG.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { move } from '../src/moves/lib/huge-strike.js';
import { measure } from '../src/moves/shared/metrics.js';
import { styleTokens } from '../src/moves/shared/motion.js';
import { cardStyle } from '../src/media/card-style.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOKENS = {
  blue: styleTokens(cardStyle('blue')),
  pink: styleTokens(cardStyle('pink')),
  neo: styleTokens(cardStyle('neo')),
};
const D = 3;
const CAP = 0.727;

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The card face rect (top at y=4) -> { x, w, h }. */
function panelRect(svg) {
  const m = svg.match(/<rect x="([0-9.]+)" y="4" width="([0-9.]+)" height="([0-9.]+)" rx="28"/);
  assert.ok(m, 'card face rect not found');
  return { x: Number(m[1]), w: Number(m[2]), h: Number(m[3]) };
}
/** The big word: { baseline, fontSize }. */
function bigWord(svg) {
  const all = [...svg.matchAll(/<text x="([0-9.]+)" y="([0-9.]+)"[^>]*font-size="([0-9.]+)"[^>]*>([^<]*)<\/text>/g)];
  const m = all.map((x) => ({ x: Number(x[1]), y: Number(x[2]), fs: Number(x[3]), s: x[4] })).sort((a, b) => b.fs - a.fs || a.y - b.y)[0]; // the glyph, not its neo shadow copy
  return { baseline: m.y, fontSize: m.fs, text: m.s };
}
const emptyShare = (svg) => {
  const p = panelRect(svg);
  const w = bigWord(svg);
  return 1 - (CAP * w.fontSize * measure(w.text, w.fontSize, 800)) / (p.w * p.h);
};

// ── 1. no blank band before the replacement pops ──────────────────────────────
for (const [name, tok] of Object.entries(TOKENS)) {
  test(`1 ${name}: before the strike the card hugs the word (inner empty area < 45%) even with a replacement`, () => {
    for (const params of [{ text: 'DEFAULT', replacement: 'NAYA' }, { text: 'VIRAL', replacement: 'ORGANIC', at: 0.5 }, { text: 'AI', replacement: 'ORGANIC' }]) {
      for (const t of [0.4, 0.45]) {
        const svg = move.frame(t, D, params, tok);
        const e = emptyShare(svg);
        assert.ok(e < 0.45, `${name} ${JSON.stringify(params)} t=${t}: empty share ${(e * 100).toFixed(1)}% must be < 45%`);
      }
    }
  });

  test(`1 ${name}: the card grows with the replacement pop (full by strike end + 0.3 s) and never shrinks`, () => {
    const params = { text: 'DEFAULT', replacement: 'NAYA' };
    const replStart = 0.6 + 0.18 + 0.15;
    const before = panelRect(move.frame(0.5, D, params, tok)).h;
    const atPop = panelRect(move.frame(0.6 + 0.18 + 0.3 + 0.02, D, params, tok)).h;
    const midPop = panelRect(move.frame(replStart, D, params, tok)).h;
    const held = panelRect(move.frame(1.5, D, params, tok)).h;
    assert.ok(atPop > before + 40, `card must have grown (${before} -> ${atPop})`);
    assert.ok(midPop > before + 5 && midPop < atPop - 5, `card is growing while the replacement starts to pop (${before} < ${midPop} < ${atPop})`);
    assert.ok(Math.abs(held - atPop) <= 1, `card is full size (${atPop}) and stays (${held})`);
    let prev = 0;
    for (let f = 12; f < 60; f += 1) {
      const h = panelRect(move.frame(f / 30, D, params, tok)).h;
      assert.ok(h >= prev - 0.01, `card height must never shrink (frame ${f}: ${h} < ${prev})`);
      prev = h;
    }
  });

  test(`1 ${name}: without a replacement the card never grows`, () => {
    const a = panelRect(move.frame(0.5, D, { text: 'DEFAULT' }, tok)).h;
    const b = panelRect(move.frame(1.5, D, { text: 'DEFAULT' }, tok)).h;
    assert.equal(a, b);
  });
}

test('1 a short word with a wide replacement: the card is word-width first, then widens around the same centre', () => {
  const params = { text: 'AI', replacement: 'ORGANIC' };
  const a = panelRect(move.frame(0.4, D, params, TOKENS.blue));
  const b = panelRect(move.frame(1.5, D, params, TOKENS.blue));
  assert.ok(b.w > a.w + 40, `card must widen for the replacement (${a.w} -> ${b.w})`);
  assert.ok(Math.abs((a.x + a.w / 2) - (b.x + b.w / 2)) < 0.1, 'card centre must not move');
});

test('1 the word stays where it was while the card grows (word centre unchanged)', () => {
  const params = { text: 'DEFAULT', replacement: 'NAYA' };
  const a = bigWord(move.frame(0.5, D, params, TOKENS.blue)).baseline;
  const b = bigWord(move.frame(1.5, D, params, TOKENS.blue)).baseline;
  assert.ok(Math.abs(a - b) <= 2.1, `word baseline moved ${a} -> ${b} (only the +-2 px idle drift is allowed)`);
});

// ── 2. neo: word and shadow separable, dim as one ─────────────────────────────
test('2 neo: the glyph shadow has its own tone (not the glyph black) with >= 3:1 against glyphs and every paper', () => {
  const svg = move.frame(1.5, D, { text: 'DEFAULT' }, TOKENS.neo);
  const texts = [...svg.matchAll(/<text [^>]*fill="(#[0-9A-Fa-f]{6})"[^>]*>DEFAULT<\/text>/g)].map((m) => m[1]);
  assert.equal(texts.length, 2, 'shadow text + glyph text');
  const [shadow, glyph] = texts;
  assert.notEqual(shadow.toUpperCase(), glyph.toUpperCase());
  assert.ok(contrast(shadow, glyph) >= 3, `shadow vs glyph ${contrast(shadow, glyph).toFixed(2)}`);
  for (const paper of TOKENS.neo.papers) assert.ok(contrast(shadow, paper) >= 3, `shadow vs ${paper} ${contrast(shadow, paper).toFixed(2)}`);
});

test('2 neo: shadow and glyph dim together as one group (no see-through ghost copy)', () => {
  const svg = move.frame(1.5, D, { text: 'DEFAULT' }, TOKENS.neo);
  const m = svg.match(/<g clip-path="url\(#hs-rv\)" opacity="([0-9.]+)">(.*?)<\/g>/);
  assert.ok(m, 'word group must carry the dim opacity');
  assert.ok(Math.abs(Number(m[1]) - 0.55) < 0.02, `group opacity ${m[1]} must be the 55% dim`);
  assert.equal((m[2].match(/<text /g) ?? []).length, 2);
  assert.ok(!/<text [^>]*opacity=/.test(m[2]), 'inner texts must not dim on their own');
});

test('2 neo: keeps the continuous 8 px black outline on the glyph and the hard shadow rect on the card', () => {
  const svg = move.frame(1.5, D, { text: 'DEFAULT' }, TOKENS.neo);
  assert.match(svg, /stroke="#111111" stroke-width="8"/);
  assert.match(svg, /<rect x="22" y="22"[^>]*fill="#111111"/);
});

// ── 3. breathing room ─────────────────────────────────────────────────────────
for (const [name, tok] of Object.entries(TOKENS)) {
  test(`3 ${name}: replacement keeps clear space below the struck word (chip top >= 40 px, text cap top >= 50 px)`, () => {
    const svg = move.frame(1.5, D, { text: 'DEFAULT', replacement: 'NAYA' }, tok);
    const w = bigWord(svg);
    const pill = svg.match(/<rect x="[0-9.]+" y="([0-9.]+)" width="[0-9.]+" height="[0-9.]+" rx="[0-9.]+" fill="#3D5AFE"/);
    const rs = Math.min(...[...svg.matchAll(/font-size="([0-9.]+)"/g)].map((m) => Number(m[1])));
    const top = pill ? Number(pill[1]) : Number(svg.match(/<text x="[0-9.]+" y="([0-9.]+)"[^>]*font-size="[0-9.]+"[^>]*>NAYA/)[1]) - CAP * rs;
    assert.ok(top - w.baseline >= (pill ? 40 : 50), `${name}: replacement top is ${(top - w.baseline).toFixed(1)} px below the baseline`);
  });

  test(`3 ${name}: word has >= 36 px above and >= 42 px at the sides inside the card`, () => {
    const svg = move.frame(1.5, D, { text: 'VIRAL', replacement: 'ORGANIC', at: 0.5 }, tok);
    const p = panelRect(svg);
    const w = bigWord(svg);
    const top = (w.baseline - CAP * w.fontSize) - 4;
    const side = (p.w - measure(w.text, w.fontSize, 800)) / 2;
    assert.ok(top >= 34, `${name}: top gap ${top.toFixed(1)}`); // 2 px idle drift allowed
    assert.ok(side >= 42, `${name}: side gap ${side.toFixed(1)}`);
  });
}

// ── 4. strips script hygiene ──────────────────────────────────────────────────
test('4 strips script: no hard-coded user path, output dir from env/argv with a temp default, no mkdir at import', () => {
  const src = fs.readFileSync(path.join(here, '..', 'scripts', 'gen-huge-strike-strips.mjs'), 'utf8');
  assert.ok(!/C:[\\/]+Users/i.test(src), 'no C:/Users path in the script');
  assert.match(src, /os\.tmpdir\(\)/);
  assert.match(src, /process\.env\.HUGE_STRIKE_STRIPS_DIR/);
  assert.match(src, /process\.argv\[2\]/);
  assert.ok(!/^fs\.mkdirSync/m.test(src), 'mkdirSync must not run at the top level of the module');
});

// ── 5. control and invisible characters ───────────────────────────────────────
test('5 control and zero-width characters are stripped from the word and the replacement', () => {
  const svg = move.frame(1.5, D, { text: 'A\u000bB\u200bC', replacement: 'N\u0007E\u0000W' }, TOKENS.blue);
  assert.ok(svg.includes('>ABC<'), 'word is ABC');
  assert.ok(svg.includes('>NEW<'), 'replacement is NEW');
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B]/.test(svg), 'no control or zero-width char in the SVG');
});

test('5 validate rejects a word or replacement that is only invisible characters', () => {
  assert.equal(move.validate({ text: '\u000b' }).ok, false);
  assert.equal(move.validate({ text: '\u200b\u200b' }).ok, false);
  assert.equal(move.validate({ text: 'AB', replacement: '\u200b' }).ok, false);
  assert.equal(move.validate({ text: 'A\u000bB' }).ok, true);
});
