// The three card styles (src/media/card-style.js): every text colour reads on what it sits on, the style follows the
// topic's kind unless he chose one for the video, and every part of each style draws.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_STYLE_IDS, DEFAULT_CARD_STYLES, badgeInk, badgeSvg, cardStyle, cardStyleId, styleDefs, styleOfSettings, tagSvg, withCardStyle } from '../src/media/card-style.js';
import { svgToPngAsync } from '../src/media/slides.js';

const hex = (v) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
const lum = (c) => { const [r, g, b] = hex(c).map((x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('every style: panel text, accents and badges read (AA), a heading reads on the backdrop it can land on', () => {
  for (const id of CARD_STYLE_IDS) {
    const s = cardStyle(id);
    const need = (fg, bg, min, what) => assert.ok(ratio(fg, bg) >= min, `${id}: ${what} ${fg} on ${bg} is ${ratio(fg, bg).toFixed(2)} (need ${min})`);
    need(s.ink, s.panel, 7, 'ink on panel');
    need(s.inkSoft, s.panel, 4.5, 'soft ink on panel');
    need(s.accent, s.panel, 4.5, 'accent on panel');
    need(s.danger, s.panel, 4.5, 'danger on panel');
    need(s.good, s.panel, 4.5, 'good on panel');
    need(s.tag.ink, s.tag.fill, 3, 'tag text (large, bold)');
    // A heading on the backdrop is large type: 3:1 at its lightest point (white on Pink's lightest end is 3.5:1).
    need(s.onBackdrop, s.backdropText, 3, 'heading on backdrop');
    for (const [i, b] of s.badges.entries()) need(badgeInk(s, i), b.fill, 3, `badge ${i} number (large)`);
    if (s.papers) for (const p of s.papers) need(s.onBackdrop, p, 7, `heading on paper ${p}`);
  }
});

test('the style follows the topic: news and gadgets Blue, AI tools Pink, workarounds Neo, anything else Blue', () => {
  const settings = { brand: {} };
  assert.equal(cardStyleId(settings, { topic: { title: 'Gemini 4 launches: you can now edit videos for free' } }), 'pink');
  assert.equal(cardStyleId(settings, { topic: { title: 'OpenAI hires new research head for its AI model team' } }), 'blue');
  assert.equal(cardStyleId(settings, { topic: { title: 'How to free up storage on your Android phone' } }), 'neo');
  assert.equal(cardStyleId(settings, { topic: { title: 'Samsung Galaxy phone launched' } }), 'blue');
  assert.equal(cardStyleId(settings, { topic: { title: 'Mera din' } }), DEFAULT_CARD_STYLES.other);
  assert.equal(cardStyleId(settings, {}), 'blue');
});

test('his choice for the video wins, then his Setup map; unknown ids fall back to Blue', () => {
  const pkg = { topic: { title: 'How to free up storage on your Android phone' } };
  assert.equal(cardStyleId({ brand: {} }, { ...pkg, cardStyle: 'pink' }), 'pink', 'per video');
  assert.equal(cardStyleId({ brand: { cardStyles: { workaround: 'blue' } } }, pkg), 'blue', 'his Setup map');
  assert.equal(cardStyleId({ brand: {} }, { ...pkg, cardStyle: 'auto' }), 'neo', '"auto" follows the topic');
  assert.equal(cardStyleId({ brand: { cardStyles: { workaround: 'purple' } } }, pkg), 'blue', 'an unknown id');
  assert.equal(cardStyle('nope').id, 'blue');
});

test('withCardStyle returns new settings (the given ones are not changed) and styleOfSettings reads them', () => {
  const settings = Object.freeze({ brand: Object.freeze({ name: 'AI PopUp' }) });
  const next = withCardStyle(settings, { cardStyle: 'neo' });
  assert.equal(next.brand.cardStyleResolved, 'neo');
  assert.equal(settings.brand.cardStyleResolved, undefined);
  assert.equal(styleOfSettings(next).id, 'neo');
  assert.equal(styleOfSettings(settings).id, 'blue');
});

test('every style draws: backdrop (animated), panel, badge and tag rasterise', async () => {
  for (const id of CARD_STYLE_IDS) {
    const s = cardStyle(id);
    for (const t of [0, 1.7]) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960">${styleDefs(s)}${s.backdrop(540, 960, t, 2)}`
        + `${s.panelSvg({ x: 40, y: 300, w: 460, h: 300, u: 0.5 })}${badgeSvg(s, { cx: 100, cy: 380, r: 30, index: 1, u: 0.5 })}${tagSvg(s, { x: 60, y: 200, w: 120, h: 44, u: 0.5 })}</svg>`;
      const png = await svgToPngAsync(svg);
      assert.ok(Buffer.isBuffer(png) && png.length > 1000, `${id} at t=${t} rasterised`);
    }
  }
  assert.notEqual(cardStyle('blue').backdrop(1080, 1920, 0), cardStyle('blue').backdrop(1080, 1920, 3), 'the backdrop moves (never perfectly still)');
});
