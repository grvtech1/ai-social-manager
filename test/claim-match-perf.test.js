// A4e: a long run with no spaces ("1.1.1.1…", "a-a-a-…-1") used to take tens of seconds in matchClaim: the web-address
// strip in termsOf (src/research/fact-match.js) rescanned the whole run from every start, and the server is one thread, so
// one such source text froze the app. Each case is 100,000 characters, the longest page text the app keeps: 15 s or more before the fix, about 0.1-0.2 s after; the limit is 7 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchClaim } from '../src/scripting/claim-match.js';
import { termsOf } from '../src/research/fact-match.js';
import { PAGE_TEXT_MAX } from '../src/research/fetch.js';

const LIMIT_MS = 7000;
const SIZE = PAGE_TEXT_MAX; // 100,000: the biggest page text the app keeps (src/research/fetch.js:22)
const runs = {
  'dotted digits': '1.'.repeat(SIZE / 2 - 1) + '1',
  'dashed letters': 'a-'.repeat(SIZE / 2 - 1) + '1',
  'dash-dot letters': 'a-.'.repeat(Math.ceil(SIZE / 3)).slice(0, SIZE),
};
const timed = (fn) => {
  const start = performance.now();
  const result = fn();
  return { result, ms: performance.now() - start };
};

for (const [name, run] of Object.entries(runs)) {
  test(`matchClaim stays fast on a ${SIZE}-character run of ${name}`, () => {
    const { result, ms } = timed(() => matchClaim({ claim: 'Google ne model launch kiya.', excerpt: run }));
    assert.equal(result.match, 'unsupported');
    assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms, limit ${LIMIT_MS} ms`);
  });

  test(`matchClaim stays fast when the run follows the matching sentence (${name})`, () => {
    const { result, ms } = timed(() => matchClaim({ claim: 'Google launched the model.', excerpt: `Google launched the model ${run}` }));
    assert.equal(result.match, 'exact');
    assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms, limit ${LIMIT_MS} ms`);
  });

  test(`termsOf stays fast on a ${SIZE}-character run of ${name}`, () => {
    const { ms } = timed(() => termsOf(run));
    assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms, limit ${LIMIT_MS} ms`);
  });
}

test('matchClaim stays fast on a long text of verbs with no punctuation (the tense window)', () => {
  const run = 'Google launched the model '.repeat(Math.ceil(SIZE / 26));
  const { result, ms } = timed(() => matchClaim({ claim: 'Google launched the model.', excerpt: run }));
  assert.equal(result.match, 'exact');
  assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms, limit ${LIMIT_MS} ms`);
});

test('termsOf still drops web addresses and keeps the words around them', () => {
  assert.deepEqual([...termsOf('Read https://www.example.com/post and docs.anthropic.com today about Claude')].sort(), ['claude', 'read']);
  assert.deepEqual([...termsOf('Claude: x-http://foo.com and a.b.org/x')].sort(), ['claude']);
});
