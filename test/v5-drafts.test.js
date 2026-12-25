// App v5 W1.4 "Never lose typing": the draft store (public/v5/core/drafts.js). Unsaved typing is kept in the browser's localStorage under
// one key per video + field, thrown away after 7 days, and only ever holds the words he typed (never a token, a password or a key).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts, browserStorage, draftKey, hashOf, DRAFT_PREFIX, DRAFT_TTL_MS } from '../public/v5/core/drafts.js';

const DAY = 24 * 60 * 60 * 1000;

function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function setup(seed) {
  const storage = fakeStorage(seed);
  const clock = { t: 1_000_000 };
  const drafts = createDrafts({ storage, now: () => clock.t });
  return { storage, clock, drafts };
}

test('the key is asm.v5.draft.<contentId>.<field>', () => {
  assert.equal(DRAFT_PREFIX, 'asm.v5.draft.');
  assert.equal(draftKey('c_123-ab', 'caption'), 'asm.v5.draft.c_123-ab.caption');
  assert.equal(draftKey('c1', 'line-l7'), 'asm.v5.draft.c1.line-l7');
});

test('the expiry is 7 days', () => {
  assert.equal(DRAFT_TTL_MS, 7 * DAY);
});

test('save stores the text, a hash of the saved text it was typed over, and the time', () => {
  const { storage, drafts } = setup();
  assert.equal(drafts.save('c1', 'caption', 'my new words', 'old words'), true);
  const raw = JSON.parse(storage.getItem('asm.v5.draft.c1.caption'));
  assert.deepEqual(raw, { text: 'my new words', base: hashOf('old words'), at: 1_000_000 });
});

test('read gives the draft back when it differs from the saved text', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'my new words', 'old words');
  assert.deepEqual(drafts.read('c1', 'caption', 'old words'), { text: 'my new words', serverChanged: false });
});

test('read says serverChanged when the saved text is not the one he typed over', () => {
  const { drafts } = setup();
  drafts.save('c1', 'caption', 'my new words', 'old words');
  assert.deepEqual(drafts.read('c1', 'caption', 'someone else edited this'), { text: 'my new words', serverChanged: true });
});

test('read gives null and cleans up when the draft equals the saved text (nothing to restore)', () => {
  const { storage, drafts } = setup();
  drafts.save('c1', 'caption', 'same', 'old');
  assert.equal(drafts.read('c1', 'caption', 'same'), null);
  assert.equal(storage.getItem('asm.v5.draft.c1.caption'), null);
});

test('read gives null when nothing was kept', () => {
  const { drafts } = setup();
  assert.equal(drafts.read('c1', 'caption', 'old'), null);
});

test('a draft older than 7 days is dropped when read; one just inside is kept', () => {
  const { storage, clock, drafts } = setup();
  drafts.save('c1', 'caption', 'typed', 'old');
  clock.t += 7 * DAY - 1;
  assert.equal(drafts.read('c1', 'caption', 'old')?.text, 'typed');
  clock.t += 2;
  assert.equal(drafts.read('c1', 'caption', 'old'), null);
  assert.equal(storage.getItem('asm.v5.draft.c1.caption'), null, 'the old key is removed');
});

test('clear removes only that video and field', () => {
  const { storage, drafts } = setup();
  drafts.save('c1', 'caption', 'a', 'x');
  drafts.save('c1', 'hashtags', 'b', 'x');
  drafts.save('c2', 'caption', 'c', 'x');
  drafts.clear('c1', 'caption');
  assert.equal(storage.getItem('asm.v5.draft.c1.caption'), null);
  assert.notEqual(storage.getItem('asm.v5.draft.c1.hashtags'), null);
  assert.notEqual(storage.getItem('asm.v5.draft.c2.caption'), null);
});

test('sweep drops expired and unreadable drafts, keeps fresh ones, and never touches other keys', () => {
  const { storage, clock, drafts } = setup({ 'other.app.key': 'keep me', 'asm.v5.draft.c9.caption': '{not json' });
  drafts.save('c1', 'caption', 'old one', 'x');
  clock.t += 8 * DAY;
  drafts.save('c2', 'caption', 'fresh one', 'x');
  const removed = drafts.sweep();
  assert.equal(removed, 2);
  assert.equal(storage.getItem('asm.v5.draft.c1.caption'), null);
  assert.equal(storage.getItem('asm.v5.draft.c9.caption'), null);
  assert.notEqual(storage.getItem('asm.v5.draft.c2.caption'), null);
  assert.equal(storage.getItem('other.app.key'), 'keep me');
});

test('the writer refuses fields that are not script line or caption text (no token, password or key is ever stored)', () => {
  const { storage, drafts } = setup();
  for (const field of ['token', 'password', 'apiKey', 'secret', 'access_token', 'caption.x', '', 'line-', '__proto__', 'line- x']) {
    assert.equal(drafts.save('c1', field, 'value', 'base'), false, `refused: ${field}`);
  }
  assert.equal(storage.map.size, 0);
});

