// P1B B1: the one server list of the 6 looks, and the Edit-screen insert names mapped onto it.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-catalog.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { LOOKS, LOOK_KEYS, AI_LOOKS, isLook, insertLookToLook } from '../src/looks/catalog.js';
import { LOOKS as HOME_LOOKS } from '../public/v5/features/home/home.model.js';

test('6 looks, in the order Home shows them', () => {
  assert.deepEqual(LOOK_KEYS, ['face', '3d', 'screen', 'riso', 'clip', 'text']);
  assert.deepEqual(LOOKS.map((l) => l.key), LOOK_KEYS);
});

test('the AI may pick only face, screen, text and clip: never riso, never 3d', () => {
  assert.deepEqual([...AI_LOOKS], ['face', 'screen', 'text', 'clip']);
  assert.ok(!AI_LOOKS.includes('riso') && !AI_LOOKS.includes('3d'));
  for (const key of AI_LOOKS) assert.ok(isLook(key));
});

test('keys, labels, tags and mixable equal the Home model', () => {
  assert.deepEqual(
    LOOKS.map((l) => ({ ...l })),
    HOME_LOOKS.map((l) => ({ key: l.key, label: l.label, tag: l.tag, mixable: l.mixable })),
  );
});

test('every label is in public/v5/strings/en.js (read as text)', () => {
  const text = fs.readFileSync(path.join(paths.root, 'public/v5/strings/en.js'), 'utf8');
  for (const look of LOOKS) {
    const entry = look.key === '3d' ? "'3d': Object.freeze({ label:" : `${look.key}: Object.freeze({ label:`;
    const at = text.indexOf(entry);
    assert.ok(at > 0, `${look.key} has an entry in en.js`);
    assert.ok(text.slice(at, at + 120).includes(`label: '${look.label}'`), `${look.key} label is "${look.label}" in en.js`);
  }
});

test('the catalog is frozen all the way down', () => {
  assert.ok(Object.isFrozen(LOOKS) && Object.isFrozen(LOOK_KEYS) && Object.isFrozen(AI_LOOKS));
  for (const l of LOOKS) assert.ok(Object.isFrozen(l));
});

test('isLook accepts only the 6 keys', () => {
  for (const key of LOOK_KEYS) assert.equal(isLook(key), true);
  for (const bad of ['paper', 'none', 'FACE', '', null, undefined, 3, {}, 'constructor', '__proto__']) assert.equal(isLook(bad), false, String(bad));
});

test("insertLookToLook: the Edit screen's 'paper' is Home's 'riso'; 'none' and unknown names are no look", () => {
  assert.equal(insertLookToLook('paper'), 'riso');
  assert.equal(insertLookToLook('text'), 'text');
  assert.equal(insertLookToLook('3d'), '3d');
  assert.equal(insertLookToLook('screen'), 'screen');
  assert.equal(insertLookToLook('none'), null);
  assert.equal(insertLookToLook('banana'), null);
  assert.equal(insertLookToLook(undefined), null);
});
