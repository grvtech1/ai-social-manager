// App v5 P1A: redrawing the board keeps keyboard focus on the same button and skips a redraw when nothing changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { focusKeyOf, createRedraw } from '../public/v5/core/redraw.js';

const button = (dataset) => ({ dataset, focused: 0, focus() { this.focused += 1; } });

function fakeSlot(markup) {
  const slot = {
    writes: 0,
    buttons: [],
    contains: (el) => slot.buttons.includes(el),
    querySelectorAll: () => slot.buttons,
  };
  let html = '';
  Object.defineProperty(slot, 'innerHTML', { get: () => html, set: (v) => { html = v; slot.writes += 1; slot.buttons = markup(v); } });
  return slot;
}

test('focusKeyOf: a "see all" button and the retry button have stable keys; anything else has none', () => {
  assert.equal(focusKeyOf(button({ more: 'ready' })), 'more:ready');
  assert.equal(focusKeyOf(button({ retry: '' })), 'retry');
  assert.equal(focusKeyOf(button({})), null);
  assert.equal(focusKeyOf(null), null);
});

test('createRedraw: the same markup again is not written (focus stays where it is)', () => {
  const slot = fakeSlot(() => []);
  const doc = { activeElement: null };
  const draw = createRedraw(slot, doc);
  assert.equal(draw('<p>a</p>'), true);
  assert.equal(draw('<p>a</p>'), false);
  assert.equal(draw('<p>b</p>'), true);
  assert.equal(slot.writes, 2);
});

test('createRedraw: when the markup changes, focus returns to the button with the same key', () => {
  const before = button({ more: 'scripts' });
  const slot = fakeSlot(() => [after]);
  const after = button({ more: 'scripts' });
  slot.buttons = [before];
  const doc = { activeElement: before };
  const draw = createRedraw(slot, doc);
  draw('<button data-more="scripts">See all 5</button>');
  assert.equal(after.focused, 1);
});

test('createRedraw: focus outside the board is left alone; a vanished button is not an error', () => {
  const outside = button({ more: 'scripts' });
  const next = button({ more: 'scripts' });
  const slot = fakeSlot(() => [next]);
  const draw = createRedraw(slot, { activeElement: outside });
  draw('<x>');
  assert.equal(next.focused, 0);
  const inside = button({ retry: '' });
  slot.buttons = [inside];
  const draw2 = createRedraw(slot, { activeElement: inside });
  assert.doesNotThrow(() => draw2('<none>')); // the new markup has no retry button
});
