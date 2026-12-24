// P08 S12d: what the real-browser run of the Make screen found in make.css. The rules are read as text (no browser here); the
// sizes come from the run: the "Use a clip from one of my reels" button is 219 px wide, a phone frame is 110 px wide.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const CSS = fs.readFileSync(new URL('../public/v5/css/make.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** [{ media, selector, body }]: every rule, with the text of the @media it sits in (null = always). Brace matched. */
function parse(css, media = null) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth) { depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0; j += 1; }
    const head = css.slice(i, open).trim();
    const body = css.slice(open + 1, j - 1);
    if (head.startsWith('@media')) out.push(...parse(body, head.replace(/^@media\s*/, '')));
    else for (const selector of head.split(',')) out.push({ media, selector: selector.trim().replace(/\s+/g, ' '), body });
    i = j;
  }
  return out;
}
const RULES = parse(CSS);
/** The value of `prop` for `selector` in `media` (the last rule that says it wins); null when none does. */
function value(selector, prop, media = null) {
  let found = null;
  for (const r of RULES.filter((x) => x.selector === selector && x.media === media)) {
    const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(r.body);
    if (m) found = m[1].trim();
  }
  return found;
}
// a size may be a token of tokens.css (--fs-body, --fs-help, --fs-min, --ctl-main): read it as its px value
const TOKENS = Object.fromEntries([...fs.readFileSync(new URL('../public/v5/css/tokens.css', import.meta.url), 'utf8').matchAll(/--([\w-]+):\s*(\d+px)\s*;/g)].map((m) => [m[1], m[2]]));
const px = (v) => { const w = v && /^var\(--([\w-]+)\)$/.exec(v); const t = w ? TOKENS[w[1]] : v; return t && /^-?[\d.]+px$/.test(t) ? Number.parseFloat(t) : null; };
const PHONE = '(max-width: 640px)';

test('the CSS reader finds a nested rule, a plain rule and an absent one', () => {
  assert.equal(value('.make-page .btn.sm', 'height'), '40px');
  assert.equal(value('.mk-keys', 'display', PHONE), 'none');
  assert.equal(value('.mk-keys', 'display'), null);
});

test('F1: the right column of the selected shot is as wide as its longest button (219 px + the card padding), not 210 px', () => {
  const columns = value('.mk-sel', 'grid-template-columns');
  assert.ok(columns, 'the grid has columns');
  const last = columns.trim().split(/\s+(?![^(]*\))/).at(-1); // the last track; spaces inside minmax( ) do not split
  assert.ok(px(last) >= 258, `the third column is ${last}`);
});

test('F1/F2: the side column is one column that no button or paragraph can widen, and its words break rather than leave the card', () => {
  assert.equal(value('.mk-side', 'grid-template-columns'), 'minmax(0, 1fr)');
  assert.equal(value('.mk-side > *', 'min-width'), '0');
  assert.equal(value('.mk-side', 'overflow-wrap'), 'anywhere');
});

test('F4: the start-second field is a 40 px tap target', () => {
  assert.ok(px(value('.mk-reuse input', 'min-height')) >= 40, String(value('.mk-reuse input', 'min-height')));
});

test('F11: no line-card text is under 12 px', () => {
  const classes = ['.mk-why', '.mk-fix', '.mk-off', '.mk-note', '.mk-laptop', '.mk-wait', '.mk-watch a', '.mk-reuse label', '.mk-span-t', '.mk-ds'];
  for (const selector of classes) {
    const size = px(value(selector, 'font-size'));
    assert.ok(size !== null && size >= 12, `${selector} is ${size} px`);
  }
});

test('F3: on a phone the Paper tag is not cut: mixed case, no letter gap, a smaller size, and no ellipsis, in the big frame and on the board', () => {
  for (const frame of ['.mk-bfr', '.mk-fr']) {
    const selector = `.make-page ${frame} .tag.t-riso`;
    assert.equal(value(selector, 'text-transform', PHONE), 'none', selector);
    assert.equal(value(selector, 'letter-spacing', PHONE), '0', selector);
    assert.equal(value(selector, 'overflow', PHONE), 'visible', selector);
    assert.equal(value(selector, 'text-overflow', PHONE), 'clip', selector);
    assert.ok(px(value(selector, 'font-size', PHONE)) >= 10, selector);
  }
});

test('F11: on a phone the AI PICK note drops under its tag instead of becoming a one-word column', () => {
  assert.equal(value('.mk-info .pick', 'flex-wrap', PHONE), 'wrap');
  assert.equal(value('.mk-info .pick > span:not(.k)', 'flex', PHONE), '1 1 100%');
  assert.equal(value('.mk-info .pick > span:not(.k)', 'min-width', PHONE), '0');
});

test('F11: the Watch link breaks in the middle of the sentence, not after one word', () => {
  assert.equal(value('.mk-watch', 'text-wrap'), 'balance');
});

test('F12 (found by the browser run of the headline): the readout row wraps instead of widening the page when its text is long ("3 of 4 shots can go in. 1 needs a change. · nothing left to make" + Fix shot 4)', () => {
  assert.equal(value('.mk-prog', 'flex-wrap'), 'wrap');
  assert.equal(value('.mk-prog', 'white-space'), 'normal');
  assert.equal(value('.mk-prog', 'height'), 'auto');
  assert.ok(px(value('.mk-prog', 'min-height')) >= 40, String(value('.mk-prog', 'min-height')));
  assert.equal(value('.mk-rt', 'min-width'), '0');
});

test('review F7: the "older app" link in the voice row is a 40 px tap target at phone width', () => {
  assert.equal(value('.make-page .mk-vfix .tlink', 'display', PHONE), 'inline-flex');
  assert.ok(px(value('.make-page .mk-vfix .tlink', 'min-height', PHONE)) >= 40, String(value('.make-page .mk-vfix .tlink', 'min-height', PHONE)));
});
