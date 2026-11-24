// Hallmark A2 (colour): the old teleprompter is always full-screen black, in the light and the dark theme. Every text colour on it must
// reach WCAG AA (4.5:1 for normal text). The foot line (0.8rem) was #6b7080 = 4.25:1. Ratios are computed here from the real token values in app.css.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CSS = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'css', 'app.css'), 'utf8');

const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const token = (name) => {
  const m = CSS.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(m, `--${name} is defined as a 6-digit hex colour`);
  return m[1];
};

test('the ratio helper is right on known pairs', () => {
  assert.equal(ratio('#000000', '#ffffff').toFixed(2), '21.00');
  assert.equal(ratio('#6b7080', '#000000').toFixed(2), '4.25');
});

test('every prompter text colour is at least 4.5:1 on the prompter black', () => {
  const bg = token('prompter-bg');
  for (const name of ['prompter-text', 'prompter-secondary', 'prompter-cue', 'prompter-intense', 'prompter-high', 'prompter-calm', 'prompter-st', 'prompter-pz', 'prompter-foot']) {
    assert.ok(ratio(token(name), bg) >= 4.5, `--${name} ${token(name)} on ${bg} is ${ratio(token(name), bg).toFixed(2)}:1`);
  }
});

test('the dark theme does not redefine the prompter palette (it is black in both themes)', () => {
  const darkBlocks = [...CSS.matchAll(/(@media \(prefers-color-scheme: dark\)\s*\{[\s\S]*?\n\}|:root\[data-theme="dark"\]\s*\{[\s\S]*?\n\})/g)].map((m) => m[0]);
  assert.ok(darkBlocks.length >= 1, 'dark blocks were found');
  for (const block of darkBlocks) assert.doesNotMatch(block, /--prompter-/);
});
