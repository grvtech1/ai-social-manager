// P1D D2: a line can name looks it must not get (`not`), so Real screen goes only to a line that has a page to show. The exact
// search of mix-search.js still minimises matching neighbours under that rule.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mixLooks } from '../src/looks/mix.js';
import { bansOf } from '../src/looks/mix-service.js';
import { LOOK_KEYS } from '../src/looks/catalog.js';

const available = (...keys) => Object.freeze(Object.fromEntries(LOOK_KEYS.map((k) => [k, Object.freeze({ available: keys.includes(k), reason: 'no', fix: 'no', waits: 'none' })])));
const line = (lineId, extra = {}) => Object.freeze({ lineId, role: '', ...extra });
const looksOf = (answer, ids) => ids.map((id) => answer.assignments.find((a) => a.lineId === id)?.look ?? null);

test('a line that must not be Real screen never gets it, and the others still avoid matching neighbours', () => {
  const lines = Object.freeze([line('a'), line('b', { not: Object.freeze(['screen']) }), line('c')]);
  const answer = mixLooks({ lines, availability: available('text', 'screen'), madeAs: 'face' });
  assert.deepEqual(looksOf(answer, ['a', 'b', 'c']), ['screen', 'text', 'screen']);
  assert.equal(answer.notes.length, 0);
});

test('without `not` the same lines are mixed as before', () => {
  const lines = Object.freeze([line('a'), line('b'), line('c')]);
  const answer = mixLooks({ lines, availability: available('text', 'screen'), madeAs: 'face' });
  const looks = looksOf(answer, ['a', 'b', 'c']);
  assert.ok(looks.every((l, i) => i === 0 || l !== looks[i - 1]));
});

test('when no line may be Real screen, Real screen is never used, and a match that cannot be avoided is said', () => {
  const no = Object.freeze(['screen']);
  const lines = Object.freeze([line('a', { not: no }), line('b', { not: no }), line('c', { not: no })]);
  const answer = mixLooks({ lines, availability: available('text', 'screen'), madeAs: 'face' });
  assert.deepEqual(looksOf(answer, ['a', 'b', 'c']), ['text', 'text', 'text']);
  assert.ok(answer.notes.some((n) => /Only .* can be made now/.test(n)), answer.notes.join(' | '));
});

test('a line that may get none of the looks that can be made is left as it is, and the answer says so', () => {
  const lines = Object.freeze([line('a'), line('b', { not: Object.freeze(['screen']) })]);
  const answer = mixLooks({ lines, availability: available('screen'), madeAs: 'face' });
  assert.deepEqual(looksOf(answer, ['a', 'b']), ['screen', null]);
  assert.ok(answer.notes.includes('Some lines were left as they are because no look could be put there.'));
});

test('`not` never changes the input, and an unknown or odd `not` is ignored', () => {
  const lines = Object.freeze([line('a', { not: 'screen' }), line('b', { not: null }), line('c', { not: Object.freeze([5, {}, 'nope']) })]);
  const copy = JSON.stringify(lines);
  const answer = mixLooks({ lines, availability: available('text', 'screen'), madeAs: 'face' });
  assert.equal(JSON.stringify(lines), copy);
  assert.equal(answer.assignments.length, 3);
});

test('Mix leaves 3D out of a line that has nothing to show in 3D, and Real screen out of a line with no page', () => {
  assert.deepEqual(bansOf({ narration: 'lagbhag sab kuch hota hai' }, []), ['screen', '3d']);
  assert.deepEqual(bansOf({ narration: 'Aaj deadline hai', broll: { kind: 'page' } }, ['alarm_clock_01']), []);
  assert.deepEqual(bansOf({ narration: 'Aaj deadline hai' }, []), ['screen', '3d'], 'its model is not on this PC');
  assert.deepEqual(bansOf({ narration: 'apna UPI kholo', broll: { kind: 'recording' } }, []), []);
  const lines = [line('a', { not: bansOf({ narration: 'bas itna hi' }, []) }), line('b', { not: bansOf({ narration: 'apna UPI kholo' }, []) })];
  assert.deepEqual(looksOf(mixLooks({ lines, availability: available('text', '3d'), madeAs: 'face' }), ['a', 'b']), ['text', '3d']);
});
