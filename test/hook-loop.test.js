// A curiosity gap is an open loop too: "I got it wrong. Watch what happened."
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { hookCheck } from '../src/qc/hook.js';

const pkg = (first, second, line) => ({ cover: { text: line }, scenes: [{ narration: first, visual: { type: 'title', headline: line } }, { narration: second, visual: { type: 'bullets' } }] });

test('"dekho kya hua" after a stake opens a loop', () => {
  const r = hookCheck(pkg('Ye notes ab tumhara test lenge.', 'Maine galat answer diya. Dekho kya hua.', 'Ye notes ab tumhara TEST lenge'));
  assert.equal(r.status, 'pass', r.detail);
  assert.equal(hookCheck(pkg('Your notes can test you.', 'I got it wrong. Watch what happened.', 'Your notes can test you')).status, 'pass');
});

test('a bare "dekho" or "watch" is not a loop', () => {
  const r = hookCheck(pkg('Ye tumhare notes hain.', 'Dekho, ye Gemini Notebook hai.', 'Ye tumhare notes hain'));
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /no open loop/);
  assert.match(hookCheck(pkg('Your notes are here.', 'Watch this app open.', 'Your notes are here')).detail, /no open loop/);
});
