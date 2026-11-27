// R4-V2 F3: the Reel Pop colour pairs (41 in test/fixtures/v2-contrast-pairs.json) meet WCAG AA in light AND dark,
// read from public/v2/css/tokens.css itself (var() chains resolved here), never from a copy. Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, CSS_DIR, parseRules, customProps } from './v2-css-util.mjs';

const tokens = fs.readFileSync(path.join(CSS_DIR, 'tokens.css'), 'utf8');
const rules = parseRules(tokens);
const find = (sel, at = '') => {
  const hits = rules.filter((x) => x.sel === sel && x.at === at);
  assert.ok(hits.length > 0, `tokens.css has the rule ${at ? `${at} | ` : ''}${sel}`);
  return Object.assign({}, ...hits.map((r) => customProps(r.body)));
};
const LIGHT_SEL = ':root[data-look="reelpop"]';
const DARK_SEL = ':root[data-look="reelpop"][data-theme="dark"]';
const AUTO_AT = '@media (prefers-color-scheme: dark)';
const AUTO_SEL = ':root[data-look="reelpop"]:not([data-theme="light"])';

const primitives = find(':root');
const light = { ...primitives, ...find(LIGHT_SEL) };
const dark = { ...light, ...find(DARK_SEL) };

function resolve(map, name, depth = 0) {
  assert.ok(depth < 12, `${name}: var() chain too deep`);
  const v = map[name];
  assert.ok(v !== undefined, `${name} is not defined in tokens.css`);
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  return ref ? resolve(map, ref[1], depth + 1) : v;
}
const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => 0.2126 * lin(parseInt(hex.slice(1, 3), 16)) + 0.7152 * lin(parseInt(hex.slice(3, 5), 16)) + 0.0722 * lin(parseInt(hex.slice(5, 7), 16));
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'v2-contrast-pairs.json'), 'utf8'));

test('the fixture holds the 41 Reel Pop pairs from the designer table', () => {
  assert.equal(fixture.look, 'reelpop');
  assert.equal(fixture.pairs.length, 41);
  for (const p of fixture.pairs) assert.ok(p.min === 4.5 || p.min === 3, `${p.fg} on ${p.bg}: min is 4.5 (text) or 3 (non-text)`);
});

test('every pair meets its ratio in light and in dark (4.5 text, 3 non-text)', (t) => {
  const fails = [];
  let lowest = { r: Infinity };
  const all = [...fixture.pairs, ...fixture.bridgePairs]; // 41 designer pairs + the pairs F3 added for the bridge and the chrome
  for (const [theme, map] of [['light', light], ['dark', dark]]) {
    for (const p of all) {
      const fg = resolve(map, p.fg);
      const bg = resolve(map, p.bg);
      assert.match(fg, /^#[0-9a-fA-F]{6}$/, `${p.fg} (${theme}) resolves to a 6-digit hex, got ${fg}`);
      assert.match(bg, /^#[0-9a-fA-F]{6}$/, `${p.bg} (${theme}) resolves to a 6-digit hex, got ${bg}`);
      const r = ratio(fg, bg);
      if (r < lowest.r) lowest = { r, text: `${p.fg} on ${p.bg} (${theme}) ${fg} / ${bg}` };
      if (r < p.min) fails.push(`${theme}: ${p.fg} ${fg} on ${p.bg} ${bg} = ${r.toFixed(2)} (needs ${p.min})`);
    }
  }
  t.diagnostic(`contrast pairs checked = ${fixture.pairs.length} designer + ${fixture.bridgePairs.length} added = ${all.length} x 2 themes = ${all.length * 2}, fails = ${fails.length}, lowest = ${lowest.r.toFixed(2)} (${lowest.text})`);
  assert.deepEqual(fails, []);
});

test('the dark theme from the device preference is the same set as the one from the switch', () => {
  const viaSwitch = find(DARK_SEL);
  const viaDevice = find(AUTO_SEL, AUTO_AT);
  assert.deepEqual(viaDevice, viaSwitch);
});

test('dark only overrides names that light defines (no dark-only token)', () => {
  const stray = Object.keys(find(DARK_SEL)).filter((n) => !(n in light));
  assert.deepEqual(stray, []);
});

test('token count', (t) => {
  const names = new Set(Object.keys(customProps(tokens)));
  t.diagnostic(`custom properties defined in tokens.css = ${names.size}`);
  assert.ok(names.size > 200);
});

// ── Auto dark: system-preference selector is correct and light choice overrides ─
test('system-dark block lives inside the prefers-color-scheme media query', () => {
  // find() throws if no rule matches — a missing block fails here
  const block = find(AUTO_SEL, AUTO_AT);
  assert.ok(Object.keys(block).length > 0, 'system-dark block must define at least one token');
});

test('system-dark selector contains :not([data-theme="light"]) so an explicit light choice is never overridden', () => {
  assert.ok(AUTO_SEL.includes(':not([data-theme="light"])'),
    `AUTO_SEL must exclude the light attribute; got: ${AUTO_SEL}`);
  // Verify there is NO rule that APPLIES when data-theme=light inside the dark media query
  // (:not([data-theme="light"]) is fine — it excludes light; a bare [data-theme="light"] would apply it)
  const lightPositive = rules.find((r) =>
    r.at === AUTO_AT &&
    r.sel.includes('[data-theme="light"]') &&
    !r.sel.includes(':not([data-theme="light"])'),
  );
  assert.equal(lightPositive, undefined, 'tokens.css must not contain a bare [data-theme="light"] rule inside the dark media query');
});
