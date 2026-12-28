// Over many made-up recordings: whatever sentence goes first, every word the video plays is played once before and once after, from the same place, and
// the rest keeps its order. A refusal changes nothing.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { shop, spoken } from './opening-helpers.js';
import { planned } from './real-clock-helpers.js';
import { withoutEmptyPoints } from '../src/content/empty-points.js';
import { AppError } from '../src/core/errors.js';

const SYLLABLES = ['ka', 'ri', 'mo', 'ta', 'ne', 'su', 'ba', 'li', 'do', 'pe', 'gu', 'ha', 'ji', 'lo', 'mi', 'na', 'po', 'ra', 'si', 'tu', 've', 'zo', 'chi', 'dhu'];
/** Random numbers that are the same on every run. */
const dice = (seed) => { let x = seed; return (n) => { x = (x * 48271) % 2147483647; return x % n; }; };
const word = (roll) => Array.from({ length: 3 }, () => SYLLABLES[roll(SYLLABLES.length)]).join('');
/** Two or three takes of two to five sentences of one to ten words; some words are fillers, as in a talk. */
const talkOf = (roll) => Array.from({ length: 2 + roll(2) }, () => Array.from({ length: 2 + roll(4) }, () => Array.from({ length: roll(6) ? 3 + roll(8) : 1 }, () => (roll(12) ? word(roll) : 'matlab')).join(' ')));

const wordsOf = async (v) => (await planned(v, withoutEmptyPoints(v.pkg()))).edit.places.map((p) => `${p.takeId} ${p.word}`);
/** Sends a command; false when it is refused in words. */
function sent(v, command) {
  try { v.send(command); return true; } catch (err) { if (!(err instanceof AppError) || err.status >= 500) throw err; return false; }
}

/** Cuts a sentence and some words of another one, by chance. */
function edited(v, roll) {
  const { lines } = v.pkg().takePlan;
  if (roll(2)) sent(v, { type: 'line.decision', lineId: lines[roll(lines.length)].id, decision: 'drop' });
  const takeId = Object.keys(v.wordsByTake)[roll(2)];
  const at = roll(v.wordsByTake[takeId].length);
  if (roll(2)) sent(v, { type: 'words.cut', takeId, ranges: [{ firstWord: at, lastWord: at }], cut: true });
}

test('each word is played once before and after, and the other sentences keep their order', async () => {
  let moves = 0;
  let refused = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const roll = dice(seed * 7919);
    const v = shop(talkOf(roll));
    edited(v, roll);
    for (let step = 0; step < 2; step += 1) {
      const pkg = v.pkg();
      const said = spoken(pkg);
      const { id, text } = pkg.takePlan.lines[roll(pkg.takePlan.lines.length)];
      const before = (await wordsOf(v)).sort();
      assert.equal(new Set(before).size, before.length, `seed ${seed}: no word twice before`);
      if (!sent(v, { type: 'opening.use', kind: 'own', lineId: id })) {
        refused += 1;
        assert.deepEqual(v.pkg(), pkg, `seed ${seed}: a refusal changes nothing`);
        continue;
      }
      moves += 1;
      assert.deepEqual((await wordsOf(v)).sort(), before, `seed ${seed}: the same words`);
      const now = spoken(v.pkg());
      assert.equal(now[0], text);
      assert.deepEqual(now.slice(1), said.toSpliced(said.indexOf(text), 1), `seed ${seed}: the order of the rest`);
    }
  }
  assert.ok(moves >= 60, `${moves} moves, ${refused} refused`);
});
