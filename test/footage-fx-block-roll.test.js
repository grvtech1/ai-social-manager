// Print roll: two prints on one paper strip, pulled up. Untouched at both ends, paper between them on the way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { slideAt } from '../src/footage-fx/blocks/join.js';
import { WORDS, anchor, clip } from './footage-fx-helpers.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

const roll = (word = 33) => ({ id: 'fx1', effect: 'roll', v: 1, anchor: anchor(word), params: {} });
const plan = (word) => planFootage({ clip: clip(), words: WORDS, effects: [roll(word)] });

test('the strip is pulled centred on the change, starting and stopping with weight', () => {
  const { parts: [part], notes, sounds } = plan(33);
  assert.deepEqual(notes, []);
  assert.deepEqual([part.startFrame, part.frames, part.hook], [293, 14, 'over']);
  assert.deepEqual(sounds.map((s) => [s.cue, s.frame]), [['whoosh', 300]]);
  const at = Array.from({ length: part.frames }, (_, k) => slideAt(part.scene.join, k));
  assert.deepEqual([at[0], at.at(-1)], [0, 1]);
  const steps = at.slice(1).map((v, i) => v - at[i]);
  assert.ok(steps.every((s) => s >= 0));
  assert.ok(steps[0] < 0.03 && steps.at(-1) < 0.03 && Math.max(...steps) > 0.12, `eases: ${steps.map((s) => s.toFixed(2))}`);
});

test('it needs a change of picture near its word', () => {
  assert.match(plan(10).notes[0].message, /No change of picture/);
});

test('drawn: old, then paper between two prints, then new', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);
  const [part] = plan(33).parts;
  const seen = await page(async (part) => {
    const rt = await window.compositor(part, 270, 480);
    const sources = { a: window.shot(270, 480, 'old'), b: window.shot(270, 480, 'new') };
    const draw = (k) => { rt.draw(k, sources); return rt.read(); };
    const same = (got, want) => window.base64(got) === window.base64(want.data);
    const first = same(draw(0), sources.a);
    const last = same(draw(part.frames - 1), sources.b);
    const middle = draw(Math.floor(part.frames / 2));
    const rows = { old: [], paper: [], next: [] };
    for (let y = 0; y < 480; y += 1) {
      const i = (y * 270 + 135) * 4;
      const [r, g, b] = [middle[i], middle[i + 1], middle[i + 2]];
      if (r > 200 && g > 190 && b > 170) rows.paper.push(y);
      else if (r > 30 && b < 15) rows.old.push(y);
      else if (b > 30 && r < 15) rows.next.push(y);
    }
    const side = middle[(240 * 270 + 2) * 4 + 1];
    rt.close();
    return { first, last, side, old: [rows.old.length, rows.old.at(-1)], paper: rows.paper.length, next: [rows.next.length, rows.next[0]] };
  }, part);
  assert.deepEqual([seen.first, seen.last], [true, true]);
  assert.ok(seen.old[0] > 80 && seen.next[0] > 80 && seen.paper > 15, JSON.stringify(seen));
  assert.ok(seen.old[1] < seen.next[1], 'the old print is above the new one');
  assert.ok(seen.side > 190, 'a paper margin at the sides while it moves');
});
