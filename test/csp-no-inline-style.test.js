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
const roots = [root, path.resolve('public/v2'), path.resolve('public/v5')]; // R4-V2 F3; App v5 P1A
const files = (dir, ext = ['.js']) => (!fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p, ext) : ext.some((x) => p.endsWith(x)) ? [p] : [];
}));
// Comments say "style=" when they explain this rule; data-*-style attributes are not styles.
// R4-V2 F3: detectors, also run on fixture strings at the end so a weakened pattern fails the test. A body on a later line counts.
const INLINE_SCRIPT = /<script(?![^>]*\bsrc\s*=)[^>]*>\s*[^<\s]/i;
// ways v2 JS could put a stylesheet on the page (setting el.style.prop = … stays allowed, as in v1)
const STYLE_BUILDERS = [/<style[\s>]/i, /createElement\(\s*['"`]style['"`]/, /\.insertRule\(/, /\.cssText\s*\+?=/, /adoptedStyleSheets/, /new\s+CSSStyleSheet\(/];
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

// R4-V2 F3: public/v2 JS must not build a stylesheet either (createElement('style'), insertRule, cssText, adoptedStyleSheets).
test('public/v2 and public/v5 JS build no stylesheet (createElement style, insertRule, cssText, adoptedStyleSheets)', () => {
  const hits = ['public/v2', 'public/v5'].flatMap((d) => files(path.resolve(d)).filter((file) => STYLE_BUILDERS.some((re) => re.test(withoutComments(fs.readFileSync(file, 'utf8'))))).map((f) => path.relative(path.resolve('public'), f)));
  assert.deepEqual(hits, []);
});

test('the detectors catch their fixtures (a multi-line inline script, a built stylesheet) and spare el.style.prop =', () => {
  assert.ok(INLINE_SCRIPT.test('<script>\n  alert(1)\n</script>'));
  assert.ok(INLINE_SCRIPT.test('<script type="module">x()</script>'));
  assert.ok(!INLINE_SCRIPT.test('<script src="/v2/app.js"></script>'));
  assert.ok(!INLINE_SCRIPT.test('<script type="module" src="/v2/app.js">\n</script>'));
  for (const bad of ["document.createElement('style')", 'sheet.insertRule(".a{}")', 'el.style.cssText = "a:b"', 'el.style.cssText += "a:b"', 'document.adoptedStyleSheets = [s]', 'new CSSStyleSheet()', 'h = `<style>a{}</style>`']) {
    assert.ok(STYLE_BUILDERS.some((re) => re.test(bad)), bad);
  }
  for (const ok of ['el.style.left = "4px"', 'el.style.setProperty("--x", "1")', "document.createElement('div')"]) {
    assert.ok(!STYLE_BUILDERS.some((re) => re.test(ok)), ok);
  }
});

// R4-V2 F3: the v2 pages themselves (HTML) carry no style attribute, no <style>, no inline handler and no inline script.
test('public/v2 and public/v5 HTML: no style=, no <style>, no inline on…= handler, no inline <script>', () => {
  const hits = [];
  for (const file of ['public/v2', 'public/v5'].flatMap((d) => files(path.resolve(d), ['.html']))) {
    const html = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const rel = path.relative(path.resolve('public'), file);
    if (/\sstyle\s*=/i.test(html)) hits.push(`${rel}: style attribute`);
    if (/<style[\s>]/i.test(html)) hits.push(`${rel}: <style> element`);
    if (/\son[a-z]+\s*=/i.test(html)) hits.push(`${rel}: inline event handler`);
    if (INLINE_SCRIPT.test(html)) hits.push(`${rel}: inline <script>`);
  }
  assert.deepEqual(hits, []);
});
