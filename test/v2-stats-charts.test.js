// R4-V2 P6-B3: the Stats charts follow the dataviz method (plan 5.7, "tests first"). Dependency-free: node built-ins only.
// - ONE value scale per chart (no dual axis): the panels share the same ticks;
// - the median and the sample size n are printed next to every panel and every group;
// - a missing value is a labelled dashed box (with its reason), never a bar of zero or a gap;
// - colour only through CSS tokens: no hex, no style attribute, no fill/stroke colour in the markup; the chart marks pass 3:1 in light and dark;
// - text is drawn at the real width (viewBox = width), narrow below 600 px stacks the panels, and everything a chart says is in a table view too.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chartBars, chartStrip, statsTable, niceMax, median } from '../public/v2/features/stats/charts.js';
import { ROOT, CSS_DIR, parseRules, customProps } from './v2-css-util.mjs';

const bars = (rows) => rows.map(([id, yt, ig, why = {}]) => ({ id, title: `Video ${id}`, lang: '', values: { youtube: yt, instagram: ig }, reasons: { youtube: why.youtube ?? null, instagram: why.instagram ?? null } }));
const LIST = bars([['a', 1200, 300], ['b', 500, 900], ['c', 2400, null, { instagram: 'not posted' }], ['d', null, 150, { youtube: 'failed' }], ['e', 800, 450]]);

