// The promise of the First edit, over 500 made-up recordings, each in both scripts, with random and hostile answers of the model: whatever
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
const OWN = ['first-edit.js', 'first-edit-words.js', 'same-words.js', 'first-edit-groups.js'];
const SCRIPTS = ['mixed', 'roman'];
const MADE = Object.fromEntries(SCRIPTS.map((script) => [script, Array.from({ length: RECORDINGS }, (_, seed) => recording(seed, script))]));

/** The first recording in this script where `edit` loses a line, as { seed, lines }, or null. */
function firstLoss(edit, script) {
  const made = MADE[script];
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
    code = code.replace(/from '(?:\.\/)?((?:\.\.\/)?[\w/-]+\.js)'/g, (all, other) => (OWN.includes(other) ? all : `from '${new URL(other, SOURCE).href}'`));
    fs.writeFileSync(path.join(dir, name), code);
  }
  return (await import(pathToFileURL(path.join(dir, 'first-edit.js')).href)).firstEdit;
}

for (const script of SCRIPTS) test(`500 made-up recordings, ${script}: nothing leaves that no staying line says`, () => {
  const made = MADE[script];
  const seen = { in: 0, out: 0, ask: 0, broke: 0, filler: 0 };
  for (let seed = 0; seed < made.length; seed += 1) {
    const { takes, answer } = made[seed];
    const edit = firstEdit({ takes, answer });
    assert.deepEqual(broken(takes, edit, answer), [], `recording ${seed}`);
    for (const line of edit.lines) {
      if (line.state === 'ask' && !answer) assert.equal(edit.lines[line.like]?.state, 'in', `recording ${seed}: asked with no line to compare`);
      seen[line.state] += 1;
      if (line.state === 'out' && line.why in seen) seen[line.why] += 1;
    }
  }
  // The recordings really exercise the rules.
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 100, `${name}: ${count}`);
});

const RULES = [
  ['word for word', 'first-edit-words.js', 'sameWords(facts[i].plain, facts[j].plain)', 'sameFacts(i, j) && wordsHeld(facts[i], facts[j], same)'],
  ['every small word', 'same-words.js', 'return !other.length ||', 'return other.length < 2 ||'],
  ['a broken start is word for word too', 'same-words.js', 'a.every((w, i) => w === b[i])', 'a.filter((w, i) => w === b[i]).length >= a.length - 1'],
  ['by ear only where the model says so', 'first-edit.js', '(repeat.has(i) && reader.says(i, j))', 'reader.says(i, j)'],
  ['numbers', 'first-edit-words.js', 'function numbersHeld(a, b) {', 'function numbersHeld(a, b) { return true;'],
  ['names and English words', 'first-edit-words.js', 'function englishHeld(a, b, same) {', 'function englishHeld(a, b, same) { return true;'],
  ['"not"', 'first-edit-words.js', 'function sameNot(a, b) {', 'function sameNot(a, b) { return true;'],
  ['the question word', 'first-edit-words.js', 'function sameQuestion(a, b) {', 'function sameQuestion(a, b) { return true;'],
  ['the closing', 'first-edit-words.js', 'function sameSideOfClosing(i, j, count) {', 'function sameSideOfClosing(i, j, count) { return true;'],
  ['every other word', 'first-edit-words.js', 'return a.must.every((w) => b.said.some((x) => same(w, x)));', 'return a.must.filter((w) => b.said.some((x) => same(w, x))).length >= a.must.length * 0.7;'],
  ['who, when, where and tense', 'first-edit-words.js', 'must: all.filter((w) => !JOINERS.has(w)', 'must: all.filter((w) => !SMALL.has(w)'],
  ['the order of the words', 'first-edit-words.js', 'function sameOrder(a, b, same) {', 'function sameOrder(a, b, same) { return true;'],
  ['the strict ear', 'first-edit-words.js', 'const same = once(wordTest(true));', 'const same = (a, b) => (a[0] === "#" || b[0] === "#" ? a === b : sound.alike(a, b) >= 0.6);'],
  ['a lone "nahi" is never filler', 'first-edit-words.js', '/^(?:(?:haan|', '/^(?:(?:nahi|haan|'],
  ['an English word is no Hindi one', 'first-edit-words.js', 'SMALL.has(w) || isPlainHindi(w));', 'true);'],
];

for (const [name, file, from, to] of RULES) {
  test(`with the rule of ${name} broken, the checker finds a lost line in each script`, async (t) => {
    const edit = await mutant(t, file, from, to);
    for (const script of SCRIPTS) assert.notEqual(firstLoss(edit, script), null, script);
  });
}
