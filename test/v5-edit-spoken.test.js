// The word that is spoken while Play runs (public/v5/features/edit/spoken.js): it is marked in the text, and the text follows when it leaves the window. A stand-in page
// of lines of 100 px each, two words a line; made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpoken, spokenAt } from '../public/v5/features/edit/spoken.js';

/** starts of twelve words, one a second; words 4 and 5 are cut. */
const STARTS = [0, 1, 2, 3, null, null, 4, 5, 6, 7, 8, 9];

/** A page of `height` px, its text from 0 on; lines of 100 px. `cover`: px at the top hidden by the player (one column). */
function desk({ height = 250, cover = 0, starts = STARTS } = {}) {
  const win = { scrollY: 0, innerHeight: height, matchMedia: () => ({ matches: cover > 0 }), getComputedStyle: (el) => ({ scrollMarginTop: el.line === undefined ? '0px' : `${cover}px`, scrollMarginBottom: '0px' }) };
  const marks = new Set();
  const moves = [];
  const state = { clock: { starts }, doc: { words: starts.map((_, i) => ({ i, line: Math.floor(i / 2) })) }, gone: false, quiet: false };
  const go = (top) => { win.scrollY = Math.max(0, top); moves.push(win.scrollY); };
  const lineEl = (k) => ({ line: k, scrollIntoView: ({ block }) => go(block === 'center' ? k * 100 + 50 - height / 2 : k * 100 - cover) });
  const wordEl = (i) => ({
    classList: { add: (c) => marks.add(`${i}.${c}`), remove: (c) => marks.delete(`${i}.${c}`) },
    getBoundingClientRect: () => ({ top: Math.floor(i / 2) * 100 + 30 - win.scrollY, bottom: Math.floor(i / 2) * 100 + 60 - win.scrollY }),
    closest: () => lineEl(Math.floor(i / 2)), scrollIntoView() {},
  });
  const select = (css) => {
    const [, word] = /\[data-w="(\d+)"\]/.exec(css) ?? [];
    const [, line] = /\[data-line="(\d+)"\]/.exec(css) ?? [];
    if (state.gone) return null;
    return word !== undefined ? wordEl(Number(word)) : lineEl(Number(line));
  };
  const spoken = createSpoken({ select, win, state: () => state, busy: () => state.quiet });
  return { spoken, win, marks, moves, state, said: () => [...marks] };
}

test('the word heard at a second of the video: the last one that has begun, in the order of the video', () => {
  const at = (t) => spokenAt({ starts: STARTS }, t);
  assert.equal(at(0.4), 0);
  assert.equal(at(2.999999), 3, 'a hair before counts');
  assert.equal(at(3.9), 3, 'in the pause it stays');
  assert.equal(at(4), 6, 'over what is cut');
  assert.equal(at(100), 11);
  assert.equal(spokenAt({ starts: [0.4, 1] }, 0.1), null, 'before the first word');
  assert.equal(spokenAt({ starts: [5, 6, 0, 1] }, 2), 3, 'a point he moved to the front is heard first');
});

test('one word is marked at a time, and not again for each frame', () => {
  const { spoken, said, state } = desk();
  spoken.at(0.2);
  assert.deepEqual(said(), ['0.now']);
  spoken.at(1.1);
  assert.deepEqual(said(), ['1.now']);
  state.quiet = true; // something else is heard now (lines that are cut)
  spoken.at(1.2);
  assert.deepEqual(said(), []);
});

test('the text was drawn again: the word has its mark again, also at its new number', () => {
  const { spoken, said, marks, state } = desk();
  spoken.at(4.1);
  marks.clear();
  spoken.drawn();
  assert.deepEqual(said(), ['6.now']);
  state.gone = true; // another tab shows no words
  spoken.drawn();
  spoken.at(5.1);
});

test('nothing is marked before he played or moved the player', () => {
  const { spoken, said } = desk();
  spoken.drawn();
  assert.deepEqual(said(), []);
});

test('while it plays the text follows when the word leaves the window; it stays when the word is in it', () => {
  const { spoken, moves } = desk();
  spoken.playing(true);
  for (const t of [0, 1, 2, 3]) spoken.at(t);
  assert.deepEqual(moves, [], 'lines 0 and 1 stand in the window');
  spoken.at(6); // line 4
  assert.deepEqual(moves, [325], 'its sentence comes to the middle');
  spoken.at(7);
  assert.equal(moves.length, 1);
});

test('paused, or moved by hand, it follows nothing', () => {
  const { spoken, moves } = desk();
  spoken.at(9);
  spoken.playing(true); spoken.playing(false);
  spoken.at(8);
  assert.deepEqual(moves, []);
});

test('he scrolls while it plays: the text stays where he is, until the word is in the window again or he presses Play', () => {
  const { spoken, win, moves } = desk();
  spoken.playing(true);
  spoken.at(0);
  win.scrollY = 300; // his own
  spoken.at(1);
  spoken.at(2);
  assert.deepEqual(moves, []);
  spoken.at(6); // line 4 at 400 px is in his window: it goes on from here
  win.scrollY = 300;
  assert.deepEqual(moves, []);
  spoken.at(9); // line 5: 530 to 560, his window ends at 550
  assert.deepEqual(moves, [425]);
  win.scrollY = 0;
  spoken.at(8);
  assert.equal(moves.length, 1);
  spoken.playing(true);
  spoken.at(9);
  assert.equal(moves.length, 2, 'Play again');
});

test('in one column the word is not left behind the player', () => {
  const { spoken, win, moves } = desk({ height: 600, cover: 190 });
  win.scrollY = 0;
  spoken.playing(true);
  spoken.at(6); // line 3 of 100 px each: at 330, under the player
  assert.deepEqual(moves, []);
  win.scrollY = 200;
  spoken.playing(true);
  spoken.at(6.5);
  spoken.at(7.1); // line 4 at 230 px: in sight
  assert.deepEqual(moves, []);
  win.scrollY = 300;
  spoken.playing(true);
  spoken.at(8.1); // line 5 at 230 px
  spoken.at(7.1); // line 4 at 130 px: behind the player
  assert.deepEqual(moves, [210]);
});

test('while he writes in a field the page stays', () => {
  const { spoken, moves, win } = desk();
  win.document = { activeElement: { matches: () => true } };
  spoken.playing(true);
  spoken.at(9);
  assert.deepEqual(moves, []);
});
