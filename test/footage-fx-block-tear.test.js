// Torn paper: the old picture is a sheet that tears and flies off the new one. Its weight and timing, then the drawing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { slideAt } from '../src/footage-fx/blocks/join.js';
import { ROWS, tearProfile } from '../src/footage-fx/blocks/tear.js';
import { WORDS, anchor, clip } from './footage-fx-helpers.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

const tear = (word = 33, extra = {}) => ({ id: 'fx1', effect: 'tear', v: 1, anchor: anchor(word), params: {}, ...extra });
const plan = (word, face) => planFootage({ clip: clip(), words: WORDS, effects: [tear(word)], face });

test('the sheet tears on the change: slow while it holds, then it lets go and is gone', () => {
  const { parts, notes, sounds } = plan(33);
  assert.deepEqual(notes, []);
  const [part] = parts;
  assert.deepEqual([part.startFrame, part.frames, part.hook], [297, 11, 'over']);
  assert.deepEqual(sounds, [{ id: 'fx1', cue: 'soft-hit', frame: 300, level: 0.9 }]);
  const at = Array.from({ length: 11 }, (_, k) => slideAt(part.scene.join, k));
  assert.equal(at[0], 0);
  assert.ok(at[1] > 0 && at[3] < 0.15, `held while it starts: ${at[1]} ${at[3]}`);
  assert.equal(at.at(-1), 1);
  assert.ok(at.every((v, i) => !i || v >= at[i - 1]), 'never back');
  const steps = at.slice(1).map((v, i) => v - at[i]);
  assert.ok(Math.max(...steps) === steps.at(-2) || Math.max(...steps) === steps.at(-3), 'fastest as it leaves');
});

test('it tears beside his face, never through it, and a little differently each time', () => {
  for (const x of [0.3, 0.415, 0.5, 0.62, 0.7]) {
    const { line } = plan(33, { x, y: 0.4 }).parts[0].scene.join;
    for (const at of [line.top, line.bottom]) assert.ok(at >= 0.15 && at <= 0.85, `line at ${at}`);
    assert.ok(Math.abs(line.top - x) >= 0.17, `face at ${x}, line at ${line.top}`);
  }
  const other = planFootage({ clip: clip(), words: WORDS, effects: [tear(33, { id: 'fx9' })] }).parts[0];
  assert.notDeepEqual(other.scene.join, plan(33).parts[0].scene.join);
});

test('it needs a change of picture near its word', () => {
  assert.match(plan(10).notes[0].message, /No change of picture/);
});

test('drawn: the old picture at first, both and a paper edge in the middle, the new picture at the end', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);
  const [part] = plan(33).parts;
  const seen = await page(async (part) => {
    const rt = await window.compositor(part, 270, 480);
    const sources = { a: window.shot(270, 480, 'old'), b: window.shot(270, 480, 'new') };
    const draw = (k) => { rt.draw(k, sources); return rt.read(); };
    const same = (got, want) => window.base64(got) === window.base64(want.data);
    const first = same(draw(0), sources.a);
    const last = same(draw(part.frames - 1), sources.b);
    const middle = draw(6);
    let [old, next, paper] = [0, 0, 0];
    for (let i = 0; i < middle.length; i += 4) {
      const [r, g, b] = [middle[i], middle[i + 1], middle[i + 2]];
      if (g > 190 && r > 200 && b > 170) paper += 1;
      else if (r > 30 && b < 15) old += 1;
      else if (b > 30 && r < 15) next += 1;
    }
    rt.close();
    return { first, last, old, next, paper };
  }, part);
  assert.deepEqual([seen.first, seen.last], [true, true]);
  assert.ok(seen.old > 3000 && seen.next > 3000 && seen.paper > 300, JSON.stringify(seen));
});

test('the torn line is ragged but has no jumps, stays by its line and differs from tear to tear', () => {
  const line = { top: 0.66, bottom: 0.6, seed: 77 };
  const bytes = tearProfile(line);
  assert.equal(bytes.length, ROWS * 4);
  assert.deepEqual(tearProfile(line), bytes);
  assert.notDeepEqual(tearProfile({ ...line, seed: 78 }), bytes);
  const x = Array.from({ length: ROWS }, (_, y) => (bytes[y * 4] * 256 + bytes[y * 4 + 1]) / 16);
  x.forEach((at, y) => assert.ok(Math.abs(at - (0.66 - 0.06 * (y / ROWS)) * 1080) <= 110, `row ${y} at ${at}`));
  x.slice(1).forEach((at, y) => assert.ok(Math.abs(at - x[y]) <= 9, `row ${y} jumps ${at - x[y]}`));
  const wide = Array.from({ length: ROWS }, (_, y) => [bytes[y * 4 + 2] / 3, bytes[y * 4 + 3] / 3]);
  const mean = (side) => wide.reduce((sum, w) => sum + w[side], 0) / ROWS;
  assert.ok(mean(0) > 1.8 * mean(1) && mean(1) > 6 && wide.every(([l, r]) => l < 75 && r < 35), `${mean(0)} ${mean(1)}`);
});