const panelOf = (svg, platform) => svg.split('<g class="panel"').find((p) => p.startsWith(` data-platform="${platform}"`)) ?? '';
const ticks = (panel) => [...panel.matchAll(/<text class="ax tick"[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
const barWidths = (panel) => [...panel.matchAll(/<rect class="st-bar"[^>]* width="([\d.]+)"/g)].map((m) => Number(m[1]));

// ---------- bars: small multiples on one scale ----------
test('two panels (YouTube, Instagram) share ONE scale: the same ticks, no second axis', () => {
  const svg = chartBars(LIST, { width: 900 });
  const yt = ticks(panelOf(svg, 'youtube'));
  const ig = ticks(panelOf(svg, 'instagram'));
  assert.ok(yt.length >= 3);
  assert.deepEqual(yt, ig);
  assert.doesNotMatch(svg, /secondary-axis|axis-right|axis-y2|data-axis="y/);
  assert.equal(yt.at(-1), '3,000', 'the scale ends at a round number above the biggest value (2,400)');
});

test('the typical value and the number of videos are printed in each panel title', () => {
  const svg = chartBars(LIST, { width: 900 });
  assert.match(panelOf(svg, 'youtube'), /YouTube · typical 1,000 · 4 videos/);
  assert.match(panelOf(svg, 'instagram'), /Instagram · typical 375 · 4 videos/);
});

test('bar length is proportional to the value on the shared scale', () => {
  const w = barWidths(panelOf(chartBars(bars([['a', 500, null], ['b', 1000, null]]), { width: 900 }), 'youtube'));
  assert.equal(w.length, 2);
  assert.ok(Math.abs(w[1] / w[0] - 2) < 0.02, `1000 is twice 500 (${w})`);
});

test('a real zero is a thin bar with its number; a missing value is a dashed box with its reason', () => {
  const svg = chartBars(bars([['z', 0, 5], ['m', null, 5, { youtube: 'failed' }]]), { width: 900 });
  const yt = panelOf(svg, 'youtube');
  assert.match(yt, /<rect class="st-bar"[^>]*>/);
  assert.match(yt, /class="val"[^>]*>0</);
  assert.match(yt, /<rect class="st-bar st-miss"/);
  assert.match(yt, /class="ax"[^>]*>failed</);
  assert.equal([...yt.matchAll(/class="st-bar st-miss"/g)].length, 1);
});

test('a missing value with no reason still says why in words (never a silent gap)', () => {
  const svg = chartBars(bars([['m', null, 5]]), { width: 900 });
  assert.match(panelOf(svg, 'youtube'), /class="ax"[^>]*>no number</);
});

test('wide puts the panels side by side, narrow (< 600 px) stacks them; text is not scaled (viewBox = width)', () => {
  const wide = chartBars(LIST, { width: 900 });
  const narrow = chartBars(LIST, { width: 360 });
  assert.match(wide, /data-layout="wide"/);
  assert.match(narrow, /data-layout="narrow"/);
  assert.match(wide, /viewBox="0 -4 900 /);
  assert.match(narrow, /viewBox="0 -4 360 /);
  const h = (svg) => Number(svg.match(/ height="(\d+)"/)[1]);
  assert.ok(h(narrow) > h(wide), 'stacked is taller');
});

test('the chart has a name and a description, and the table view says where every number is', () => {
  const svg = chartBars(LIST, { width: 900 });
  assert.match(svg, /role="img"/);
  assert.match(svg, /<title id="[^"]+">[^<]+<\/title>/);
  assert.match(svg, /<desc id="[^"]+">[^<]*table[^<]*<\/desc>/i, 'points to the table view');
});

test('no colour is written in the markup: tokens only (class names; CSS paints them)', () => {
  const html = [chartBars(LIST, { width: 900 }), chartBars(LIST, { width: 360 }), chartStrip([{ key: 'face', label: 'Your face', values: [1, 2, 3, 4, 5], n: 5, median: 3, q1: 2, q3: 4 }], { width: 800 }), statsTable([])].join('');
  assert.doesNotMatch(html, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(html, /\bstyle=/);
  assert.doesNotMatch(html, /\b(?:fill|stroke|stop-color|color)="(?!none)/);
  assert.doesNotMatch(html, /\b(?:rgb|hsl|oklch)a?\(/i);
});

test('a title from the data can never become markup', () => {
  const hostile = [{ id: 'x', title: '<img src=x onerror=alert(1)>', lang: '', values: { youtube: 5, instagram: 5 }, reasons: {} }];
  for (const out of [chartBars(hostile, { width: 900 }), chartBars(hostile, { width: 360 }), statsTable([{ id: 'x', title: hostile[0].title, lang: '', who: '<b>', days: 1, cells: { youtube: { value: 1, note: null }, instagram: { value: null, note: 'x' }, facebook: { value: null, note: 'x' } } }])]) {
    assert.doesNotMatch(out, /<img/);
    assert.match(out, /&lt;img/);
  }
});

test('niceMax rounds up to 1, 2, 3, 5 or 10 times a power of ten; median handles odd, even and empty', () => {
  assert.equal(niceMax(2400), 3000);
  assert.equal(niceMax(950), 1000);
  assert.equal(niceMax(0), 10);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});

// ---------- strip plot by kind ----------
const GROUPS = [
  { key: 'face', label: 'Your face', values: [800, 1000, 1200, 900, 1100], n: 5, median: 1000, q1: 900, q3: 1100 },
  { key: 'ai', label: 'AI voice', values: [400, 600], n: 2, median: 500, q1: null, q3: null },
  { key: 'voice', label: 'Your voice', values: [], n: 0, median: null, q1: null, q3: null },
];

test('the strip draws one dot per video, a median tick per group, and a middle-half band only from 4 videos', () => {
  const svg = chartStrip(GROUPS, { width: 800 });
  assert.equal([...svg.matchAll(/class="dot"/g)].length, 7);
  assert.equal([...svg.matchAll(/class="med"/g)].length, 2);
  assert.equal([...svg.matchAll(/class="iqr"/g)].length, 1);
});

test('the strip prints the typical value and the number of videos for every group, wide and narrow; an empty group says it has no numbers', () => {
  for (const width of [800, 360]) {
    const svg = chartStrip(GROUPS, { width });
    assert.match(svg, />typical 1,000</);
    assert.match(svg, />5 videos</);
    assert.match(svg, />2 videos</);
    assert.match(svg, /no numbers yet</);
  }
});

test('the strip uses ONE scale for all groups: one set of ticks, no second axis', () => {
  const svg = chartStrip(GROUPS, { width: 800 });
  assert.deepEqual(ticks(svg), ['0', '1,000', '2,000']);
  assert.doesNotMatch(svg, /secondary-axis|axis-right|axis-y2|data-axis="y/);
});

// ---------- the table view ----------
const ROWS = [
  { id: 'a', title: 'First video', lang: '', who: 'Your face', days: 2, cells: { youtube: { value: 1200, note: null }, instagram: { value: null, note: 'not posted' }, facebook: { value: 0, note: null } } },
  { id: 'b', title: 'Gemini mein Gmail', lang: 'hi-Latn', who: 'AI voice', days: 5, cells: { youtube: { value: null, note: 'failed' }, instagram: { value: 450, note: null }, facebook: { value: null, note: 'under 24 h' } } },
];

test('the table has a caption, column headers, one row per video, and a reason in every empty cell', () => {
  const t = statsTable(ROWS);
  assert.match(t, /<caption[^>]*>[^<]+<\/caption>/);
  assert.equal([...t.matchAll(/<th scope="col"/g)].length, 6);
  assert.equal([...t.matchAll(/<tr>/g)].length, 3, 'header + 2 rows');
  for (const word of ['not posted', 'failed', 'under 24 h', '1,200', '450']) assert.ok(t.includes(word), word);
  assert.match(t, /lang="hi-Latn"/);
  assert.match(t, /<div class="tblwrap" tabindex="0" role="region" aria-label="[^"]+"/, 'a table that scrolls sideways on a phone can be reached with the keyboard');
  assert.doesNotMatch(t, /<td[^>]*><\/td>/, 'no blank cell');
});

test('on a phone every number carries a short name (a compact row: title, then Days · YT · IG · FB)', () => {
  const t = statsTable(ROWS);
  for (const label of ['Days', 'YT', 'IG', 'FB']) assert.ok(t.includes(`data-label="${label}"`), label);
  assert.ok(t.includes('<td class="num" data-label="YT">1,200</td>'));
  assert.ok(t.includes('<td class="num st-miss" data-label="IG">not posted</td>'));
});

test('a real zero is printed as 0 in the table', () => {
  assert.match(statsTable(ROWS), /data-label="FB">0</);
});

// ---------- tokens: the chart marks are readable in light and dark ----------
const tokens = fs.readFileSync(path.join(CSS_DIR, 'tokens.css'), 'utf8');
const rules = parseRules(tokens);
const props = (sel) => Object.assign({}, ...rules.filter((r) => r.sel === sel && r.at === '').map((r) => customProps(r.body)));
const light = { ...props(':root'), ...props(':root[data-look="reelpop"]') };
const dark = { ...light, ...props(':root[data-look="reelpop"][data-theme="dark"]') };
const resolve = (map, name, depth = 0) => {
  assert.ok(depth < 12 && map[name] !== undefined, `${name} resolves`);
  const ref = map[name].match(/^var\((--[\w-]+)\)$/);
  return ref ? resolve(map, ref[1], depth + 1) : map[name];
};
const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = (h) => 0.2126 * lin(parseInt(h.slice(1, 3), 16)) + 0.7152 * lin(parseInt(h.slice(3, 5), 16)) + 0.0722 * lin(parseInt(h.slice(5, 7), 16));
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('the chart mark and the 3 series colours are tokens and reach 3:1 against the card in light AND dark', () => {
  const fails = [];
  for (const [theme, map] of [['light', light], ['dark', dark]]) {
    for (const name of ['--pp-chart-mark', '--pp-chart-1', '--pp-chart-2', '--pp-chart-3']) {
      const r = ratio(resolve(map, name), resolve(map, '--pp-surface'));
      if (r < 3) fails.push(`${theme} ${name} ${resolve(map, name)} on ${resolve(map, '--pp-surface')} = ${r.toFixed(2)}`);
    }
    assert.notEqual(resolve(map, '--pp-chart-1'), resolve(map, '--pp-chart-2'), 'series are told apart');
  }
  assert.deepEqual(fails, []);
});

test('stats.css paints the marks with the chart tokens and no other colour source', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'css', 'features', 'stats.css'), 'utf8');
  for (const token of ['--pp-chart-mark', '--pp-chart-grid', '--pp-chart-ref', '--pp-chart-soft']) assert.ok(css.includes(`var(${token})`), token);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
});

test('stats.css: value labels get a halo so the dashed line never runs through a number; titles keep their case; headers do not wrap', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'css', 'features', 'stats.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (sel) => (css.split('}').find((r) => r.includes(sel) && !r.includes('@media')) ?? '');
  const val = rule('.st-chart .val');
  assert.match(val, /paint-order:\s*stroke/);
  assert.match(val, /stroke:\s*var\(--pp-surface\)/);
  assert.match(rule('.st-table .tbl tbody th'), /text-transform:\s*none/);
  assert.match(rule('.st-table .tbl thead th'), /white-space:\s*nowrap/);
});

test('stats.css: on a phone the four tabs wrap instead of being cut off at the edge (inside this page only)', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'css', 'features', 'stats.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.st-stack \.pp-tabs__list\s*\{[^}]*flex-wrap:\s*wrap/);
});
