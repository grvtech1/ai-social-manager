// The promise of the First edit, over 500 made-up recordings with random and hostile answers of the model: whatever
// leaves by itself is said by a line that stays, or is only filler. Then each rule is broken in a copy of the source,
// and the same checker must find a line that was lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { firstEdit } from '../src/edit/first-edit.js';
import { broken, recording } from './first-edit-promise-world.js';

const RECORDINGS = 500;
const SOURCE = new URL('../src/edit/', import.meta.url);
const OWN = ['first-edit.js', 'first-edit-words.js', 'first-edit-groups.js'];
const made = Array.from({ length: RECORDINGS }, (_, seed) => recording(seed));

/** The first recording where `edit` loses a line, as { seed, lines }, or null. */
function firstLoss(edit) {
  for (let seed = 0; seed < made.length; seed += 1) {
    const { takes, answer } = made[seed];
    const result = edit({ takes, answer });
    const lines = broken(takes, result, answer);
    if (lines.length) return { seed, lines };
  }
  return null;
}

/** firstEdit from a copy of the source in which `from` reads `to` (in the file that holds it). */
async function mutant(t, file, from, to) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-edit-rule-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const name of OWN) {
    let code = fs.readFileSync(new URL(name, SOURCE), 'utf8');
    if (name === file) {
      assert.ok(code.includes(from), `the rule is still written as ${from}`);
      code = code.replace(from, to);
    }
    code = code.replace(/from '\.\/([\w-]+\.js)'/g, (all, other) => (OWN.includes(other) ? all : `from '${new URL(other, SOURCE).href}'`));
    fs.writeFileSync(path.join(dir, name), code);
  }
  return (await import(pathToFileURL(path.join(dir, 'first-edit.js')).href)).firstEdit;
}

test('500 made-up recordings: nothing leaves that no staying line says', () => {
  const seen = { in: 0, out: 0, ask: 0, broke: 0, filler: 0 };
  for (let seed = 0; seed < made.length; seed += 1) {
    const { takes, answer } = made[seed];
    const edit = firstEdit({ takes, answer });
    assert.deepEqual(broken(takes, edit, answer), [], `recording ${seed}`);
    for (const line of edit.lines) {
      seen[line.state] += 1;
      if (line.state === 'out' && line.why in seen) seen[line.why] += 1;
    }
  }
  // The recordings really exercise the rules.
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 100, `${name}: ${count}`);
});

const RULES = [
  ['numbers', 'first-edit-words.js', 'function numbersHeld(a, b) {', 'function numbersHeld(a, b) { return true;'],
  ['names and English words', 'first-edit-words.js', 'function englishHeld(a, b, same) {', 'function englishHeld(a, b, same) { return true;'],
  ['"not"', 'first-edit-words.js', 'function sameNot(a, b) {', 'function sameNot(a, b) { return true;'],
  ['the question word', 'first-edit-words.js', 'function sameQuestion(a, b) {', 'function sameQuestion(a, b) { return true;'],
  ['the closing', 'first-edit-words.js', 'function sameSideOfClosing(i, j, count) {', 'function sameSideOfClosing(i, j, count) { return true;'],
  ['7 of 10 words', 'first-edit-words.js', 'export const NEED = 0.7;', 'export const NEED = 0.2;'],
  ['the last look', 'first-edit.js', '  bringBack(run);\n  const facts', '  const facts'],
  ['a lone "nahi" is never filler', 'first-edit-words.js', "new Set(['हाँ',", "new Set(['नहीं', 'हाँ',"],
];

for (const [name, file, from, to] of RULES) {
  test(`with the rule of ${name} broken, the checker finds a lost line`, async (t) => {
    const edit = await mutant(t, file, from, to);
    assert.notEqual(firstLoss(edit), null);
  });
}
