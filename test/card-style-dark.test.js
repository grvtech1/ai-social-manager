// Dark Tech card style (1 Nov 2026): dark band/background with electric-lime accent.
// TDD-first: these tests drive the implementation in src/media/card-style.js and
// every integration point (settings, captions, Studio pickers).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { CARD_STYLE_IDS, CARD_STYLE_LABELS, cardStyle, cardStyleId, styleDefs, withCardStyle } from '../src/media/card-style.js';
import { svgToPngAsync } from '../src/media/slides.js';
import { sceneSvg } from '../src/media/slides.js';
import { resolveAccent, lightenForContrast, LUMINANCE_THRESHOLD } from '../src/moves/captions-kinetic.js';
import { defaultSettings, validateSettings } from '../src/core/settings.js';

// ── helpers ───────────────────────────────────────────────────────────────────
const hex = (v) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
const lum = (c) => {
  const [r, g, b] = hex(c).map((x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const styled = (id) => withCardStyle(defaultSettings(), { cardStyle: id });

// ── 1. Registry ───────────────────────────────────────────────────────────────
test('dark: CARD_STYLE_IDS includes dark as the 4th style', () => {
  assert.ok(CARD_STYLE_IDS.includes('dark'), 'CARD_STYLE_IDS has dark');
  assert.equal(CARD_STYLE_IDS.indexOf('dark'), 3, 'dark is the 4th style (index 3)');
});

test('dark: CARD_STYLE_LABELS has the right display name', () => {
  assert.equal(CARD_STYLE_LABELS.dark, 'Dark Tech');
});

test('dark: style object has all required fields', () => {
  const s = cardStyle('dark');
  const required = ['id', 'label', 'paper', 'band', 'onBackdrop', 'backdropText', 'ink', 'inkSoft',
    'accent', 'accent2', 'highlight', 'danger', 'good', 'panel', 'badges', 'tag', 'divider', 'fadeFrom',
    'backdrop', 'panelSvg', 'shadow'];
  for (const f of required) assert.ok(Object.hasOwn(s, f), `dark has field: ${f}`);
  assert.equal(s.id, 'dark');
  assert.ok(Array.isArray(s.badges) && s.badges.length >= 2, 'at least 2 badges');
  assert.ok(typeof s.backdrop === 'function', 'backdrop is a function');
  assert.ok(typeof s.panelSvg === 'function', 'panelSvg is a function');
});

test('dark: palette uses the specified hex values', () => {
  const s = cardStyle('dark');
  assert.equal(s.panel.toUpperCase(), '#14181D', 'card/panel is #14181D');
  assert.equal(s.ink.toUpperCase(), '#F4F6F8', 'ink is #F4F6F8');
  assert.equal(s.inkSoft.toUpperCase(), '#9AA3AE', 'muted text is #9AA3AE');
  assert.equal(s.accent.toUpperCase(), '#C8F04A', 'accent is electric lime #C8F04A');
  assert.equal(s.shadow.color.toUpperCase(), '#000000', 'shadow is black');
  assert.ok(Math.abs(s.shadow.opacity - 0.35) < 0.01, `shadow opacity ~0.35 (got ${s.shadow.opacity})`);
});

// ── 2. Contrast ratios (spec: card=#14181D) ───────────────────────────────────
test('dark: ink on card ≥ 7:1 (WCAG AAA)', () => {
  const s = cardStyle('dark');
  const r = ratio(s.ink, s.panel);
  assert.ok(r >= 7, `ink ${s.ink} on card ${s.panel} = ${r.toFixed(2)} (need 7)`);
});

test('dark: accent on card ≥ 4.5:1', () => {
  const s = cardStyle('dark');
  const r = ratio(s.accent, s.panel);
  assert.ok(r >= 4.5, `accent ${s.accent} on card ${s.panel} = ${r.toFixed(2)} (need 4.5)`);
});

test('dark: accent-ink (#0B0D10) on accent ≥ 4.5:1', () => {
  const s = cardStyle('dark');
  // The tag uses lime fill with dark ink — same pair as the accent-on-lime requirement.
  const r = ratio(s.tag.ink, s.accent);
  assert.ok(r >= 4.5, `tag ink ${s.tag.ink} on accent ${s.accent} = ${r.toFixed(2)} (need 4.5)`);
});

test('dark: muted (inkSoft) on card ≥ 4.5:1', () => {
  const s = cardStyle('dark');
  const r = ratio(s.inkSoft, s.panel);
  assert.ok(r >= 4.5, `inkSoft ${s.inkSoft} on card ${s.panel} = ${r.toFixed(2)} (need 4.5)`);
});

test('dark: only ONE accent colour (accent === accent of all badges and tag fill)', () => {
  const s = cardStyle('dark');
  const lime = s.accent.toUpperCase();
  // Every badge that carries a colour should be either the accent (lime) or a dark neutral.
  // No second bright hue.
  const secondBrightAccent = s.badges.filter((b) => {
    const l = lum(b.fill);
    return l > 0.15 && b.fill.toUpperCase() !== lime; // bright but not lime
  });
  assert.equal(secondBrightAccent.length, 0, `no second bright accent colour in badges; found: ${secondBrightAccent.map((b) => b.fill).join(', ')}`);
});

// ── 3. Settings ───────────────────────────────────────────────────────────────
test('settings: cardStyles accept dark and reject unknown keys', () => {
  const base = defaultSettings();

  // dark is valid
  const withDark = { ...base, brand: { ...base.brand, cardStyles: { ...base.brand.cardStyles, ai_tech_news: 'dark' } } };
  const out = validateSettings(withDark);
  assert.equal(out.brand.cardStyles.ai_tech_news, 'dark', 'settings accepts dark');

  // unknown key is rejected
  assert.throws(
    () => validateSettings({ ...base, brand: { ...base.brand, cardStyles: { ...base.brand.cardStyles, ai_tech_news: 'purple' } } }),
    /invalid/i,
    'settings rejects unknown style key',
  );
});

test('cardStyleId: dark wins when set per-video', () => {
  assert.equal(cardStyleId({ brand: {} }, { cardStyle: 'dark' }), 'dark', 'per-video dark wins');
  assert.equal(cardStyleId({ brand: { cardStyles: { other: 'dark' } } }, { topic: { title: 'Mera din' } }), 'dark', 'Setup map dark wins');
});

// ── 4. Caption accent follows dark style ─────────────────────────────────────
test('resolveAccent: cardStyle=dark returns the lime accent (luminance ≥ LUMINANCE_THRESHOLD)', () => {
  const s = { ...defaultSettings(), brand: { ...defaultSettings().brand, cardStyleResolved: 'dark' } };
  const colour = resolveAccent('cardStyle', s);
  assert.ok(lum(colour) >= LUMINANCE_THRESHOLD,
    `dark guarded luminance ${lum(colour).toFixed(3)} ≥ ${LUMINANCE_THRESHOLD}`);
  // The lime (#C8F04A, lum ~0.75) is well above the threshold, so no lightening is applied.
  // The hue should remain lime-ish (green channel dominant).
  const [, gC] = hex(colour);
  assert.ok(gC > 200, `lime hue preserved: green channel ${gC} > 200`);
});

// ── 5. Backdrop animation ─────────────────────────────────────────────────────
test('dark: backdrop is different at t=0 and t=3 (animated)', () => {
  const s = cardStyle('dark');
  assert.notEqual(s.backdrop(1080, 1920, 0), s.backdrop(1080, 1920, 3), 'dark backdrop moves');
});

// ── 6. Render smoke (resvg) ──────────────────────────────────────────────────
// Backdrop pixel check: the band area and the card area must be dark (luma < 0.12).
test('dark: backdrop renders dark band and card pixels (luma < 0.12)', () => {
  const s = cardStyle('dark');
  const W = 270, H = 480;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${styleDefs(s)}${s.backdrop(W, H, 0)}</svg>`;
  const rendered = new Resvg(svg).render();

  const lumaAt = (x, y) => {
    const i = (y * rendered.width + x) * 4;
    const [r, g, b] = [rendered.pixels[i], rendered.pixels[i + 1], rendered.pixels[i + 2]].map((v) => {
      const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  const bandPixel = lumaAt(10, 10);
  const cardPixel = lumaAt(10, 350);
  assert.ok(bandPixel < 0.12, `band pixel luma ${bandPixel.toFixed(4)} < 0.12`);
  assert.ok(cardPixel < 0.12, `card area pixel luma ${cardPixel.toFixed(4)} < 0.12`);
});

// Panel: the panel fill itself must be dark, not the white panels of the light styles.
test('dark: panel background is dark (luma < 0.12)', () => {
  const s = cardStyle('dark');
  const W = 200, H = 200;
  // Draw the panel with no shadow filter reference, just the raw rect so the centre pixel is the fill.
  const fill = s.panel;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="0" y="0" width="${W}" height="${H}" fill="${fill}"/></svg>`;
  const rendered = new Resvg(svg).render();
  const i = (100 * rendered.width + 100) * 4;
  const [r, g, b] = [rendered.pixels[i], rendered.pixels[i + 1], rendered.pixels[i + 2]].map((v) => {
    const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const panelLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  assert.ok(panelLuma < 0.12, `panel luma ${panelLuma.toFixed(4)} < 0.12 (panel is dark, not white)`);
});

// 3 card types (bullets, cta, code) smoke-render through the real resvg path.
test('dark: bullets, cta and code cards render through resvg', async () => {
  const settings = styled('dark');
  const cards = [
    { type: 'bullets', heading: 'AI Tools 2025', items: ['GPT-4 free hai', 'Gemini 2 Flash bhi'] },
    { type: 'cta', headline: 'Subscribe karo', sub: 'Bell bhi dabao' },
    { type: 'code', label: 'Terminal', lines: ['$ node server.js', 'Server: OK'] },
  ];
  for (const visual of cards) {
    const { svg } = sceneSvg({ visual, settings, sourceLine: 'Source: AI PopUp' });
    const png = await svgToPngAsync(svg);
    assert.ok(Buffer.isBuffer(png) && png.length > 5000, `${visual.type} card renders (${png.length} bytes)`);
  }
});
