// App v5 (UI3 Settings slice C1, keys): Settings > Accounts > Keys, the pure side. What this proves: the 24 slots are a fixed list kept in step with the
// app's own list (names, order, groups, the three sign-in tokens left out); a slot is "saved" only when the app said exactly that (a damaged or missing
// answer is "not known"); only "saved" and "when" are copied from the answer (a key value that was there by mistake never comes through); the requests
// are fixed (an odd name, an action not on the list and the three sign-in tokens send nothing); a pasted key is checked without being repeated.
// No DOM, no network, no timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY_SLOTS, SIGN_INS, KEY_GROUPS, slotOf, slotsOfGroup, readKeys, slotState, keyRequest, keyCheck, keyBodyOf, wordsOf } from '../public/v5/features/settings/keys.model.js';
import { keys as K } from '../public/v5/strings/en.keys.js';
import { SECRET_DEFS } from '../src/core/secrets.js';

const FAKE = 'fake-key-not-real';
const row = (name, patch = {}) => ({ name, label: 'x', group: 'AI', hint: null, internal: false, configured: true, updatedAt: '2026-12-01T10:00:00Z', scheme: 'dpapi-currentuser', ...patch });
const fullList = (patch = {}) => [...Object.keys(SECRET_DEFS).map((name) => row(name, { internal: Boolean(SECRET_DEFS[name].internal), ...(patch[name] ?? {}) }))];

const GROUP_ID = new Map([['AI', 'ai'], ['Voice', 'voice'], ['Captions', 'captions'], ['YouTube', 'youtube'], ['Instagram', 'instagram'], ['Facebook', 'facebook'], ['Phone review', 'phone'], ['Stock clips', 'stock'], ['Research', 'research'], ['Images', 'images'], ['Cloud rendering', 'cloud']]);

test('the 24 slots are the app\'s own typed keys, in its order and groups; the three sign-in tokens are left out and listed on their own', () => {
  const typed = Object.entries(SECRET_DEFS).filter(([, d]) => !d.internal);
  assert.equal(KEY_SLOTS.length, 24);
  assert.deepEqual(KEY_SLOTS.map((s) => s.name), typed.map(([name]) => name), 'the same names in the same order');
  assert.deepEqual(KEY_SLOTS.map((s) => s.group), typed.map(([, d]) => GROUP_ID.get(d.group)), 'the same groups');
  assert.deepEqual([...SIGN_INS], Object.entries(SECRET_DEFS).filter(([, d]) => d.internal).map(([name]) => name));
  assert.deepEqual([...KEY_GROUPS], [...new Set(typed.map(([, d]) => GROUP_ID.get(d.group)))]);
  assert.equal(new Set(KEY_SLOTS.map((s) => s.name)).size, 24);
  assert.equal(Object.isFrozen(KEY_SLOTS) && KEY_SLOTS.every(Object.isFrozen), true);
});

test('every slot, group and sign-in has its words, and the words are plain (a name, a hint, no key)', () => {
  for (const { name } of KEY_SLOTS) {
    assert.ok(K.names[name]?.label, `a name for ${name}`);
    assert.equal(typeof K.names[name].hint, 'string', `a hint for ${name}`);
  }
  assert.deepEqual(Object.keys(K.names), KEY_SLOTS.map((s) => s.name), 'no words for a slot that is not on the list');
  for (const g of KEY_GROUPS) assert.ok(K.groups[g], `a name for the group ${g}`);
  for (const name of SIGN_INS) assert.ok(K.signIns.names[name], name);
  assert.equal(wordsOf('openai_api_key').label, K.names.openai_api_key.label);
  for (const odd of ['__proto__', 'constructor', 'youtube_tokens', 'nope', null, 3]) assert.equal(wordsOf(odd), null, String(odd));
  assert.deepEqual(slotsOfGroup('cloud').map((s) => s.name), ['kaggle_api_token', 'kaggle_api_token_2', 'kaggle_api_token_3']);
});

test('slotOf: a name on the list, else null (never a property lookup)', () => {
  for (const { name } of KEY_SLOTS) assert.equal(slotOf(name), name);
  for (const odd of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'youtube_tokens', 'instagram_tokens', 'facebook_tokens', '', ' openai_api_key', 'OPENAI_API_KEY', 'openai_api_key/../x', null, undefined, 3, ['openai_api_key'], {}]) {
    assert.equal(slotOf(odd), null, String(odd));
  }
});

test('readKeys: saved only when the app said "configured: true"; not set only when it said false; anything else, and a slot it did not send, is not known', () => {
  const got = readKeys(fullList({ openai_api_key: { configured: false, updatedAt: null, scheme: null } }), { timeZone: 'UTC' });
  assert.equal(got.slots.anthropic_api_key.state, 'saved');
  assert.equal(got.slots.openai_api_key.state, 'missing');
  for (const configured of [undefined, null, 'true', 1, 0, {}, [], 'yes']) {
    assert.equal(readKeys(fullList({ gemini_api_key: { configured } }), { timeZone: 'UTC' }).slots.gemini_api_key.state, 'unknown', String(configured));
  }
  assert.equal(readKeys(fullList({ groq_api_key: { configured: false, scheme: 'unreadable' } })).slots.groq_api_key.state, 'unreadable', 'a damaged file is said so');
  const short = readKeys([row('openai_api_key')], { timeZone: 'UTC' });
  assert.equal(short.slots.openai_api_key.state, 'saved');
  assert.equal(short.slots.anthropic_api_key.state, 'unknown', 'a slot the app did not send is not claimed');
  assert.equal(readKeys([row('openai_api_key'), row('openai_api_key', { configured: false })]).slots.openai_api_key.state, 'saved', 'the first row of a name is the one read');
  for (const odd of [null, 3, 'x', {}, { name: 'a' }]) assert.equal(readKeys([odd, row('openai_api_key')]).slots.openai_api_key.state, 'saved', 'a damaged row is skipped');
});

