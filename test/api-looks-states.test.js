// P1B B3: the state of a script as the Script screen reads it (src/looks/script-state.js): none, writing, failed, ready, recording.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { enqueue } from '../src/jobs/queue.js';
import { currentVersion } from '../src/content/store.js';
import { scriptState } from '../src/looks/script-state.js';
import { seedItem } from './p1b-fixtures.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { createContentItem } from '../src/content/store.js';

const STACK = `Gemini answered 503 at fetch
    at async callGemini (C:\\Users\\someone\\Documents\\app\\src\\ai\\gemini.js:88:11)
    at async Object.run (file:///C:/Users/someone/Documents/app/src/jobs/handlers.js:410:9)`;

function job(db, contentId, status, { error = null, at = null } = {}) {
  const j = enqueue(db, { type: 'content.script', payload: { contentId }, idempotencyKey: `t:${Math.random()}` });
  db.run('UPDATE jobs SET status = ?, last_error = ?, created_at = COALESCE(?, created_at) WHERE id = ?', status, error, at, j.id);
  return j;
}
const state = (db, id) => scriptState(db, id, currentVersion(db, id));
let shared;
const db0 = () => (shared ??= freshDb());

test('no version and no job: none', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Empty', series: 'ai-in-30', pillar: 'tutorial' });
  assert.deepEqual(state(db, item.id), { state: 'none', error: null, jobId: null });
});

test('a queued, running or paused script job: writing, with its id', () => {
  const db = freshDb();
  for (const status of ['queued', 'running', 'paused']) {
    const item = createContentItem(db, { title: status, series: 'ai-in-30', pillar: 'tutorial' });
    const j = job(db, item.id, status, { error: status === 'paused' ? 'Waiting for the free quota to come back' : null });
    assert.deepEqual(state(db, item.id), { state: 'writing', error: null, jobId: j.id }, status);
  }
});

test('writing wins over an older version: the screen waits for the new script', () => {
  const db = freshDb();
  const { item } = seedItem(db, settingsFor(db));
  const j = job(db, item.id, 'running');
  assert.equal(state(db, item.id).state, 'writing');
  assert.equal(state(db, item.id).jobId, j.id);
});

test('a failed job and no version: failed, with a plain error and no stack, path or file name', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Failed', series: 'ai-in-30', pillar: 'tutorial' });
  job(db, item.id, 'failed', { error: STACK });
  const s = state(db, item.id);
  assert.equal(s.state, 'failed');
  assert.equal(s.jobId, null);
  assert.equal(s.error, 'Gemini answered 503 at fetch');
  assert.doesNotMatch(s.error, /C:|\\|\.js|    at /);
});

test('an error that is only a stack or a path becomes one plain sentence; a missing error too', () => {
  const db = freshDb();
  for (const error of [null, '', 'C:\\Users\\someone\\data\\app.db', 'Error: /home/user/app/src/x.js:3:4', '    at async run (file:///x/y.js:1:1)']) {
    const item = createContentItem(db, { title: String(error), series: 'ai-in-30', pillar: 'tutorial' });
    job(db, item.id, 'failed', { error });
    const s = state(db, item.id);
    assert.equal(s.state, 'failed');
    assert.equal(s.error, 'The script could not be written. Try again.', String(error));
  }
});

const GENERIC = 'The script could not be written. Try again.';
// Nothing of a private place, a key or a program's inside may reach the screen.
const LEAK = /nas-home|private-share|Program Files|secret notes|key\.txt|\/home\/|private|script\.json|draft\.json|AIza|sk-proj|eyJ|Bearer|example\.com|https?|\\|:\/|\.json|\.txt|\.js\b|REDACTED|reading|undefined/;

test('private places, keys and addresses never reach the screen', () => {
  for (const error of [
    'Cannot open \\\\nas-home\\private-share\\scripts\\draft.json now',
    'Could not read C:\\Program Files\\App\\secret notes\\key.txt: access denied',
    "Failed to load '/home/x/private/script.json'",
    'Failed to load "/home/x/private folder/script.json" today',
    'Request to generativelanguage.example.com/v1/models?key=AIzaSyA1234567890abcdefghijklmnopqrstuv failed',
    'Rejected sk-proj-abcdefghijklmnopqrstuvwxyz123456',
    'Rejected Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijkl',
    'GET https://api.example.com/v1/x?key=abc failed with 503',
    "Error: ENOENT: no such file or directory, open 'C:\\Users\\someone\\data\\x.json'",
    'Could not save ~/private/notes.txt',
  ]) {
    const item = createContentItem(db0(), { title: 'Leak', series: 'ai-in-30', pillar: 'tutorial' });
    job(db0(), item.id, 'failed', { error });
    const s = state(db0(), item.id);
    assert.equal(s.state, 'failed', error);
    assert.doesNotMatch(s.error, LEAK, error);
    assert.ok(s.error.length > 0 && s.error.length <= 200, error);
  }
});

// A secret, a private place or an address left in the sentence: the part of each input that must never be shown.
const SECRET_PART = /Hunter2|abc123def|github_pat|0123456789abcdef0123456789abcdef|eyJ|someone|secret dir|secret notes|keyfile|127\.0|100\.101|\[::1\]|localhost|11434|8787|@|example\.com|REDACTED|realuser|\\|:\/|~/;

