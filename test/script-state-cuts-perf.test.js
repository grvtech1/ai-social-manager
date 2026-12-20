// 3.11: plainError on a long run with no spaces. Before the fix a run of 20,000 characters took 1 to 4 seconds (the web-address, e-mail and host-name cuts
// read the whole run from every start); now it takes a few milliseconds. The limit is generous for a slow machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plainError } from '../src/looks/script-state.js';

const LIMIT_MS = 500;
const SIZE = 20000;

for (const piece of ['a-', 'a.', '1.', 'a+', 'A-', '-a', 'a.-', '1.1.', 'a@', 'a@a.', 'a:/']) {
  test(`plainError stays fast on a ${SIZE}-character run of "${piece}"`, () => {
    const run = piece.repeat(Math.ceil(SIZE / piece.length)).slice(0, SIZE);
    const start = performance.now();
    const text = plainError(`Error: the script failed ${run}`);
    const ms = performance.now() - start;
    assert.equal(typeof text, 'string');
    assert.ok(ms < LIMIT_MS, `took ${Math.round(ms)} ms, limit ${LIMIT_MS} ms`);
  });
}

test('plainError still cuts a web address, an e-mail address and a host name', () => {
  assert.equal(plainError('Error: could not reach https://api.example.com/v1/x?a=b'), 'could not reach');
  assert.equal(plainError('Error: mail sent to bob@example.com failed'), 'mail sent to failed');
  assert.equal(plainError('Error: docs.example.org/a is down'), 'is down');
});
