// Item 21: a slow route() must not mount its view over a newer one.
// The pure guard (makeRouteGuard) is extracted from public/js/app.js so it can be tested
// in Node.js without browser globals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRouteGuard } from '../public/js/route-guard.js';

test('item 21 RED: first route call is no longer current after a second one starts', () => {
  const g = makeRouteGuard();
  const gen1 = g.next();
  assert.ok(g.isCurrent(gen1), 'first call is current before any navigation');
  const gen2 = g.next();           // second navigation starts
  assert.ok(!g.isCurrent(gen1), 'first call is stale after second navigation starts');
  assert.ok(g.isCurrent(gen2), 'second call is current');
});

test('item 21: a third navigation preempts the second', () => {
  const g = makeRouteGuard();
  const gen1 = g.next();
  const gen2 = g.next();
  const gen3 = g.next();
  assert.ok(!g.isCurrent(gen1), 'gen1 stale');
  assert.ok(!g.isCurrent(gen2), 'gen2 stale');
  assert.ok(g.isCurrent(gen3), 'gen3 current');
});

test('item 21: each makeRouteGuard instance is independent', () => {
  const g1 = makeRouteGuard();
  const g2 = makeRouteGuard();
  const a = g1.next();
  const b = g2.next();
  g2.next();                        // preempt g2 only
  assert.ok(g1.isCurrent(a), 'g1 not affected by g2');
  assert.ok(!g2.isCurrent(b), 'g2 correctly preempted');
});

test('item 21: generation numbers increment monotonically', () => {
  const g = makeRouteGuard();
  const gens = [g.next(), g.next(), g.next()];
  for (let i = 1; i < gens.length; i += 1) {
    assert.ok(gens[i] > gens[i - 1], `gen${i + 1} > gen${i}`);
  }
});
