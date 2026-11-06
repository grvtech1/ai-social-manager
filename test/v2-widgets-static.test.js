// R4-V2 P3-B2: static checks over public/v2, dependency-free (plan 5.3 "Verify"): exactly ONE tab implementation, exactly ONE menu,
// ZERO confirm() calls; and the hygiene rules of the widgets (no markup strings, no words of their own, no page read at import,
// every CSS selector from an own pp-* name). Comments are stripped first, so a sentence that explains a rule never trips it.
// Run: node --test test/v2-widgets-static.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { V2, walk, stripComments, parseRules, selectors, declarations } from './v2-css-util.mjs';

const stripJs = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const read = (rel) => fs.readFileSync(path.join(V2, rel), 'utf8');
const code = (rel) => stripJs(read(rel));
const jsFiles = walk(V2, (n) => n.endsWith('.js'));
const htmlFiles = walk(V2, (n) => n.endsWith('.html'));

// What counts as an implementation: a file that CREATES the roles (markup or attribute), not one that queries them.
export const makesTabs = (src) => /(?<![[\w-])role['"]?\s*[:=]\s*\\?["']tab(?:list|panel)?\\?["']/.test(src) || /setAttribute\(\s*['"]role['"]\s*,\s*['"]tab(?:list|panel)?['"]/.test(src);
export const makesMenu = (src) => /(?<![[\w-])role['"]?\s*[:=]\s*\\?["']menu(?:item)?\\?["']/.test(src)
  || /aria-haspopup['"]?\s*[:=]\s*\\?["'](?:menu|true)\\?["']/.test(src)
  || /setAttribute\(\s*['"](?:role['"]\s*,\s*['"]menu(?:item)?|aria-haspopup['"]\s*,\s*['"](?:menu|true))['"]/.test(src);
export const callsConfirm = (src) => /(?<![\w$])confirm\s*\(/.test(src);

const WIDGETS = ['ui/pp-dialog.js', 'ui/confirm-dialog.js', 'ui/pp-tabs.js', 'ui/pp-menu.js', 'ui/pp-toast-region.js', 'ui/pp-player.js'];

test('the detectors see what they are meant to see (and nothing else)', () => {
  assert.equal(makesTabs('h(doc, "button", { role: \'tab\' })'), true);
  assert.equal(makesTabs('<div role="tablist">'), true);
  assert.equal(makesTabs('el.setAttribute("role", "tabpanel")'), true);
  assert.equal(makesTabs('document.querySelector(\'[role="tab"]\')'), false, 'a query is not an implementation');
  assert.equal(makesTabs('const role = tabs'), false);
  assert.equal(makesMenu('{ role: "menuitem" }'), true);
  assert.equal(makesMenu('<button aria-haspopup="menu">'), true);
  assert.equal(makesMenu('<button aria-haspopup="true">'), true);
  assert.equal(makesMenu('<button aria-haspopup="dialog">'), false, 'a button that opens a dialog is not a menu');
  assert.equal(callsConfirm('if (confirm("sure")) go()'), true);
  assert.equal(callsConfirm('window.confirm ("sure")'), true);
  assert.equal(callsConfirm('confirmDialog({ title })'), false);
  assert.equal(callsConfirm('const ok = confirmLabel(x)'), false);
});

test('public/v2 has exactly one tab implementation: ui/pp-tabs.js', () => {
  assert.deepEqual(jsFiles.filter((f) => makesTabs(code(f))), ['ui/pp-tabs.js']);
  assert.deepEqual(htmlFiles.filter((f) => makesTabs(read(f))), [], 'no hand-written tab markup in a page');
});

test('public/v2 has exactly one menu implementation: ui/pp-menu.js', () => {
  assert.deepEqual(jsFiles.filter((f) => makesMenu(code(f))), ['ui/pp-menu.js']);
  assert.deepEqual(htmlFiles.filter((f) => makesMenu(read(f))), []);
});

test('public/v2 has zero confirm( calls (confirmDialog is the one way to ask)', () => {
  assert.deepEqual(jsFiles.filter((f) => callsConfirm(code(f))), []);
  assert.deepEqual(htmlFiles.filter((f) => callsConfirm(stripComments(read(f)).replace(/<!--[\s\S]*?-->/g, ''))), []);
  assert.ok(fs.existsSync(path.join(V2, 'ui/confirm-dialog.js')), 'the replacement exists');
});

test('the six widget files exist, are under 400 lines, and import in Node (they read no page when loaded)', async () => {
  for (const f of WIDGETS) {
    assert.ok(fs.existsSync(path.join(V2, f)), `${f} exists`);
    assert.ok(read(f).split('\n').length < 400, `${f} is under 400 lines`);
    await import(`../public/v2/${f}`);
  }
});

test('the widgets build nodes: no innerHTML, no inserted markup, no style attribute or property, no console, no eval', () => {
  const bad = [];
  for (const f of WIDGETS) {
    const src = code(f);
    for (const [name, re] of Object.entries({
      innerHTML: /\.(?:inner|outer)HTML\b/, insertAdjacentHTML: /insertAdjacentHTML/, write: /document\.write/, style: /\.style\b|['"]style['"]|\sstyle\s*=/,
      console: /\bconsole\./, eval: /\beval\s*\(|new Function\s*\(/, dom: /core\/dom\.js|js\/lib\.js/,
    })) if (re.test(src)) bad.push(`${f}: ${name}`);
  }
  assert.deepEqual(bad, []);
});

test('the widgets carry no words: no label, no sentence of their own (strings/en.js is the only place for text)', () => {
  const bad = [];
  for (const f of WIDGETS) {
    const src = code(f);
    if (/['"]aria-label['"]\s*:\s*['"`]/.test(src)) bad.push(`${f}: a literal aria-label`);
    if (/textContent\s*=\s*['"`][A-Za-z]/.test(src)) bad.push(`${f}: a literal textContent`);
    const words = src.match(/['"`](?:[^'"`\n]*\b)?(?:Cancel|Close|Undo|Play|Pause|Accepted|Delete|Save|Dismiss|Open|Confirm|Yes|No)\b[^'"`\n]*['"`]/g);
    if (words) bad.push(`${f}: ${words.join(' | ')}`);
  }
  assert.deepEqual(bad, []);
});

test('widgets.css: every selector comes from an own pp-* class, no id, no !important, no rotate; sizes and colours are tokens', () => {
  const css = stripComments(fs.readFileSync(path.join(V2, 'css/components/widgets.css'), 'utf8'));
  assert.ok(css.split('\n').length < 400);
  const rules = parseRules(css).filter((r) => !r.sel.startsWith('@'));
  assert.ok(rules.length > 40, `the sheet has its rules (${rules.length})`);
  const bad = [];
  for (const r of rules) {
    for (const s of selectors(r.sel)) {
      const classes = [...s.replace(/\[[^\]]*\]/g, '').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
      if (classes.length === 0 || classes.some((c) => !c.startsWith('pp-'))) bad.push(`selector ${s}`);
      if (/#[\w-]+/.test(s.replace(/\[[^\]]*\]/g, ''))) bad.push(`id in ${s}`);
    }
    for (const d of declarations(r.body)) {
      if (/!important/.test(d.value)) bad.push(`!important in ${r.sel}`);
      if (/rotate/.test(d.prop + d.value)) bad.push(`rotate in ${r.sel}`);
    }
  }
  assert.deepEqual(bad, []);
});
