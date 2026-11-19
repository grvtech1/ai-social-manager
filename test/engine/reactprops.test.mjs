// reactprops.test.mjs - v1.3b P2.3 + P2.2 (page code, pure parts tested in node): reaction props are scheduled one at a time (a prop needs the previous one
// gone + a gap), only known kinds (the 8 PROP_KINDS of bar-v2.mjs) and finite times count, the drawn state is a pure function of t, the SVGs carry no text;
// popIn (the spring chip pop) has the Stage curve points (100 % at 150 ms, +7 % at 260 ms, settled by 500 ms) and equals _stage/core/ease.js when it exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { propSchedule, propState, PROP_SVG, PROP_D, PROP_GAP, PROP_BOX } from '../../src/reels/engine/page/reactprops.js';
import { popIn } from '../../src/reels/engine/page/util.js';
import { PROP_KINDS, BAR_V2 } from '../../src/reels/engine/bar-v2.mjs';
import { WORK } from '../../src/reels/engine/lib/paths.mjs';

test('every PROP_KINDS name has an SVG, and no SVG holds text', () => {
  assert.deepEqual(Object.keys(PROP_SVG).sort(), [...PROP_KINDS].sort());
  for (const [k, s] of Object.entries(PROP_SVG)) { assert.match(s, /^<svg [^>]*>.*<\/svg>$/s, k); assert.ok(!/<text|<tspan|<foreignObject/i.test(s), k); }
});

test('propSchedule: sorted, one at a time (previous gone + gap), unknown kinds and bad times dropped', () => {
  const list = propSchedule([[5, 'heart'], [1, 'bulb'], [1.5, 'check'], [1 + PROP_D + PROP_GAP, 'spark'], [9, 'bomb'], ['x', 'bulb'], [NaN, 'bulb']]);
  assert.deepEqual(list, [{ t: 1, kind: 'bulb' }, { t: 1 + PROP_D + PROP_GAP, kind: 'spark' }, { t: 5, kind: 'heart' }]);
  assert.deepEqual(propSchedule(undefined), []);
});

test('propState is pure in t: nothing before / after, pops in on popIn, fades out at the end, at most one prop', () => {
  const list = propSchedule([[1, 'bulb'], [3, 'check']]);
  assert.equal(propState(list, 0.99), null);
  assert.equal(propState(list, 1 + PROP_D), null);
  const mid = propState(list, 1.26);
  assert.equal(mid.kind, 'bulb'); assert.ok(Math.abs(mid.s - popIn(0.26)) < 1e-12); assert.equal(mid.o, 1);
  assert.ok(propState(list, 1 + PROP_D - 0.05).o < 0.5);
  assert.deepEqual(propState(list, 3.4), propState(list, 3.4));
  assert.equal(propState(list, 3.4).kind, 'check');
});

test('the props box stays out of the hero band, clear of the IG rail, above the IG bottom zone', () => {
  const [rail, bottom] = [BAR_V2.igZones.find((z) => z.name === 'ig-rail'), BAR_V2.igZones.find((z) => z.name === 'ig-bottom')];
  assert.ok(PROP_BOX.y >= 1200, 'below the hero band (330-1200)');
  assert.ok(PROP_BOX.x + PROP_BOX.w <= rail.x, 'left of the IG rail');
  assert.ok(PROP_BOX.y + PROP_BOX.h <= bottom.y, 'above the IG bottom zone');
});

test('popIn: 0 before, 1.0 at 150 ms, peak +7 % at 260 ms, settled at 500 ms, never above 1.07', () => {
  assert.equal(popIn(-0.1), 0); assert.equal(popIn(0), 0);
  assert.ok(Math.abs(popIn(0.15) - 1) < 1e-12);
  assert.ok(Math.abs(popIn(0.26) - 1.07) < 1e-12);
  assert.equal(popIn(0.5), 1); assert.equal(popIn(2), 1);
  for (let u = 0; u <= 0.6; u += 0.01) assert.ok(popIn(u) <= 1.07 + 1e-12, `u ${u}`);
});

test('popIn equals the Stage curve (ported from _stage/core/ease.js) while both folders exist', async (t) => {
  const stage = path.join(WORK, 'reels', '_stage', 'core', 'ease.js');
  if (!fs.existsSync(stage)) { t.skip('_stage/core/ease.js not present'); return; }
  const ref = (await import(pathToFileURL(stage).href)).popIn;
  for (let u = -0.05; u <= 0.7; u += 0.005) assert.ok(Math.abs(popIn(u) - ref(u)) < 1e-12, `u ${u.toFixed(3)}: ${popIn(u)} vs ${ref(u)}`);
});
