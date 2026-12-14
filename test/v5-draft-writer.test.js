// App v5 W1.4: the draft writer (public/v5/core/draft-writer.js) waits 500 ms after the last key before it writes, so typing never
// waits on storage; it writes the last words only; typing back the saved text keeps nothing; and flush writes at once (page closing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftWriter, DRAFT_WAIT_MS } from '../public/v5/core/draft-writer.js';

function fakeTimers() {
  let next = 1;
  const jobs = new Map();
  return {
    set: (fn, ms) => { const id = next++; jobs.set(id, { fn, ms }); return id; },
    clear: (id) => { jobs.delete(id); },
    pending: () => jobs.size,
    delays: () => [...jobs.values()].map((j) => j.ms),
    fireAll: () => { const all = [...jobs.values()]; jobs.clear(); all.forEach((j) => j.fn()); },
  };
}

function setup() {
  const calls = [];
  const drafts = {
    save: (...a) => { calls.push(['save', ...a]); return true; },
    clear: (...a) => { calls.push(['clear', ...a]); },
  };
  const timers = fakeTimers();
  return { calls, timers, writer: createDraftWriter({ drafts, timers }) };
}

test('the wait is 500 ms and nothing is written before it', () => {
  const { calls, timers, writer } = setup();
  assert.equal(DRAFT_WAIT_MS, 500);
  writer.write('c1', 'caption', 'h', 'old');
  assert.deepEqual(timers.delays(), [500]);
  assert.deepEqual(calls, []);
});

test('several keys in a row write once, with the last words', () => {
  const { calls, timers, writer } = setup();
  writer.write('c1', 'caption', 'h', 'old');
  writer.write('c1', 'caption', 'he', 'old');
  writer.write('c1', 'caption', 'hel', 'old');
  assert.equal(timers.pending(), 1);
  timers.fireAll();
  assert.deepEqual(calls, [['save', 'c1', 'caption', 'hel', 'old']]);
});

test('two fields wait on their own', () => {
  const { calls, timers, writer } = setup();
  writer.write('c1', 'caption', 'a', 'x');
  writer.write('c1', 'hashtags', 'b', 'y');
  assert.equal(timers.pending(), 2);
  timers.fireAll();
  assert.equal(calls.length, 2);
});

test('typing the saved words back clears the draft instead of keeping it', () => {
  const { calls, timers, writer } = setup();
  writer.write('c1', 'caption', 'old', 'old');
  timers.fireAll();
  assert.deepEqual(calls, [['clear', 'c1', 'caption']]);
});

test('cancel drops a write that has not happened yet', () => {
  const { calls, timers, writer } = setup();
  writer.write('c1', 'caption', 'typed', 'old');
  writer.cancel('c1', 'caption');
  assert.equal(timers.pending(), 0);
  timers.fireAll();
  assert.deepEqual(calls, []);
});

test('flush writes every waiting field at once and leaves no timer', () => {
  const { calls, timers, writer } = setup();
  writer.write('c1', 'caption', 'a', 'x');
  writer.write('c1', 'title', 'b', 'y');
  writer.flush();
  assert.equal(timers.pending(), 0);
  assert.deepEqual(calls, [['save', 'c1', 'caption', 'a', 'x'], ['save', 'c1', 'title', 'b', 'y']]);
  writer.flush();
  assert.equal(calls.length, 2, 'a second flush has nothing left to write');
});

test('a drafts store that throws never breaks the writer', () => {
  const timers = fakeTimers();
  const drafts = { save: () => { throw new Error('boom'); }, clear: () => { throw new Error('boom'); } };
  const writer = createDraftWriter({ drafts, timers });
  writer.write('c1', 'caption', 'a', 'x');
  assert.doesNotThrow(() => timers.fireAll());
  writer.write('c1', 'caption', 'x', 'x');
  assert.doesNotThrow(() => writer.flush());
});
