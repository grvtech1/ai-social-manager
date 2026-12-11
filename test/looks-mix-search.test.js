// P1D D1: the search behind Mix looks for me: its memo key, its price for a blank line, and its running time on a long video.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-mix-search.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS } from '../src/looks/catalog.js';
import { LIMITS } from '../src/looks/limits.js';
import { mixLooks } from '../src/looks/mix.js';
import { stateKey, unassignedPrice } from '../src/looks/mix-search.js';
import { allAvailable, onlyAvailable, lines, deepFreeze } from './looks-rules-helpers.js';

const ROLES = ['hook', 'context', 'demo', 'explanation', 'takeaway', 'cta'];
const long = (n) => lines(...Array.from({ length: n }, (_, i) => ROLES[i % ROLES.length]));
const mix = (over) => mixLooks({ looks: LOOKS, locked: [], limits: LIMITS, ...over });
// The longest recording the app accepts is 200 sentences (recording-package.js MAX_LINES). The search is linear in the number of
// lines (about 200 x 7 x 8 states), so it takes tens of milliseconds; 1500 ms leaves a wide margin for a busy laptop that several
// builders share, while a blow-up (millions of states) would take many seconds or run out of memory.
const BOUND_MS = 1500;
const timed = (fn) => { const t0 = performance.now(); const out = fn(); return { out, ms: performance.now() - t0 }; };

test('stateKey: two different states never share a key, whatever the look is called', () => {
  const tail = [null, 'clip', 'face'];
  const keys = new Set([
    stateKey(1, { prev: null, tail, clips: 0 }, true),
    stateKey(1, { prev: 'null', tail, clips: 0 }, true),
    stateKey(1, { prev: 'a,b', tail, clips: 0 }, true),
    stateKey(1, { prev: 'a', tail, clips: 0 }, true),
    stateKey(1, { prev: 'a|b', tail, clips: 0 }, true),
    stateKey(1, { prev: 'face', tail, clips: 0 }, true),
    stateKey(1, { prev: 'face', tail, clips: 1 }, true),
    stateKey(1, { prev: 'face', tail: ['face', 'face', 'face'], clips: 0 }, true),
    stateKey(1, { prev: 'face', tail: ['clip', 'face', 'face'], clips: 0 }, true),
    stateKey(1, { prev: 'face', tail: ['face', 'face', 'clip'], clips: 0 }, true),
    stateKey(2, { prev: 'face', tail, clips: 0 }, true),
  ]);
  assert.equal(keys.size, 11);
  assert.equal(stateKey(3, { prev: 'face', tail: ['x', 'y', 'z'], clips: 2 }, true), stateKey(3, { prev: 'face', tail: ['p', 'q', 'r'], clips: 2 }, true), 'looks that are not a clip look the same to the clip rules');
});

test('stateKey: without clip rules the clips picked and the last looks do not matter, only the line and the previous look', () => {
  assert.equal(stateKey(4, { prev: 'face', tail: ['clip', 'face', 'text'], clips: 5 }, false), stateKey(4, { prev: 'face', tail: [], clips: 0 }, false));
  assert.notEqual(stateKey(4, { prev: 'face', tail: [], clips: 0 }, false), stateKey(4, { prev: 'text', tail: [], clips: 0 }, false));
});

test('unassignedPrice: a blank line always costs more than every match a video could have (two per line)', () => {
  for (const n of [0, 1, 10, 200, 1000, 5000]) assert.ok(unassignedPrice(n) > 2 * n, String(n));
});

test('200 lines with every look available: fast, and no two neighbours match', () => {
  const ls = long(200);
  const { out, ms } = timed(() => mix({ lines: ls, availability: allAvailable() }));
  assert.ok(ms < BOUND_MS, `took ${ms} ms`);
  assert.equal(out.assignments.length, 200);
  assert.ok(out.assignments.every((a, i) => i === 0 || a.look !== out.assignments[i - 1].look));
  assert.deepEqual([...out.notes], []);
});

test('200 lines with his picks every 7th line: fast, and no match', () => {
  const ls = long(200);
  const locked = deepFreeze(ls.filter((l, i) => i % 7 === 3).map((l, n) => ({ lineId: l.lineId, look: ['face', 'text', '3d'][n % 3] })));
  const { out, ms } = timed(() => mix({ lines: ls, availability: allAvailable(), locked }));
  assert.ok(ms < BOUND_MS, `took ${ms} ms`);
  assert.equal(out.assignments.length, 200 - locked.length);
  assert.ok(out.notes.every((n) => !/neighbour/.test(n)), out.notes.join('|'));
});

test('200 lines with only AI clips and Text card (matches must remain): fast, and the clip limits are named', () => {
  const ls = long(200);
  const { out, ms } = timed(() => mix({ lines: ls, availability: onlyAvailable('clip', 'text') }));
  assert.ok(ms < BOUND_MS, `took ${ms} ms`);
  assert.equal(out.assignments.length, 200);
  assert.ok(out.assignments.filter((a) => a.look === 'clip').length <= LIMITS.CLIPS_PER_MIX);
  assert.deepEqual([...out.notes], ['A few neighbouring shots match because AI clips are limited.']);
});

test('200 lines with only one look and his picks: fast, and both causes are named', () => {
  const ls = long(200);
  const locked = deepFreeze([{ lineId: 's50', look: 'text' }]);
  const { out, ms } = timed(() => mix({ lines: ls, availability: onlyAvailable('text'), locked }));
  assert.ok(ms < BOUND_MS, `took ${ms} ms`);
  assert.ok(out.notes.some((n) => /^Only Text card can be made now/.test(n)), out.notes.join('|'));
  assert.ok(out.notes.includes('A few neighbouring shots match because of the looks you chose.'), out.notes.join('|'));
});

test('200 lines with only AI clips: fast, and the blank lines are told once', () => {
  const ls = long(200);
  const { out, ms } = timed(() => mix({ lines: ls, availability: onlyAvailable('clip') }));
  assert.ok(ms < BOUND_MS, `took ${ms} ms`);
  assert.equal(out.assignments.length, LIMITS.CLIPS_PER_MIX);
  assert.deepEqual([...out.notes], ['Some lines were left as they are because no look could be put there.']);
});
