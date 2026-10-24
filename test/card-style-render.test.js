// The card styles in the finished drawings (24 Oct review): a panel's shadow and Pink's heading shadow are SVG filters,
// and an element pointing at a filter that is not defined is not drawn at all (carousel panels and Pink's split-cover
// headline vanished that way), Blue's white heading needs its blue band under it wherever the layout puts it, and the
// source chip's SOURCE label fits its cap (its letter spacing counts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CARD_STYLE_IDS, cardStyle, withCardStyle } from '../src/media/card-style.js';
import { carouselSlideSvg, coverSplitSvg, sceneSvg, splitFrame } from '../src/media/slides.js';
import { chipSvgMotion } from '../src/media/motion-svg.js';
import { chipSvg } from '../src/media/page-motion.js';
import { measure } from '../src/media/fonts.js';
import { defaultSettings } from '../src/core/settings.js';

const VISUALS = [
  { type: 'title', kicker: 'AI News', headline: 'Gemini ab free mein video edit karega', sub: 'Google ka naya update' },
  { type: 'bullets', heading: 'Teen kaam ki baatein', items: ['Login mat karna', 'Card details mat dena', 'Har step check karo'] },
  { type: 'compare', heading: 'Pehle vs ab', leftLabel: 'Before', leftText: 'Har video 2 ghante edit', rightLabel: 'After', rightText: '10 minute mein ready' },
  { type: 'stat', value: '23K', label: 'merchants ek hi din mein' },
  { type: 'flow', heading: 'Kaise karein', steps: ['App kholo', 'Prompt likho', 'Export karo'] },
  { type: 'prompt', label: 'Prompt', text: 'Mere video ke liye [topic] par 3 hook likho' },
  { type: 'code', label: 'Terminal', lines: ['$ npm install', 'added 120 packages'], note: 'Ek baar chalana hai' },
  { type: 'cta', headline: 'Aap ye try karoge?', sub: 'Comment mein batao' },
];
const styled = (id) => withCardStyle(defaultSettings(), { cardStyle: id });

function filtersDefined(svg, what) {
  for (const [, id] of svg.matchAll(/filter="url\(#([\w-]+)\)"/g)) assert.ok(svg.includes(`id="${id}"`), `${what}: filter #${id} is used but never defined`);
}

test('every drawing defines the filters its panels and headings use: slides, half screen, carousel and split cover', () => {
  const still = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cs-')), 'still.png');
  fs.writeFileSync(still, Buffer.from('89504e470d0a1a0a', 'hex'));
  const pkg = { topic: { title: 'Gemini video editing', series: 'AI News' }, cover: { text: 'Gemini ab free mein video edit karega' } };
  for (const id of CARD_STYLE_IDS) {
    const settings = styled(id);
    for (const visual of VISUALS) filtersDefined(sceneSvg({ visual, settings, sourceLine: 'Source: blog.google' }).svg, `${id} ${visual.type}`);
    filtersDefined(sceneSvg({ visual: VISUALS[1], settings, sourceLine: 'Source: blog.google', frame: splitFrame(settings, 'clipTop') }).svg, `${id} half screen`);
    filtersDefined(carouselSlideSvg({ visual: VISUALS[4], body: 'Google ne Gemini mein video editing free kar di.', settings, index: 1, total: 4 }).svg, `${id} carousel`);
    filtersDefined(coverSplitSvg(pkg, settings, { file: still, width: 1080, height: 1920 }).svg, `${id} split cover`);
  }
});

test('nothing in a card drawing uses the old brand colours (the dark navy background is gone)', () => {
  const brand = defaultSettings().brand.colors;
  const settings = styled('pink');
  const svgs = [
    ...VISUALS.map((visual) => sceneSvg({ visual, settings, sourceLine: 'Source: blog.google' }).svg),
    carouselSlideSvg({ visual: VISUALS[0], body: 'A line', settings, index: 0, total: 2 }).svg,
  ];
  for (const svg of svgs) {
    for (const c of [brand.background, brand.surface]) assert.ok(!svg.toUpperCase().includes(c.toUpperCase()), `${c} is still drawn`);
  }
});

