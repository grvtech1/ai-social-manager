// R4-V2 F3: tokens.css is the ONLY place a colour literal or a raw px spacing value may appear in public/v2/css, and every
// var(--x) the other sheets read is defined there. Dependency-free (node built-ins only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cssFiles, parseRules, declarations, customProps, stripComments } from './v2-css-util.mjs';

const files = cssFiles();
const tokensText = files.find((f) => f.file === 'tokens.css')?.text ?? '';
const others = files.filter((f) => f.file !== 'tokens.css');

// Matches #RGB / #RGBA / #RRGGBB / #RRGGBBAA but not an id selector such as #view.
const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F\w])/;
const COLOUR_FN_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const NAMED = ('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral '
  + 'cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred '
  + 'darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite '
  + 'forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen '
  + 'lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray '
  + 'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue '
  + 'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid '
  + 'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon '
  + 'sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white '
  + 'whitesmoke yellow yellowgreen').split(' ');
const NAMED_RE = new RegExp(`\\b(?:${NAMED.join('|')})\\b`, 'i');
// Properties that can carry a colour (and every custom property). Fonts, content, src and the like are not looked at.
const COLOUR_PROPS = /^(?:color|background|background-color|background-image|border(?:-[a-z]+)*|outline(?:-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration(?:-color)?|column-rule(?:-color)?|scrollbar-color|filter|--[\w-]+)$/;
const SPACING_PROPS = /^(?:padding|margin|gap|row-gap|column-gap|inset|top|right|bottom|left|scroll-padding|scroll-margin)(?:-[a-z]+)*$/;

const clean = (v) => v.replace(/"[^"]*"|'[^']*'/g, '').replace(/url\([^)]*\)/g, '').replace(/var\(\s*--[\w-]+/g, 'var(');

function allDeclarations(file) {
  return parseRules(file.text).flatMap((r) => (r.sel.startsWith('@') ? [] : declarations(r.body).map((d) => ({ ...d, where: `${file.file}: ${r.sel}` }))));
}

test('public/v2/css exists with the foundation sheets', () => {
  for (const name of ['v2.css', 'tokens.css', 'base.css', 'layout.css', 'utilities.css', 'bridge.css', 'looks/reelpop.css']) {
    assert.ok(files.some((f) => f.file === name), `${name} exists`);
  }
});

test('no colour literal (hex, rgb(), hsl(), oklch(), named colour) outside tokens.css', () => {
  const hits = [];
  for (const f of others) {
    for (const d of allDeclarations(f)) {
      if (!COLOUR_PROPS.test(d.prop)) continue;
      const v = clean(d.value);
      if (COLOUR_FN_RE.test(v) || NAMED_RE.test(v)) hits.push(`${d.where} { ${d.prop}: ${d.value} }`);
    }
    // a hex colour anywhere in the file (a value, a selector, an at-rule) is wrong
    const loose = stripComments(f.text).replace(/"[^"]*"|'[^']*'/g, '').replace(/url\([^)]*\)/g, '');
    const hex = loose.match(new RegExp(HEX_RE.source, 'g'));
    if (hex) hits.push(`${f.file}: hex ${hex.join(', ')}`);
  }
  assert.deepEqual(hits, []);
});

test('no px in a spacing property (padding, margin, gap, inset, top/right/bottom/left) outside tokens.css: use --pp-space-*', () => {
  const hits = [];
  for (const f of others) {
    for (const d of allDeclarations(f)) {
      if (SPACING_PROPS.test(d.prop) && /\d(?:\.\d+)?px\b/.test(clean(d.value))) hits.push(`${d.where} { ${d.prop}: ${d.value} }`);
    }
  }
  assert.deepEqual(hits, []);
});

test('every var(--x) without a fallback is defined in tokens.css (no look-only or invented names)', () => {
  const defined = new Set(Object.keys(customProps(tokensText)));
  assert.ok(defined.size > 200, 'tokens.css defines the token set');
  const missing = [];
  for (const f of files) {
    const text = stripComments(f.text);
    for (const m of text.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
      if (!m[2] && !defined.has(m[1]) && !m[1].startsWith('--_')) missing.push(`${f.file}: ${m[1]}`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('custom properties set outside tokens.css (look and scope rules) are names tokens.css defines; bridge.css sets only the old v1 names', () => {
  const defined = new Set(Object.keys(customProps(tokensText)));
  const stray = [];
  for (const f of others) {
    if (f.file === 'bridge.css') continue;
    for (const d of allDeclarations(f)) if (d.prop.startsWith('--') && !defined.has(d.prop) && !d.prop.startsWith('--_')) stray.push(`${d.where} { ${d.prop} }`);
  }
  assert.deepEqual(stray, []);
});

test('bridge.css sets only old v1 names and reads only v2 tokens', () => {
  const bridge = files.find((f) => f.file === 'bridge.css')?.text ?? '';
  const defined = new Set(Object.keys(customProps(tokensText)));
  const sets = Object.keys(customProps(bridge));
  assert.ok(sets.length >= 25, 'bridge.css maps the v1 names');
  assert.deepEqual(sets.filter((n) => n.startsWith('--pp-') || n.startsWith('--ed-')), [], 'bridge.css never redefines a v2 token');
  const reads = [...stripComments(bridge).matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
  assert.deepEqual(reads.filter((n) => !defined.has(n)), []);
});
