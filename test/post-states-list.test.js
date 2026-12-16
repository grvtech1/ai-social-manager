// W3.2 S3: every state the code writes on a post is in POST_STATES (src/publishing/post-states.js), so the screens can give
// each one its own words. This reads the source: a new state written there fails here until it is listed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { POST_STATES, READ_ONLY_STATES } from '../src/publishing/post-states.js';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const read = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'vendor' ? [] : read(path);
  return e.name.endsWith('.js') && e.name !== 'post-states.js' ? [readFileSync(path, 'utf8')] : [];
});
const hits = (sources, pattern) => sources.flatMap((s) => [...s.matchAll(pattern)].map((m) => m[1]));
const publishing = read(join(SRC, 'publishing'));
const written = new Set([
  ...hits(publishing, /\bstate: '(\w+)'/g),
  ...hits(publishing, /\bSET state = '(\w+)'/g),
  ...hits(read(SRC), /\bUPDATE posts SET state = '(\w+)'/g), // the worker, the scheduler and the server write posts too
]);

// States the patterns above cannot see, each with the reason.
const NOT_SEEN = Object.freeze({
  pending: 'never written by the code today: only read (OPEN_POST_STATES, the Facebook switch); old rows may have it',
});

test('every post state the code writes is in POST_STATES', () => {
  assert.deepEqual([...written].filter((s) => !POST_STATES.includes(s)), []);
});

test('every state in POST_STATES is written by the code, or is listed here with its reason', () => {
  assert.deepEqual(POST_STATES.filter((s) => !written.has(s) && !NOT_SEEN[s]), []);
});

test('the scan still sees the states it must', () => {
  for (const state of ['uploading', 'held_for_review', 'processing_remote']) assert.ok(written.has(state), state);
});

test('the read-only states are part of the list, and the list has no doubles', () => {
  assert.deepEqual([...READ_ONLY_STATES], ['pending']);
  assert.ok(READ_ONLY_STATES.every((s) => POST_STATES.includes(s)));
  assert.equal(new Set(POST_STATES).size, POST_STATES.length);
  assert.ok(Object.isFrozen(POST_STATES) && Object.isFrozen(READ_ONLY_STATES));
});