test('every style names its split-cover divider and the colour a slide fades in from (no dark blink between light slides)', () => {
  for (const id of CARD_STYLE_IDS) {
    const s = cardStyle(id);
    for (const key of ['divider', 'fadeFrom']) assert.match(s[key] ?? '', /^#[0-9A-F]{6}$/i, `${id}.${key}`);
    assert.notEqual(s.fadeFrom.toUpperCase(), defaultSettings().brand.colors.background.toUpperCase(), `${id} does not fade from the dark brand background`);
  }
});

const bandOf = (svg) => Number(/<rect width="\d+" height="(\d+)" fill="url\(#cs-bl\)"\/>/.exec(svg)?.[1]);

test("Blue's backdrop: bandTo makes the band longer, never shorter, and it stops at the frame's foot", () => {
  const blue = cardStyle('blue');
  assert.equal(bandOf(blue.backdrop(1080, 1920)), 806);
  assert.equal(bandOf(blue.backdrop(1080, 1920, 0, 0, { bandTo: 300 })), 806);
  assert.equal(bandOf(blue.backdrop(1080, 1920, 0, 0, { bandTo: 1200 })), 1200);
  assert.equal(bandOf(blue.backdrop(1080, 1920, 0, 0, { bandTo: 5000 })), 1920);
});

test("Blue: a white heading laid out below the usual band still has blue under its last line", () => {
  const visual = { type: 'title', kicker: 'AI News', headline: 'Gemini ab free mein video edit karega, aur phone pe bhi chalega', sub: 'Google' };
  const { svg } = sceneSvg({ visual, settings: styled('blue') });
  const offsetY = Number(/<g transform="translate\(0 (\d+)\)">/.exec(svg)[1]);
  const heading = /<text[^>]*fill="#FFFFFF"[^>]*>(.*?)<\/text>/.exec(svg)[1];
  const lastBaseline = offsetY + Math.max(...[...heading.matchAll(/y="(\d+)"/g)].map((m) => Number(m[1])));
  assert.ok(lastBaseline > 806, `the test needs a heading that ends under the usual band (it ends at ${lastBaseline})`);
  assert.ok(bandOf(svg) > lastBaseline + 20, `the band ends at ${bandOf(svg)}, the heading's last line at ${lastBaseline}`);
});

test('a control character in a script line is dropped from the drawing (resvg refuses an SVG with one: the render failed)', async () => {
  const { svgToPngAsync } = await import('../src/media/slides.js');
  const visual = { type: 'bullets', heading: 'Teen \u0001kaam', items: ['Login\u0008 mat karna', 'Card\u000B details', 'Har￿ step'] };
  const { svg } = sceneSvg({ visual, settings: styled('neo'), sourceLine: 'Source:\u001F blog' });
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/.test(svg), 'no XML-illegal character left');
  assert.ok(Buffer.isBuffer(await svgToPngAsync(svg)), 'it draws');
  assert.equal(cardStyle('constructor').id, 'blue', 'an id that is an object member falls back to Blue');
});

test('the source chip: its SOURCE label fits inside the coloured cap, letter spacing counted (motion and page chips)', () => {
  for (const id of CARD_STYLE_IDS) {
    const style = cardStyle(id);
    for (const [kind, chip] of [['motion', chipSvgMotion(style, 'arXiv', 1)], ['page', chipSvg('arXiv', 1, style)]]) {
      const cap = [...chip.svg.matchAll(/<rect x="0.5" y="0.5" width="([\d.]+)"/g)].map((m) => Number(m[1]))[1];
      const label = /<text x="([\d.]+)"[^>]*font-size="([\d.]+)" letter-spacing="([\d.]+)"[^>]*>SOURCE<\/text>/.exec(chip.svg);
      assert.ok(cap && label, `${id} ${kind}: the chip has a cap and a SOURCE label`);
      const [x, size, spacing] = label.slice(1).map(Number);
      const right = x + measure('SOURCE', size, 800) + spacing * 6;
      assert.ok(right <= cap - 4, `${id} ${kind}: SOURCE ends at ${right.toFixed(1)}, its cap at ${cap}`);
    }
  }
});