test('readKeys: a damaged answer is null (never "saved")', () => {
  for (const bad of [null, undefined, 'x', 7, true, {}, { list: [] }]) assert.equal(readKeys(bad), null, JSON.stringify(bad));
  assert.deepEqual(Object.values(readKeys([]).slots).map((s) => s.state), Array(24).fill('unknown'));
});

test('readKeys: only the state and the day are copied; a key value, a label or a hint of the app never comes through', () => {
  const got = readKeys(fullList({ openai_api_key: { value: FAKE, secret: FAKE, token: FAKE, label: FAKE, hint: FAKE, data: FAKE } }), { timeZone: 'UTC' });
  assert.doesNotMatch(JSON.stringify(got), /fake-key-not-real/);
  assert.deepEqual(Object.keys(got.slots.openai_api_key).sort(), ['day', 'state']);
  assert.deepEqual(Object.keys(got).sort(), ['signIns', 'slots']);
  assert.equal(Object.isFrozen(got) && Object.isFrozen(got.slots) && Object.isFrozen(got.slots.openai_api_key) && Object.isFrozen(got.signIns), true);
  assert.equal(Object.keys(got.slots).length, 24);
});

test('readKeys: the saved day is "8 Nov" in the given time zone; a bad date gives none', () => {
  assert.equal(readKeys(fullList({ openai_api_key: { updatedAt: '2026-11-08T10:00:00Z' } }), { timeZone: 'UTC' }).slots.openai_api_key.day, '8 Nov');
  for (const bad of ['nope', '', null, 7, {}, '<img src=x onerror=alert(1)>']) assert.equal(readKeys(fullList({ openai_api_key: { updatedAt: bad } }), { timeZone: 'UTC' }).slots.openai_api_key.day, '', String(bad));
  assert.equal(readKeys(fullList({ openai_api_key: { configured: false, updatedAt: '2026-11-08T10:00:00Z' } }), { timeZone: 'UTC' }).slots.openai_api_key.day, '', 'no day for a key that is not saved');
});

test('the three sign-in tokens read as stored, none or not known, and come from their own rows', () => {
  const list = fullList({ youtube_tokens: { configured: true }, instagram_tokens: { configured: false }, facebook_tokens: { configured: 'maybe' } });
  assert.deepEqual({ ...readKeys(list).signIns }, { youtube_tokens: 'stored', instagram_tokens: 'none', facebook_tokens: 'unknown' });
  assert.deepEqual({ ...readKeys([]).signIns }, { youtube_tokens: 'unknown', instagram_tokens: 'unknown', facebook_tokens: 'unknown' });
});

test('slotState: the state of a name on the list; "not known" for anything else or before the first read', () => {
  const got = readKeys(fullList(), { timeZone: 'UTC' });
  assert.equal(slotState(got, 'openai_api_key'), 'saved');
  for (const odd of ['__proto__', 'youtube_tokens', 'nope', null]) assert.equal(slotState(got, odd), 'unknown', String(odd));
  assert.equal(slotState(null, 'openai_api_key'), 'unknown');
});

test('keyRequest: a save is PUT and a remove is DELETE, each for a slot on the list only; the sign-in tokens and odd names build nothing', () => {
  for (const { name } of KEY_SLOTS) {
    // GitHub closed GitHub Models: its old token can only be removed.
    if (name === 'github_models_token') assert.equal(keyRequest('save', name), null, name);
    else assert.deepEqual({ ...keyRequest('save', name) }, { method: 'PUT', path: `/api/secrets/${name}` });
    assert.deepEqual({ ...keyRequest('remove', name) }, { method: 'DELETE', path: `/api/secrets/${name}` });
  }
  for (const name of [...SIGN_INS, '__proto__', 'constructor', '../x', 'a/b', 'openai_api_key?x=1', '', null, undefined, 3]) {
    assert.equal(keyRequest('save', name), null, String(name));
    assert.equal(keyRequest('remove', name), null, String(name));
  }
  for (const action of ['list', 'get', 'PUT', '', null, undefined, 'toString', '__proto__']) assert.equal(keyRequest(action, 'openai_api_key'), null, String(action));
  assert.deepEqual(keyBodyOf(FAKE), { value: FAKE });
});

test('keyCheck: trimmed and accepted, or refused by a reason that never repeats the text', () => {
  assert.deepEqual(keyCheck(`  ${FAKE}\r\n`), { ok: true, value: FAKE });
  for (const [text, kind] of [['', 'keyEmpty'], ['   ', 'keyEmpty'], [null, 'keyEmpty'], [undefined, 'keyEmpty'], [42, 'keyEmpty'], [['a'], 'keyEmpty'], [`${FAKE}\n${FAKE}`, 'keyOneLine'], [`${FAKE}\r${FAKE}`, 'keyOneLine'], ['x'.repeat(4097), 'keyTooLong']]) {
    const got = keyCheck(text);
    assert.equal(got.ok, false, String(text));
    assert.equal(got.kind, kind, String(text));
    assert.deepEqual(Object.keys(got).sort(), ['kind', 'ok'], 'the text is not in the answer');
    assert.ok(K.errors[got.kind], 'a sentence for it');
  }
  assert.equal(keyCheck('x'.repeat(4096)).ok, true);
});
