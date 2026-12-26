// On a phone the tab strip is wider than the screen: the open tab is brought into it, without moving the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { revealTab } from '../public/v5/features/ideas/strip.js';

// a strip from x=0 to x=390 showing `scrollLeft`; the open tab sits at `at` inside the whole strip and is 100 wide
function strip(at, scrollLeft = 0) {
  const row = { scrollLeft, getBoundingClientRect: () => ({ left: 0, right: 390 }) };
  const tab = { getBoundingClientRect: () => ({ left: at - row.scrollLeft, right: at - row.scrollLeft + 100 }) };
  row.querySelector = (sel) => (sel === '[aria-current="page"]' ? tab : null);
  return { row, tab };
}
const inside = ({ row, tab }) => tab.getBoundingClientRect().left >= 0 && tab.getBoundingClientRect().right <= row.getBoundingClientRect().right;

test('the open tab is brought into the strip, from either side', () => {
  for (const [at, from] of [[600, 0], [20, 300], [360, 0]]) {
    const s = strip(at, from);
    revealTab(s.row);
    assert.ok(inside(s), `tab at ${at}, scrolled ${from}: ${s.row.scrollLeft}`);
  }
});

test('a tab already in sight, or no strip, changes nothing', () => {
  const s = strip(100, 40);
  revealTab(s.row);
  assert.equal(s.row.scrollLeft, 40);
  assert.doesNotThrow(() => revealTab(null));
});

test('a tab that ends under the "more tabs" mark at the right edge is brought out of it', () => {
  const s = strip(280); // 280 to 380: inside the strip, but the mark covers the last 26
  revealTab(s.row);
  assert.ok(s.tab.getBoundingClientRect().right <= 390 - 26, `${s.tab.getBoundingClientRect().right}`);
});
