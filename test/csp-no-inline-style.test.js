// 30 Oct 2026: the dashboard's CSP is style-src 'self', so a style="" attribute in markup is blocked in the real app
// (the canvas overlay and the range-preview <video> shipped with them and only the screens smoke caught it).
// Every style lives in public/css; dynamic positions go through the style object (el.style.left = …).
// R4-V2 F3: the same rules also walk public/v2 (JS and HTML), and no JS string may hold a <style> element.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('public/js');
const roots = [root, path.resolve('public/v2')]; // R4-V2 F3
const files = (dir, ext = ['.js']) => (!fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p, ext) : ext.some((x) => p.endsWith(x)) ? [p] : [];
}));
// Comments say "style=" when they explain this rule; data-*-style attributes are not styles.
const withoutComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

test('no style="" attribute in front-end markup (the CSP would block it)', () => {
  const hits = [];
  for (const dir of roots) {
    for (const file of files(dir)) {
      const src = withoutComments(fs.readFileSync(file, 'utf8'));
      for (const m of src.matchAll(/(?<![\w-])style=["'`$]/g)) hits.push(`${path.relative(dir, file)}: …${src.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ')}…`);
    }
  }
  assert.deepEqual(hits, []);
});

test('no setAttribute("style", …) in front-end code', () => {
  const hits = roots.flatMap((dir) => files(dir).filter((file) => /setAttribute\(\s*['"]style['"]/.test(withoutComments(fs.readFileSync(file, 'utf8')))));
  assert.deepEqual(hits.map((f) => path.relative(path.resolve('public'), f)), []);
});

// R4-V2 F3: a <style> element built in JS is blocked by style-src 'self' just like a style attribute.
test('no <style> element inside a JS string in front-end code', () => {
  const hits = roots.flatMap((dir) => files(dir).filter((file) => /<style[\s>]/i.test(withoutComments(fs.readFileSync(file, 'utf8')))));
  assert.deepEqual(hits.map((f) => path.relative(path.resolve('public'), f)), []);
});

// R4-V2 F3: the v2 pages themselves (HTML) carry no style attribute, no <style>, no inline handler and no inline script.
test('public/v2 HTML: no style=, no <style>, no inline on…= handler, no inline <script>', () => {
  const hits = [];
  for (const file of files(path.resolve('public/v2'), ['.html'])) {
    const html = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const rel = path.relative(path.resolve('public'), file);
    if (/\sstyle\s*=/i.test(html)) hits.push(`${rel}: style attribute`);
    if (/<style[\s>]/i.test(html)) hits.push(`${rel}: <style> element`);
    if (/\son[a-z]+\s*=/i.test(html)) hits.push(`${rel}: inline event handler`);
    if (/<script(?![^>]*\bsrc\s*=)[^>]*>[^<\s]/i.test(html)) hits.push(`${rel}: inline <script>`);
  }
  assert.deepEqual(hits, []);
});
