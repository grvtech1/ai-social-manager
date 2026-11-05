// Wave E-B: static analysis of dark-mode token coverage, contrast ratios,
// and index.html CSP hygiene. No server needed — reads source files only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ── Hex-colour regex ──────────────────────────────────────────────────────────
// Matches #RGB / #RGBA / #RRGGBB / #RRGGBBAA that are NOT followed by more hex
// or identifier chars (which would make them CSS ID selectors like #view).
const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F\w])/g;

/**
 * Strip CSS block comments, then strip the *content* of every :root{} block
 * (leaves the selector and braces in place so the surrounding structure is
 * preserved). Returns the text of everything outside :root{} blocks — this is
 * what we search for stray hex colour literals.
 */
function outsideRootContent(css) {
  // Strip comments first so /* #aabbcc */ inside :root does not confuse the brace counter
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '/* */');

  let result = '';
  // Matches ":root" followed by optional attribute/pseudo qualifiers up to the opening brace
  const rootRe = /:root(?:[^{]*)\{/g;
  let lastIdx = 0;
  let m;
  while ((m = rootRe.exec(noComments)) !== null) {
    // Everything before (and including) the opening "{" of this :root block
    result += noComments.slice(lastIdx, m.index + m[0].length);
    // Skip over the block's content with brace-depth tracking
    let depth = 1;
    let j = m.index + m[0].length;
    while (j < noComments.length && depth > 0) {
      if (noComments[j] === '{') depth++;
      else if (noComments[j] === '}') depth--;
      j++;
    }
    result += '/* root-content stripped */}';
    lastIdx = j;
    rootRe.lastIndex = lastIdx;
  }
  result += noComments.slice(lastIdx);
  return result;
}

// ── WCAG contrast helpers ─────────────────────────────────────────────────────
function sRGBToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function lum(hex6) {
  const r = parseInt(hex6.slice(1, 3), 16);
  const g = parseInt(hex6.slice(3, 5), 16);
  const b = parseInt(hex6.slice(5, 7), 16);
  return 0.2126 * sRGBToLinear(r) + 0.7152 * sRGBToLinear(g) + 0.0722 * sRGBToLinear(b);
}

function contrast(a, b) {
  const [hi, lo] = lum(a) > lum(b) ? [lum(a), lum(b)] : [lum(b), lum(a)];
  return (hi + 0.05) / (lo + 0.05);
}

// ── Test: no hardcoded hex outside :root ─────────────────────────────────────
// R4-V2 F3: every sheet in public/css is scanned (it was 9 of 15). The two editor sheets predate the rule; their count may only
// go down: the count must EQUAL the number below (a ratchet). Remove a literal and the test tells you to lower the number.
const HEX_ALLOWLIST = { 'editor.css': 27, 'editor-workspace.css': 10 };
const CSS_FILES = fs.readdirSync(path.join(root, 'public/css')).filter((f) => f.endsWith('.css')).sort().map((f) => `public/css/${f}`);

test('no hex colour literals outside :root blocks in any stylesheet', () => {
  assert.ok(CSS_FILES.length >= 1, `public/css sheets are scanned (${CSS_FILES.length})`);
  for (const rel of CSS_FILES) {
    const file = path.join(root, rel);
    const css = fs.readFileSync(file, 'utf8');
    const outside = outsideRootContent(css);
    const matches = [...outside.matchAll(HEX_RE)];
    const allowed = HEX_ALLOWLIST[path.basename(rel)] ?? 0;
    assert.equal(
      matches.length,
      allowed,
      matches.length < allowed
        ? `${rel} now has ${matches.length} hardcoded hex colours outside :root (allowed ${allowed}): lower its number in HEX_ALLOWLIST to ${matches.length}`
        : `${rel} contains ${matches.length} hardcoded hex colours outside :root (allowed ${allowed}): ${matches.map((m) => m[0]).join(', ')}`,
    );
  }
});

// ── Test: index.html loads theme-boot.js in <head> before the stylesheet ──────
test('index.html loads theme-boot.js in <head> before app.css', () => {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const headMatch = /<head>([\s\S]*?)<\/head>/i.exec(html);
  assert.ok(headMatch, 'index.html is missing a <head> element');
  const head = headMatch[1];
  assert.ok(head.includes('theme-boot.js'), '<head> must contain a script tag for theme-boot.js');
  const bootIdx = head.indexOf('theme-boot.js');
  const cssIdx = head.indexOf('app.css');
  assert.ok(cssIdx > -1, '<head> must link to app.css');
  assert.ok(bootIdx < cssIdx, 'theme-boot.js script must appear before the app.css link to avoid a flash');
});

// ── Test: index.html has no inline scripts or style attributes (CSP) ─────────
test('index.html has no inline script blocks or style= attributes (CSP: script-src self, style-src self)', () => {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  // A <script> without a src attribute and with non-empty content = inline script
  const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc\s*=)[^>]*>[^<\s]/g)];
  assert.equal(inlineScripts.length, 0, `index.html has ${inlineScripts.length} inline <script> block(s)`);
  // style="..." attributes anywhere in the HTML
  const inlineStyles = [...html.matchAll(/\bstyle\s*=/g)];
  assert.equal(inlineStyles.length, 0, `index.html has ${inlineStyles.length} inline style= attribute(s)`);
});

// ── Test: dark-mode contrast, read from app.css itself ───────────────────────
// Both dark blocks (the device's preference and the switch's data-theme="dark") are read from the stylesheet, so a
// changed value is checked as it is, never against a copy kept here.
function tokenBlock(css, selectorRe) {
  const m = css.match(selectorRe);
  assert.ok(m, `token block ${selectorRe} found`);
  return Object.fromEntries([...m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()]));
}

test('dark mode: both dark blocks match, and text, status colours and button ink pass WCAG AA', () => {
  const css = fs.readFileSync(path.join(root, 'public/css/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const viaDevice = tokenBlock(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([\s\S]*?)\n\s*\}/);
  const viaSwitch = tokenBlock(css, /:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);
  assert.deepEqual(viaSwitch, viaDevice, 'the switch and the device preference give the same dark theme');
  const t = viaSwitch;
  const pairs = [
    ['--text', '--bg', 4.5], ['--text', '--surface', 4.5], ['--text-2', '--surface', 4.5],
    ['--muted', '--surface', 4.5], ['--muted', '--surface-2', 4.5],
    ['--accent', '--surface', 4.5], ['--accent', '--accent-bg', 4.5], ['--accent-ink', '--accent', 4.5], ['--on-accent', '--accent', 4.5],
    ['--good', '--good-bg', 4.5], ['--warn', '--warn-bg', 4.5], ['--bad', '--bad-bg', 4.5], ['--text', '--info-bg', 4.5],
  ];
  for (const [fg, bg, min] of pairs) {
    assert.match(t[fg] ?? '', /^#[0-9a-fA-F]{6}$/, `${fg} is set for dark`);
    assert.match(t[bg] ?? '', /^#[0-9a-fA-F]{6}$/, `${bg} is set for dark`);
    const r = contrast(t[fg], t[bg]);
    assert.ok(r >= min, `${fg} ${t[fg]} on ${bg} ${t[bg]}: ${r.toFixed(2)} (need ${min})`);
  }
});
