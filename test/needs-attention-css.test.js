// R4-W1 (W1-D item 5): "Needs attention" has its own CSS (a calm card, rows with a left badge, no bullets) and no longer
// borrows .compare-providers; the unused .home-quicklinks rule is gone. Dependency-free: reads the sources as text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (...p) => fs.readFileSync(path.join(pub, ...p), 'utf8');
const rules = (css, selector) => [...css.matchAll(/(?<=^|\})\s*([^{}]*)\{([^}]*)\}/g)].filter((m) => m[1].split(',').some((s) => s.trim().startsWith(selector))).map((m) => m[2]);

test('app.css has a .needs-attention rule and a .needs-list rule: no bullets, a gap, only existing tokens', () => {
  const css = read('css', 'app.css');
  assert.ok(rules(css, '.needs-attention').length >= 1, '.needs-attention');
  const list = rules(css, '.needs-list').join('\n');
  assert.match(list, /list-style:\s*none/);
  assert.match(list, /gap:\s*var\(--space-\d\)/);
  const mine = [...rules(css, '.needs-attention'), ...rules(css, '.needs-list')].join('\n');
  assert.doesNotMatch(mine, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'no new colour values');
  for (const m of mine.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(new RegExp(`\\n\\s*${m[1]}\\s*:`).test(css), `${m[1]} is defined`);
});

test('the Needs attention list no longer borrows compare-providers', () => {
  assert.doesNotMatch(read('js', 'views', 'overview.js'), /compare-providers/);
});

test('the unused .home-quicklinks rule is removed from home.css (nothing uses it)', () => {
  assert.doesNotMatch(read('css', 'home.css'), /home-quicklinks/);
  for (const f of fs.readdirSync(path.join(pub, 'js', 'views'))) assert.doesNotMatch(read('js', 'views', f), /home-quicklinks/, f);
});
