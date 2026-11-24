// Hallmark A4: the Hallmark findings F3 (headings wrap in balanced lines) and F6 (numbers in tables and counters use equal-width digits).
// Neither changes the box of anything: text-wrap only changes where a long heading breaks; tabular-nums only changes digit width (no layout shift).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cssFiles, parseRules } from './v2-css-util.mjs';

const rulesOf = (file) => parseRules(cssFiles().find((f) => f.file === file).text);
const has = (file, selector, decl) => rulesOf(file).some((r) => (r.sel === selector || r.sel.split(',').map((s) => s.trim()).includes(selector)) && decl.test(r.body));

const BALANCE = /text-wrap:\s*balance/;
const TABULAR = /font-variant-numeric:\s*tabular-nums/;

test('three heading rules wrap in balanced lines (base, sheet head, bridge headings)', () => {
  assert.ok(has('base.css', 'h1, h2, h3', BALANCE) || rulesOf('base.css').some((r) => /\bh1\b/.test(r.sel) && BALANCE.test(r.body)), 'page headings in base.css');
  assert.ok(has('components/shell.css', '.pp-sheet-head h2', BALANCE), 'sheet heading');
  assert.ok(has('features/bridges.css', '[data-kind="v2"] .pp-bridge :is(h2, h3)', BALANCE), 'bridge headings');
});

const NUMERIC = [
  ['components/shell.css', '.pp-keys-table'],
  ['components/widgets.css', '.pp-player__time'],
  ['features/automations.css', '[data-kind="v2"] .au-table'],
  ['features/posts.css', '[data-kind="v2"] .pp-count'],
  ['features/settings.css', '[data-kind="v2"] .pp-set-table'],
  ['features/settings.css', '[data-kind="v2"] .pp-set-stat__value'],
  ['features/stats.css', '[data-kind="v2"] .st-table .tbl'],
  ['features/stats.css', '[data-kind="v2"] .st-table .tbl thead th'],
  ['features/automations.css', '[data-kind="v2"] .au-table thead th'],
  ['features/automations.css', '[data-kind="v2"] .au-table tbody th'],
  ['looks/reelpop.css', ':root[data-look="reelpop"] .count'],
];

for (const [file, selector] of NUMERIC) {
  test(`numbers use equal-width digits: ${selector} (${file})`, () => {
    assert.ok(has(file, selector, TABULAR), `${selector} should set font-variant-numeric: tabular-nums`);
  });
}