test('the writer refuses a bad video id, text that is not a string, and text that is too long', () => {
  const { storage, drafts } = setup();
  assert.equal(drafts.save('../evil', 'caption', 'x', ''), false);
  assert.equal(drafts.save('', 'caption', 'x', ''), false);
  assert.equal(drafts.save('c1', 'caption', { toString: () => 'x' }, ''), false);
  assert.equal(drafts.save('c1', 'caption', 'x'.repeat(6001), ''), false);
  assert.equal(storage.map.size, 0);
  assert.equal(drafts.save('c1', 'caption', 'x'.repeat(6000), ''), true);
});

test('read, clear with a bad field do nothing and do not throw', () => {
  const { drafts } = setup();
  assert.equal(drafts.read('c1', 'token', 'x'), null);
  assert.doesNotThrow(() => drafts.clear('c1', 'token'));
});

test('a script line field is allowed', () => {
  const { drafts } = setup();
  assert.equal(drafts.save('c1', 'line-l_3', 'a line he typed', 'the line'), true);
  assert.equal(drafts.read('c1', 'line-l_3', 'the line')?.text, 'a line he typed');
});

test('a Make shot box field is allowed, narrowly: shot-<line id> only', () => {
  const { storage, drafts } = setup();
  assert.equal(drafts.save('c1', 'shot-l4', 'Two hands move paper cards', ''), true);
  assert.equal(drafts.read('c1', 'shot-l4', '')?.text, 'Two hands move paper cards');
  for (const field of ['shot-', 'shot', 'shot-a b', 'shot-a.b', `shot-${'x'.repeat(61)}`, 'Shot-l4', 'shots-l4']) {
    assert.equal(drafts.save('c1', field, 'x', ''), false, `refused: ${field}`);
  }
  assert.equal(storage.map.size, 1);
});

test('storage that throws (quota full, storage off) never breaks: save says false, the rest do nothing', () => {
  const boom = () => { throw new Error('QuotaExceededError'); };
  const storage = { get length() { return boom(); }, key: boom, getItem: boom, setItem: boom, removeItem: boom };
  const drafts = createDrafts({ storage });
  assert.equal(drafts.save('c1', 'caption', 'x', 'y'), false);
  assert.equal(drafts.read('c1', 'caption', 'y'), null);
  assert.doesNotThrow(() => drafts.clear('c1', 'caption'));
  assert.equal(drafts.sweep(), 0);
});

test('with no storage at all (null) every call is a safe no-op', () => {
  const drafts = createDrafts({ storage: null });
  assert.equal(drafts.save('c1', 'caption', 'x', 'y'), false);
  assert.equal(drafts.read('c1', 'caption', 'y'), null);
  assert.equal(drafts.sweep(), 0);
  assert.doesNotThrow(() => drafts.clear('c1', 'caption'));
});

test('browserStorage gives the window storage, or null when it is missing or the browser refuses it', () => {
  const store = fakeStorage();
  assert.equal(browserStorage({ localStorage: store }), store);
  assert.equal(browserStorage({}), null);
  assert.equal(browserStorage({ get localStorage() { throw new Error('SecurityError'); } }), null);
});

test('hashOf is stable and tells different texts apart', () => {
  assert.equal(hashOf('abc'), hashOf('abc'));
  assert.notEqual(hashOf('abc'), hashOf('abd'));
  assert.equal(hashOf(undefined), hashOf(''));
});

test('a draft stamped in the future is treated as unreadable: dropped on read and by sweep', () => {
  const key = 'asm.v5.draft.c1.caption';
  const { storage, drafts } = setup({ [key]: JSON.stringify({ text: 'x', base: hashOf(''), at: 1e300 }) });
  assert.equal(drafts.read('c1', 'caption', ''), null);
  assert.equal(storage.map.has(key), false);
  storage.map.set(key, JSON.stringify({ text: 'x', base: hashOf(''), at: 1e300 }));
  assert.equal(drafts.sweep(), 1);
});

test('picture post fields: one slide\u2019s text and the kept undo history can be kept; nothing else, and the history may be longer than one line of text', () => {
  const { storage, drafts } = setup();
  assert.equal(draftKey('ip_a1', 'slide-2-heading'), 'asm.v5.draft.ip_a1.slide-2-heading');
  assert.equal(draftKey('ip_a1', 'slide-9-beforeLabel'), 'asm.v5.draft.ip_a1.slide-9-beforeLabel');
  assert.equal(draftKey('ip_a1', 'history'), 'asm.v5.draft.ip_a1.history');
  for (const bad of ['slide-x-heading', 'slide-10-heading', 'slide-2-', 'slide-2-a.b', 'slide--heading', 'token', 'password', 'slide-2-heading-extra']) assert.equal(draftKey('ip_a1', bad), null, bad);
  assert.equal(drafts.save('ip_a1', 'slide-2-heading', 'Naya heading', 'Tool one'), true);
  assert.deepEqual(drafts.read('ip_a1', 'slide-2-heading', 'Tool one').text, 'Naya heading');
  assert.equal(drafts.save('ip_a1', 'slide-2-heading', 'x'.repeat(6001), ''), false, 'a line of text is still capped');
  assert.equal(drafts.save('ip_a1', 'history', 'h'.repeat(30_000), ''), true, 'the history is longer than one line');
  assert.equal(drafts.save('ip_a1', 'history', 'h'.repeat(120_001), ''), false);
  assert.equal(drafts.save('ip_a1', 'token', 'secret', ''), false);
  assert.equal(storage.getItem('asm.v5.draft.ip_a1.token'), null);
});
