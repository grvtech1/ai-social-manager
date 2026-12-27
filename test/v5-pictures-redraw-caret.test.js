// UI3 step 9 (S4): when the page changes the text of the box he has in use (another tab changed it and he has typed nothing), the caret stays where
// the same words are. Pure: the old text, the new text and the caret in, the new caret out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { caretAfter, patchBox } from '../public/v5/features/pictures/picture.redraw.js';

test('a change after the caret leaves the caret where it was', () => {
  assert.equal(caretAfter('AI se kaam', 'AI se kaam badhao', 3), 3);
});

test('a change before the caret moves the caret with the words it was in', () => {
  assert.equal(caretAfter('kaam badhao', 'AI se kaam badhao', 4), 4 + 6);
});

test('a caret at the end stays at the end', () => {
  assert.equal(caretAfter('abc', 'abcdef', 3), 3);
  assert.equal(caretAfter('abc', 'xyzabc', 3), 6);
});

test('a caret inside the part that was replaced goes to where the replacement starts; the result is always inside the text', () => {
  assert.equal(caretAfter('hello big world', 'hello world', 8), 6);
  assert.equal(caretAfter('abc', '', 3), 0);
  assert.equal(caretAfter('', 'abc', 0), 0);
  assert.equal(caretAfter('abcdef', 'ab', 99), 2);
});

/** A box as the browser has it: a tick and a number box have no caret, and asking one to place it throws. */
const box = (type, extra = {}) => ({
  nodeName: 'INPUT', type, selectionStart: null, selectionEnd: null,
  setSelectionRange() { throw new Error(`InvalidStateError: ${type} does not support selection`); }, ...extra,
});
const markup = (attrs) => ({ hasAttribute: (n) => n in attrs, getAttribute: (n) => attrs[n] ?? null });

test('a tick or radio button that has the focus is only set on or off: it has no words and no caret', () => {
  for (const type of ['checkbox', 'radio']) {
    const on = box(type, { value: 'on', checked: false });
    patchBox(on, markup({ checked: '' }), true, { now: false });
    assert.deepEqual([on.checked, on.value], [true, 'on'], type);
    const off = box(type, { value: 'on', checked: true });
    patchBox(off, markup({}), false, { now: false });
    assert.deepEqual([off.checked, off.value], [false, 'on'], `${type} out of use`);
  }
});

test('a box in use without a caret takes the new words and is not given one', () => {
  const number = box('number', { value: '1' });
  patchBox(number, markup({ value: '2' }), true, { now: false });
  assert.equal(number.value, '2');
});
