// App v5 P1A: the v5 router's pure part. Only Home exists in this PR: an empty hash, #/home and any unknown route open Home;
// a plain fragment (the skip link "#view") is not a route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoute } from '../public/v5/core/router.js';

const known = ['home'];

test('empty hash and #/home are Home', () => {
  for (const h of ['', '#', '#/', '#/home']) assert.deepEqual(resolveRoute(h, known), { name: 'home', rest: [], params: {} }, h);
});

test('an unknown route falls back to Home; its parts are kept', () => {
  assert.equal(resolveRoute('#/post/abc', known).name, 'home');
  assert.deepEqual(resolveRoute('#/home?x=1', known).params, { x: '1' });
});

test('a fragment that is not a route is left alone (null)', () => {
  assert.equal(resolveRoute('#view', known), null);
});