test('keys, hex keys, tokens, file and web addresses, spaced paths, IP addresses and e-mail addresses never reach the screen', () => {
  const inputs = [
    'Request failed with password=Hunter2Hunter2',
    'Request failed with KEY=abc123def456ghi789jkl',
    'Rejected github_pat_11ABCDEFGHIJ0123456789_abcdefghij today',
    'Rejected 0123456789abcdef0123456789abcdef today',
    'Rejected eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXBhcnQ today',
    'Could not read file:///C:/Users/someone/secret dir/keyfile',
    'Could not read file:///home/someone/secret dir/keyfile and stopped',
    'Could not read /home/someone/secret notes/keyfile',
    'Could not read /home/someone/secret notes/keyfile and stopped',
    'Could not reach 127.0.0.1:8787',
    'Could not reach 100.101.102.103',
    'Could not reach [::1]:8787 now',
    'Could not reach localhost:11434',
    'Could not reach localhost',
    'Sent to realuser123@example.com',
    'The reference QWxhZGRpbjpvcGVuIHNlc2FtZTEyMzQ1 was refused',
    'The reference QWxhZGRpbjpvcGVuIHNlc2FtZTEyMzQ1Njc4OTAx/+= was refused',
    'Could not read http://example.com/a b?c=1 today',
    'Could not read https://example.com/private/x?key=1',
  ];
  for (const error of inputs) {
    const item = createContentItem(db0(), { title: 'Cut', series: 'ai-in-30', pillar: 'tutorial' });
    job(db0(), item.id, 'failed', { error });
    const out = state(db0(), item.id).error;
    assert.doesNotMatch(out, SECRET_PART, error);
    assert.doesNotMatch(out, /https?|file:/, error);
    assert.ok(out.length > 0 && out.length <= 200, error);
  }
});

test('a long mixed letter-and-digit token is not shown; long plain words and short mixed ones are', () => {
  const show = (error) => {
    const item = createContentItem(db0(), { title: 'Token', series: 'ai-in-30', pillar: 'tutorial' });
    job(db0(), item.id, 'failed', { error });
    return state(db0(), item.id).error;
  };
  assert.equal(show('The reference QWxhZGRpbjpvcGVuIHNlc2FtZTEyMzQ1 was refused'), GENERIC);
  assert.equal(show('Gemini 2.5 answered 503 at fetch'), 'Gemini 2.5 answered 503 at fetch');
  assert.equal(show('Internationalization failed'), 'Internationalization failed');
});

test('an error that looks like a bug of the app is the one plain sentence', () => {
  for (const error of ["Cannot read properties of undefined (reading 'scenes')", 'scene.visual is not a function', 'pkg is not defined', 'x is not iterable', 'Unexpected token < in JSON at position 0']) {
    const item = createContentItem(db0(), { title: 'Bug', series: 'ai-in-30', pillar: 'tutorial' });
    job(db0(), item.id, 'failed', { error });
    assert.equal(state(db0(), item.id).error, GENERIC, error);
  }
});

test('a plain sentence about the service stays as it is', () => {
  for (const error of ['Gemini answered 503 at fetch', 'The free quota is used up for today.', 'The AI took too long to answer']) {
    const item = createContentItem(db0(), { title: 'Plain', series: 'ai-in-30', pillar: 'tutorial' });
    job(db0(), item.id, 'failed', { error });
    assert.equal(state(db0(), item.id).error, error);
  }
});

test('a long error is cut', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Long', series: 'ai-in-30', pillar: 'tutorial' });
  job(db, item.id, 'failed', { error: `Too long ${'x'.repeat(500)}` });
  assert.ok(state(db, item.id).error.length <= 200);
});

test('a failed job older than the current version is history: ready', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Old failure', series: 'ai-in-30', pillar: 'tutorial' });
  job(db, item.id, 'failed', { error: 'Gemini answered 503', at: '2020-01-01T00:00:00.000Z' });
  const { item: seeded } = seedItem(db, settingsFor(db));
  job(db, seeded.id, 'failed', { error: 'old', at: '2020-01-01T00:00:00.000Z' });
  assert.deepEqual(state(db, seeded.id), { state: 'ready', error: null, jobId: null });
});

test('a failed job newer than the current version (a rewrite that failed): failed', () => {
  const db = freshDb();
  const { item } = seedItem(db, settingsFor(db));
  job(db, item.id, 'failed', { error: 'Gemini answered 503', at: '2999-01-01T00:00:00.000Z' });
  assert.deepEqual(state(db, item.id), { state: 'failed', error: 'Gemini answered 503', jobId: null });
});

test('a version and no job: ready', () => {
  const db = freshDb();
  const { item } = seedItem(db, settingsFor(db));
  assert.deepEqual(state(db, item.id), { state: 'ready', error: null, jobId: null });
});

test('another video\'s jobs do not count', () => {
  const db = freshDb();
  const { item } = seedItem(db, settingsFor(db));
  const other = createContentItem(db, { title: 'Other', series: 'ai-in-30', pillar: 'tutorial' });
  job(db, other.id, 'running');
  job(db, other.id, 'failed', { error: 'nope', at: '2999-01-01T00:00:00.000Z' });
  assert.equal(state(db, item.id).state, 'ready');
});

test('a video made from his recording: recording, whatever the jobs say', () => {
  const f = recordingVideo();
  job(f.db, f.id, 'running');
  assert.deepEqual(state(f.db, f.id), { state: 'recording', error: null, jobId: null });
});

test('the answer is frozen', () => {
  const db = freshDb();
  const item = createContentItem(db, { title: 'Frozen', series: 'ai-in-30', pillar: 'tutorial' });
  assert.ok(Object.isFrozen(state(db, item.id)));
});
