// UI3 step 11: the layout rules of plan.css that the screen rests on, read as text (the browser test measures the result).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lengthStep } from '../public/v5/features/plan/plan.view.js';

const CSS = fs.readFileSync(new URL('../public/v5/css/plan.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const at = CSS.indexOf('@media (max-width: 640px)');
const wide = CSS.slice(0, at);
const phone = CSS.slice(at);
const rule = (css, selector) => css.split('\n').filter((line) => line.trim().startsWith(`${selector} {`)).map((line) => line.slice(line.indexOf('{'))).join(' ');

test('the button and its line stay in view: a slip that sticks on a wide screen, fixed to the bottom on a phone', () => {
  assert.match(rule(wide, '.pl-dock'), /position: sticky; bottom: \d+px/);
  assert.match(rule(phone, '.pl-dock'), /position: fixed; left: 0; right: 0; bottom: 0/);
  assert.match(rule(phone, '.pl-page'), /padding-bottom: \d{3}px/, 'room under the last scene for the fixed slip');
});

test('every length step has a width, and a longer scene is wider on both layouts', () => {
  const steps = [...new Set([0.5, 3, 4.5, 6, 20].map(lengthStep))];
  for (const [css, find] of [[wide, (n) => `.pl-shot.len-${n}`], [phone, (n) => `.pl-strip .len-${n} .pl-pic`]]) {
    const widths = steps.map((n) => Number(/width: (\d+)px/.exec(rule(css, find(n)))?.[1]));
    assert.ok(widths.every((w, i) => w > 0 && (i === 0 || w > widths[i - 1])), `${find('n')}: ${widths}`);
  }
});

test('the open sheet takes its own row and the later prints come after it', () => {
  assert.match(rule(wide, '.pl-sheet'), /flex-basis: 100%; order: 1/);
  assert.match(rule(wide, '.pl-strip .pl-shot.after'), /order: 2/);
});
