// 3.11: the web-address, e-mail and host-name cuts of plainError (src/looks/script-state.js) were quadratic on a long run with no spaces. They were
// rewritten to start only where the first start of a run would; this test runs the OLD patterns (frozen below) beside the new ones on every string up to
// 5 characters and on random strings, and wants no difference at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CUTS, plainError, plainErrorWith } from '../src/looks/script-state.js';

const OLD_CUTS = [
  /(["'`])(?:[A-Za-z]:|~|\\\\|\/)[^"'`]*\1/g,
  /\b[a-z][a-z0-9+.-]*:\/\/.*$/gi,
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  /\[[0-9a-f:]+\](?::\d+)?/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g,
  /\blocalhost(?::\d+)?\b/gi,
  /\bwww\.\S+/gi,
  /\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?/gi,
  /[A-Za-z]:[\\/].*$/,
  /\\\\.*$/,
  /(?<![\w/])~\/.*$/,
  /(?<![\w:/.])\/[\w.@%+-]+\/.*$/,
];
const CHANGED = [1, 2, 7]; // the cuts that were rewritten: web address, e-mail, host name
const squash = (s) => s.replace(/\s+/g, ' '); // a second e-mail right after the first is cut with it (one space, not two)
const ALPHABET = [...'a1.-@:/_+~ '];

// a small deterministic random generator, so a failure repeats
const rng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };

function* upTo(length, prefix = '') {
  yield prefix;
  if (length === 0) return;
  for (const c of ALPHABET) yield* upTo(length - 1, prefix + c);
}

test('the three rewritten cuts give the old result on every string of up to 5 characters', () => {
  const different = [];
  for (const s of upTo(5)) {
    for (const i of CHANGED) if (squash(s.replace(OLD_CUTS[i], ' ')) !== squash(s.replace(CUTS[i], ' '))) different.push([i, s]);
  }
  assert.deepEqual(different.slice(0, 5), []);
});

test('the three rewritten cuts give the old result on random strings, with runs and pieces of addresses', () => {
  const next = rng(311);
  const chars = [...'aA1b.-@:/_+~ ?#\r\néK'];
  const pieces = ['a@a.a', '+a@a.a', '.a@a.a', 'a@b.cc', 'http://', 'x.cc/', 'a.bb', 'a.bb:80', 'a.bb:80.cc.dd', '-x.cc', '..', 'a-a-', '1.1.', 'www.', 'user@mail.example.com', '_', ' '];
  const different = [];
  for (let n = 0; n < 60000; n += 1) {
    let s = '';
    const length = 1 + Math.floor(next() * 40);
    for (let k = 0; k < length; k += 1) s += next() < 0.3 ? pieces[Math.floor(next() * pieces.length)] : chars[Math.floor(next() * chars.length)];
    for (const i of CHANGED) if (squash(s.replace(OLD_CUTS[i], ' ')) !== squash(s.replace(CUTS[i], ' '))) different.push([i, s]);
  }
  assert.deepEqual(different.slice(0, 5), []);
});

test('plainError gives the same sentence as the old list of cuts on random error lines', () => {
  const next = rng(3110);
  const chars = [...'abc DEF1.-@:/_+~\\"'];
  const pieces = ['Error: ', 'fetch failed ', 'https://api.example.com/v1/x', 'bob@example.com', 'C:\\Users\\bob\\file.txt', '/home/bob/app/x.js', 'localhost:8787', '10.0.0.1:80', 'docs.example.org/a', 'quota is used up', '~/notes/x'];
  const different = [];
  for (let n = 0; n < 6000; n += 1) {
    let s = '';
    const length = 1 + Math.floor(next() * 14);
    for (let k = 0; k < length; k += 1) s += next() < 0.4 ? pieces[Math.floor(next() * pieces.length)] : chars[Math.floor(next() * chars.length)];
    if (plainError(s) !== plainErrorWith(OLD_CUTS, s)) different.push(s);
  }
  assert.deepEqual(different.slice(0, 5), []);
});
