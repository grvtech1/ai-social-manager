// App v5: typing in the top bar's search from another screen shows the matches on Videos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchNav } from '../public/v5/core/search-nav.js';

const at = (hash) => ({ location: { hash } });

test('typing on Home, Results or a video opens Videos; on Videos, and with nothing typed, the address stays', () => {
  for (const hash of ['', '#/home', '#/results', '#/post/abc', '#preflight']) {
    const win = at(hash);
    createSearchNav({ win })('gem');
    assert.equal(win.location.hash, '#/videos', hash);
  }
  for (const [hash, text] of [['#/videos', 'gem'], ['#/videos?x=1', 'gem'], ['#/home', ''], ['#/home', '  ']]) {
    const win = at(hash);
    createSearchNav({ win })(text);
    assert.equal(win.location.hash, hash);
  }
});

test('every new search from Home goes to Videos again', () => {
  const win = at('#/home');
  const search = createSearchNav({ win });
  search('g');
  win.location.hash = '#/home';
  search('ge');
  assert.equal(win.location.hash, '#/videos');
});

test('a screen with unsaved work asks once, not at every letter; Enter, or a new search, asks again', () => {
  const win = at('#/settings');
  let asked = 0;
  Object.defineProperty(win.location, 'hash', { get: () => '#/settings', set: () => { asked += 1; } }); // he says no: the address never changes
  const registered = () => false; // the registry hands back the one function the screen registered
  const search = createSearchNav({ win, guard: () => registered });
  for (const text of ['g', 'ge', 'gem']) search(text);
  assert.equal(asked, 1);
  search('gem', { enter: true });
  assert.equal(asked, 2);
  search('');
  search('x');
  assert.equal(asked, 3);
});

// The Post screen registers its guard even while nothing is unsaved: the guard is one per visit of a page, not "work is waiting".
test('left a guarded screen and came back to it: typing opens Videos again', () => {
  const win = at('#/post/abc');
  let guard = () => true;
  const search = createSearchNav({ win, guard: () => guard });
  search('g');
  assert.equal(win.location.hash, '#/videos');
  win.location.hash = '#/post/abc'; // back to the same video: the screen is mounted anew, with its own guard
  guard = () => true;
  search('gem');
  assert.equal(win.location.hash, '#/videos');
});
