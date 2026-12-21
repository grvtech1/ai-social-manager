// App v5 (UI3 Settings slice C1, keys): what the keys part DOES, run against a stand-in app (no browser, no network, no real key, no real account).
// What this proves: nothing but a read happens on load; a first save goes straight through and the list is read again; replacing and removing open a
// confirm and send nothing until it is confirmed; one request at a time (a double press sends one, also while another part of the page is busy); a phone
// sends nothing; the three sign-in tokens and any odd name send nothing; the pasted key is in the one request body only (wiped when the request ends)
// and in no state, message or error; an error is told by its code only; a late answer after leaving draws nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeysController } from '../public/v5/features/settings/keys.ctl.js';
import { KEY_SLOTS, SIGN_INS } from '../public/v5/features/settings/keys.model.js';
import { keys as K } from '../public/v5/strings/en.keys.js';
import { SECRET_DEFS } from '../src/core/secrets.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 12; i += 1) await tick(); };

const FAKE = 'fake-key-not-real';
const FAKE2 = 'fake-key-two-not-real';
const RAW = 'RAW-WORDS-OF-THE-APP-SENTINEL';
const refusal = (code, status = 403) => Object.assign(new Error(`${RAW} ${FAKE}`), { code, status });

/** A stand-in app: it holds which keys are saved (and their values, privately), answers the list without any value, obeys PUT and DELETE. */
function fakeSecrets({ saved = [], rules = {} } = {}) {
  const store = new Map(saved.map((name) => [name, { value: 'old-value-not-real', updatedAt: '2026-11-08T10:00:00Z' }]));
  const calls = [];
  const rowOf = (name) => ({ name, label: SECRET_DEFS[name].label, group: SECRET_DEFS[name].group, hint: null, internal: Boolean(SECRET_DEFS[name].internal), configured: store.has(name), updatedAt: store.get(name)?.updatedAt ?? null, scheme: store.has(name) ? 'dpapi-currentuser' : null });
  const request = async (method, path, body) => {
    calls.push([method, path, body === undefined ? undefined : structuredClone(body)]); // a snapshot: the part wipes the body it sent
    const rule = rules[`${method} ${path}`];
    if (rule?.hold) await rule.hold;
    if (rule?.throw) throw rule.throw;
    if (rule?.answer !== undefined) return rule.answer;
    let m;
    if (method === 'GET' && path === '/api/secrets') return Object.keys(SECRET_DEFS).map(rowOf);
    if (method === 'PUT' && (m = path.match(/^\/api\/secrets\/(\w+)$/))) {
      if (SECRET_DEFS[m[1]]?.internal || !body?.value) throw refusal('invalid', 400);
      store.set(m[1], { value: body.value, updatedAt: '2026-12-22T10:00:00Z' });
      return rowOf(m[1]);
    }
    if (method === 'DELETE' && (m = path.match(/^\/api\/secrets\/(\w+)$/))) { store.delete(m[1]); return { removed: m[1] }; }
    throw refusal('not_found', 404);
  };
  return { request, calls, store, writes: () => calls.filter(([m]) => m !== 'GET'), reads: () => calls.filter(([m]) => m === 'GET').map(([, p]) => p) };
}

async function open(app, extra = {}) {
  const flags = { phone: extra.phone === true, blocked: false, phoneSeen: 0 };
  const ctl = createKeysController({ request: app.request, phone: () => flags.phone, onPhone: () => { flags.phone = true; flags.phoneSeen += 1; }, blocked: () => flags.blocked, timeZone: 'UTC' });
  const seen = [];
  ctl.subscribe((s) => seen.push(JSON.stringify(s)));
  await ctl.load();
  return { ctl, flags, seen };
}
const everything = ({ ctl, seen }) => [JSON.stringify(ctl.state()), ...seen].join('\n');
const stateOf = (ctl, name) => ctl.state().keys.data.slots[name].state;

test('load reads the list once and changes nothing; before the answer it says it is reading', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const ctl = createKeysController({ request: app.request, phone: () => false, timeZone: 'UTC' });
  assert.equal(ctl.state().keys.status, 'idle');
  const pending = ctl.load();
  assert.equal(ctl.state().keys.status, 'loading');
  await pending;
  assert.deepEqual(app.reads(), ['/api/secrets']);
  assert.deepEqual(app.writes(), [], 'looking never changes anything');
  assert.equal(ctl.state().keys.status, 'ready');
  assert.equal(stateOf(ctl, 'openai_api_key'), 'saved');
  assert.equal(stateOf(ctl, 'anthropic_api_key'), 'missing');
  assert.equal(ctl.state().keys.data.slots.openai_api_key.day, '8 Nov');
});

test('a damaged answer is "not known", never "saved"; an error is told by its kind, with Try again or Reload page', async () => {
  const damaged = await open(fakeSecrets({ rules: { 'GET /api/secrets': { answer: { oops: true } } } }));
  assert.equal(damaged.ctl.state().keys.status, 'failed');
  assert.equal(damaged.ctl.state().keys.data, null);
  for (const [code, kind] of [['offline', 'offline'], ['csrf', 'stale'], ['bad_origin', 'stale'], ['whatever', 'other']]) {
    const o = await open(fakeSecrets({ rules: { 'GET /api/secrets': { throw: refusal(code, code === 'offline' ? 0 : 403) } } }));
    assert.deepEqual([o.ctl.state().keys.status, o.ctl.state().keys.kind], ['failed', kind], code);
    assert.equal(everything(o).includes(RAW), false, 'the app\'s own words never show');
  }
});

test('a first save sends one PUT with the key, reads the list again and says what that shows; the key is in no state', async () => {
  const app = fakeSecrets();
  const o = await open(app);
  await o.ctl.save('openai_api_key', `  ${FAKE}  `);
  assert.deepEqual(app.writes(), [['PUT', '/api/secrets/openai_api_key', { value: FAKE }]]);
  assert.deepEqual(app.reads(), ['/api/secrets', '/api/secrets'], 'the list was read again after the change');
  assert.equal(stateOf(o.ctl, 'openai_api_key'), 'saved');
  const m = o.ctl.state().message;
  assert.deepEqual([m.tone, m.kind, m.scope], ['ok', 'saved', 'openai_api_key']);
  assert.equal(m.text, 'The key for ChatGPT (OpenAI) key is saved.');
  assert.equal(o.ctl.state().busy, null);
  assert.equal(everything(o).includes(FAKE), false, 'the key is in no state at any moment');
});

test('the body of a save is wiped when the request ends: whoever still holds that object sees no key', async () => {
  const app = fakeSecrets();
  let held = null;
  const request = (method, path, body) => { if (method === 'PUT') held = body; return app.request(method, path, body); };
  const ctl = createKeysController({ request, timeZone: 'UTC' });
  await ctl.load();
  await ctl.save('groq_api_key', FAKE);
  assert.ok(held);
  assert.equal(held.value, null);
});

test('a save pressed twice, or on another slot while it runs, sends one request', async () => {
  let release;
  const app = fakeSecrets({ rules: { 'PUT /api/secrets/openai_api_key': { hold: new Promise((r) => { release = r; }) } } });
  const o = await open(app);
  const first = o.ctl.save('openai_api_key', FAKE);
  await tick();
  assert.equal(o.ctl.state().busy, 'openai_api_key');
  await o.ctl.save('openai_api_key', FAKE);
  await o.ctl.save('gemini_api_key', FAKE2);
  assert.equal(app.writes().length, 1, 'one request in all');
  release();
  await first;
  assert.equal(app.writes().length, 1);
  assert.equal(o.ctl.state().busy, null);
});

test('nothing is sent while another part of the page has a request running', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const o = await open(app);
  o.flags.blocked = true;
  await o.ctl.save('gemini_api_key', FAKE);
  o.ctl.askRemove('openai_api_key');
  o.ctl.askReplace('openai_api_key', FAKE);
  assert.deepEqual(app.writes(), []);
  assert.equal(o.ctl.state().confirm, null);
  assert.equal(o.ctl.canTake(), false);
  o.flags.blocked = false;
  assert.equal(o.ctl.canTake(), true);
});

test('a pasted key that is empty, has two lines or is far too long is refused without a request, and the text is not repeated', async () => {
  const app = fakeSecrets();
  const o = await open(app);
  for (const [text, kind] of [['', 'keyEmpty'], ['  ', 'keyEmpty'], [null, 'keyEmpty'], [`${FAKE}\n${FAKE}`, 'keyOneLine'], [`${FAKE}${'x'.repeat(5000)}`, 'keyTooLong']]) {
    await o.ctl.save('openai_api_key', text);
    const m = o.ctl.state().message;
    assert.equal(m.kind, kind);
    assert.equal(m.text, K.errors[kind]);
    assert.equal(m.scope, 'openai_api_key');
    assert.equal(everything(o).includes(FAKE), false);
  }
  assert.deepEqual(app.writes(), []);
});

test('a slot that already holds a key is not saved over from the plain Save: it goes through Replace and its confirm', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const o = await open(app);
  await o.ctl.save('openai_api_key', FAKE);
  assert.deepEqual(app.writes(), []);
});

test('Replace opens a confirm and sends nothing; Cancel closes it; Confirm sends one PUT with the key the page just took out of its field', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const o = await open(app);
  o.ctl.askReplace('openai_api_key', FAKE);
  assert.deepEqual({ ...o.ctl.state().confirm }, { kind: 'replace', name: 'openai_api_key' });
  assert.deepEqual(app.writes(), []);
  o.ctl.cancel();
  assert.equal(o.ctl.state().confirm, null);
  assert.deepEqual(app.writes(), []);
  o.ctl.askReplace('openai_api_key', FAKE);
  const sending = o.ctl.confirm(FAKE2); // the page took the text out of its field and empties it; the confirm uses what it was given
  const again = o.ctl.confirm(FAKE2); // a second press of Confirm
  await sending;
  await again;
  assert.deepEqual(app.writes(), [['PUT', '/api/secrets/openai_api_key', { value: FAKE2 }]]);
  assert.equal(o.ctl.state().confirm, null);
  assert.equal(o.ctl.state().message.kind, 'saved');
  assert.equal(everything(o).includes(FAKE2) || everything(o).includes(FAKE), false);
});

test('Replace with nothing pasted, or a bad paste, asks nothing and says why; a confirm whose field was emptied meanwhile sends nothing', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const o = await open(app);
  o.ctl.askReplace('openai_api_key', '');
  assert.equal(o.ctl.state().confirm, null);
  assert.equal(o.ctl.state().message.kind, 'keyEmpty');
  o.ctl.askReplace('openai_api_key', `${FAKE}\n${FAKE}`);
  assert.equal(o.ctl.state().message.kind, 'keyOneLine');
  o.ctl.askReplace('openai_api_key', FAKE);
  await o.ctl.confirm('');
  assert.equal(o.ctl.state().confirm, null, 'the confirm closed');
  assert.equal(o.ctl.state().message.kind, 'keyEmpty');
  assert.deepEqual(app.writes(), []);
});

test('Remove opens a confirm and sends nothing until it is confirmed; then one DELETE, the list is read again, and the sentence comes from it', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const o = await open(app);
  o.ctl.askRemove('openai_api_key');
  assert.deepEqual({ ...o.ctl.state().confirm }, { kind: 'remove', name: 'openai_api_key' });
  assert.deepEqual(app.writes(), []);
  const sending = o.ctl.confirm();
  await o.ctl.confirm();
  await sending;
  assert.deepEqual(app.writes(), [['DELETE', '/api/secrets/openai_api_key', undefined]]);
  assert.equal(stateOf(o.ctl, 'openai_api_key'), 'missing');
  assert.deepEqual([o.ctl.state().message.tone, o.ctl.state().message.kind], ['ok', 'removed']);
});

test('Remove asks nothing for a slot that is not set; and when the app still lists the key afterwards the page says so, not "removed"', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'], rules: { 'DELETE /api/secrets/openai_api_key': { answer: { removed: 'openai_api_key' } } } });
  const o = await open(app);
  o.ctl.askRemove('gemini_api_key');
  assert.equal(o.ctl.state().confirm, null);
  o.ctl.askRemove('openai_api_key');
  await o.ctl.confirm();
  assert.equal(stateOf(o.ctl, 'openai_api_key'), 'saved', 'what is shown is what the app reports');
  assert.equal(o.ctl.state().message.kind, 'stillSaved');
  assert.equal(o.ctl.state().message.tone, 'info');
});

test('the three sign-in tokens and odd names send nothing, whatever the page asks', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const o = await open(app);
  for (const name of [...SIGN_INS, '__proto__', 'constructor', '../x', 'nope', '', null, undefined, 3]) {
    await o.ctl.save(name, FAKE);
    o.ctl.askRemove(name);
    o.ctl.askReplace(name, FAKE);
    assert.equal(o.ctl.state().confirm, null, String(name));
  }
  assert.deepEqual(app.writes(), []);
});

test('a phone sends nothing and keeps nothing: every press says "only on the laptop"; the list can still be read', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const o = await open(app, { phone: true });
  assert.deepEqual(app.reads(), ['/api/secrets']);
  await o.ctl.save('gemini_api_key', FAKE);
  assert.equal(o.ctl.state().message.kind, 'laptop');
  o.ctl.askReplace('openai_api_key', FAKE);
  o.ctl.askRemove('openai_api_key');
  await o.ctl.confirm(FAKE);
  assert.deepEqual(app.writes(), []);
  assert.equal(o.ctl.state().confirm, null);
  assert.equal(o.ctl.canTake(), false, 'the page does not take text out of a field on a phone');
});

test('an error of the app is told by its code only; the list is read again anyway; the old key stays; the page limits itself when the app says "laptop only"', async () => {
  for (const [code, status, kind] of [['invalid', 400, 'rejected'], ['offline', 0, 'offline'], ['csrf', 403, 'stale'], ['laptop_only', 403, 'laptop'], ['boom', 500, 'rejected']]) {
    const app = fakeSecrets({ saved: ['openai_api_key'], rules: { 'PUT /api/secrets/gemini_api_key': { throw: refusal(code, status) } } });
    const o = await open(app);
    await o.ctl.save('gemini_api_key', FAKE);
    const m = o.ctl.state().message;
    assert.equal(m.kind, kind, code);
    assert.equal(m.scope, 'gemini_api_key');
    assert.deepEqual(app.reads(), ['/api/secrets', '/api/secrets'], `${code}: the list was read again`);
    assert.equal(stateOf(o.ctl, 'openai_api_key'), 'saved', 'the old key stays');
    assert.equal(stateOf(o.ctl, 'gemini_api_key'), 'missing');
    assert.equal(everything(o).includes(RAW), false, `${code}: the app's own words never show`);
    assert.equal(everything(o).includes(FAKE), false, `${code}: the key never shows`);
    assert.equal(o.flags.phoneSeen, code === 'laptop_only' ? 1 : 0, code);
    assert.equal(m.retry, ['offline', 'other'].includes(kind), code);
    assert.equal(m.reload, kind === 'stale', code);
  }
});

test('when the list cannot be read after a change the state is "not known" and the page says so; it does not claim the key was saved', async () => {
  const app = fakeSecrets();
  const o = await open(app);
  app.calls.length = 0;
  let reads = 0;
  const flaky = createKeysController({
    request: async (method, path, body) => { if (method === 'GET' && (reads += 1) > 1) throw refusal('offline', 0); return app.request(method, path, body); },
    timeZone: 'UTC',
  });
  await flaky.load();
  await flaky.save('openai_api_key', FAKE);
  assert.equal(flaky.state().keys.status, 'failed');
  assert.equal(flaky.state().message.kind, 'unread');
  assert.equal(JSON.stringify(flaky.state()).includes(FAKE), false);
  assert.equal(o.ctl.state().keys.status, 'ready');
});

test('a read that is slower than a newer one is dropped (the newest read wins)', { timeout: 10000 }, async () => {
  // Review item 4. The first read's answer is made BEFORE it waits (as a real slow answer is), so it holds the OLD list when it finally lands.
  let release;
  let calls = 0;
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const ctl = createKeysController({
    request: async (method, path, body) => {
      calls += 1;
      const answer = await app.request(method, path, body);
      if (calls === 1) await new Promise((r) => { release = r; }); // the first read is slow and old
      return answer;
    },
    timeZone: 'UTC',
  });
  const slow = ctl.load();
  await tick();
  app.store.clear();
  await ctl.load();
  assert.equal(stateOf(ctl, 'openai_api_key'), 'missing');
  release();
  await slow;
  assert.equal(stateOf(ctl, 'openai_api_key'), 'missing', 'the old answer (it said saved) did not overwrite the newer one');
});

test('a slot whose saved file cannot be read is said so, can be saved again without a confirm, and can be removed', async () => {
  const app = fakeSecrets({ rules: { 'GET /api/secrets': { answer: Object.keys(SECRET_DEFS).map((name) => ({ name, configured: false, internal: Boolean(SECRET_DEFS[name].internal), updatedAt: null, scheme: name === 'groq_api_key' ? 'unreadable' : null })) } } });
  const o = await open(app);
  assert.equal(stateOf(o.ctl, 'groq_api_key'), 'unreadable');
  o.ctl.askRemove('groq_api_key');
  assert.equal(o.ctl.state().confirm.kind, 'remove');
  o.ctl.cancel();
  await o.ctl.save('groq_api_key', FAKE);
  assert.deepEqual(app.writes(), [['PUT', '/api/secrets/groq_api_key', { value: FAKE }]]);
});

test('a late answer after the part was left draws nothing and the key is gone with it', async () => {
  let release;
  const app = fakeSecrets({ rules: { 'PUT /api/secrets/openai_api_key': { hold: new Promise((r) => { release = r; }) } } });
  const o = await open(app);
  const drawn = [];
  o.ctl.subscribe((s) => drawn.push(s.busy));
  const sending = o.ctl.save('openai_api_key', FAKE);
  await tick();
  const before = drawn.length;
  o.ctl.destroy();
  release();
  await sending;
  await flush();
  assert.equal(drawn.length, before, 'nothing was drawn after leaving');
  assert.equal(app.reads().length, 1, 'and no list was read for a page that is gone');
});

// ---------- fix round (review of C1) ----------
const NOTHING = /nothing was changed|still in use|old key, if there was one/i;

test('item 1: no sentence about a failed change claims "nothing was changed" or that the old key is in use (the app may have applied it)', () => {
  for (const kind of ['offline', 'other', 'rejected']) assert.doesNotMatch(K.errors[kind], NOTHING, kind);
  assert.doesNotMatch(K.readFailed, NOTHING, 'a list that cannot be read after a change must not say "nothing was changed" either');
  for (const [kind, text] of Object.entries(K.said)) assert.doesNotMatch(text, NOTHING, kind);
});

test('item 1: a first save whose answer was lost after the app applied it reads Saved, and the sentence does not say nothing changed', { timeout: 10000 }, async () => {
  const app = fakeSecrets();
  const request = async (method, path, body) => {
    const out = await app.request(method, path, body);
    if (method === 'PUT') throw refusal('offline', 0); // the app saved it; only the answer was lost
    return out;
  };
  const ctl = createKeysController({ request, timeZone: 'UTC' });
  await ctl.load();
  await ctl.save('openai_api_key', FAKE);
  assert.equal(stateOf(ctl, 'openai_api_key'), 'saved', 'the row is what the app reports now');
  const m = ctl.state().message;
  assert.doesNotMatch(m.text, NOTHING);
  assert.match(m.text, /shows as saved/);
  assert.equal(m.tone, 'info');
  assert.equal(JSON.stringify(ctl.state()).includes(FAKE), false);
});

test('item 1: a first save that really did not happen says the key was not saved; one the app refused is told without any claim about the old key', { timeout: 10000 }, async () => {
  for (const [code, status, kind] of [['offline', 0, 'offline'], ['invalid', 400, 'rejected']]) {
    const app = fakeSecrets({ rules: { 'PUT /api/secrets/gemini_api_key': { throw: refusal(code, status) } } });
    const o = await open(app);
    await o.ctl.save('gemini_api_key', FAKE);
    const m = o.ctl.state().message;
    assert.equal(m.kind, kind, code);
    assert.doesNotMatch(m.text, NOTHING, code);
    assert.equal(stateOf(o.ctl, 'gemini_api_key'), 'missing');
  }
});

test('item 1: a replace whose answer was lost does not claim the old key is in use: the row says Saved and the sentence says it cannot tell which key it is', { timeout: 10000 }, async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const request = async (method, path, body) => {
    const out = await app.request(method, path, body);
    if (method === 'PUT') throw refusal('offline', 0); // applied, answer lost
    return out;
  };
  const ctl = createKeysController({ request, timeZone: 'UTC' });
  await ctl.load();
  ctl.askReplace('openai_api_key', FAKE2);
  await ctl.confirm(FAKE2);
  assert.equal(stateOf(ctl, 'openai_api_key'), 'saved');
  const m = ctl.state().message;
  assert.doesNotMatch(m.text, NOTHING);
  assert.match(m.text, /may still be the old key/);
  assert.equal(app.store.get('openai_api_key').value, FAKE2, 'and the stand-in app did apply it');
});

test('item 1: a remove whose answer was lost after the app applied it says it is removed (the list read back shows it)', { timeout: 10000 }, async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const request = async (method, path, body) => {
    const out = await app.request(method, path, body);
    if (method === 'DELETE') throw refusal('offline', 0);
    return out;
  };
  const ctl = createKeysController({ request, timeZone: 'UTC' });
  await ctl.load();
  ctl.askRemove('openai_api_key');
  await ctl.confirm();
  assert.equal(stateOf(ctl, 'openai_api_key'), 'missing');
  assert.deepEqual([ctl.state().message.tone, ctl.state().message.kind], ['info', 'removed'], 'what the list shows, said quietly (the answer itself was lost)');
  assert.doesNotMatch(ctl.state().message.text, NOTHING);
});

test('item 1: after a failed change whose list cannot be read, the page says the state is not known (no claim either way)', { timeout: 10000 }, async () => {
  const app = fakeSecrets();
  let reads = 0;
  const request = async (method, path, body) => {
    if (method === 'GET' && (reads += 1) > 1) throw refusal('offline', 0);
    if (method === 'PUT') throw refusal('offline', 0);
    return app.request(method, path, body);
  };
  const ctl = createKeysController({ request, timeZone: 'UTC' });
  await ctl.load();
  await ctl.save('openai_api_key', FAKE);
  assert.equal(ctl.state().message.kind, 'unread');
  assert.doesNotMatch(ctl.state().message.text, NOTHING);
});

test('item 2: while the list is not known (could not be read) Save, Replace, Remove and Confirm do nothing, and no question waits for a later Refresh', { timeout: 10000 }, async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  let failing = true;
  const request = async (method, path, body) => {
    if (failing && method === 'GET') throw refusal('offline', 0);
    return app.request(method, path, body);
  };
  const ctl = createKeysController({ request, timeZone: 'UTC' });
  await ctl.load();
  assert.equal(ctl.state().keys.status, 'failed');
  await ctl.save('gemini_api_key', FAKE);
  ctl.askReplace('openai_api_key', FAKE);
  assert.equal(ctl.state().confirm, null, 'Replace asks nothing');
  ctl.askRemove('openai_api_key');
  assert.equal(ctl.state().confirm, null, 'Remove asks nothing');
  await ctl.confirm(FAKE);
  assert.equal(ctl.state().confirm, null, 'no invisible question');
  assert.equal(ctl.canTake(), false, 'the page does not take text out of a field either');
  assert.deepEqual(app.writes(), []);
  failing = false;
  await ctl.load();
  assert.equal(ctl.state().keys.status, 'ready');
  assert.equal(ctl.state().confirm, null, 'and none appears after Refresh');
  assert.equal(ctl.canTake(), true);
});

test('item 2: a question that is open is dropped when the list can no longer be read, and Confirm then sends nothing', { timeout: 10000 }, async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  let failing = false;
  const request = async (method, path, body) => {
    if (failing && method === 'GET') throw refusal('offline', 0);
    return app.request(method, path, body);
  };
  const ctl = createKeysController({ request, timeZone: 'UTC' });
  await ctl.load();
  ctl.askRemove('openai_api_key');
  assert.equal(ctl.state().confirm.kind, 'remove');
  failing = true;
  await ctl.load();
  assert.equal(ctl.state().keys.status, 'failed');
  assert.equal(ctl.state().confirm, null, 'the question went with the list');
  await ctl.confirm();
  assert.deepEqual(app.writes(), []);
  failing = false;
  await ctl.load();
  assert.equal(ctl.state().confirm, null, 'it does not come back');
});

test('item 2: a slot the list shows as "not known" (a damaged row) is never saved over from Save: it asks first, like a saved key', { timeout: 10000 }, async () => {
  const rows = Object.keys(SECRET_DEFS).map((name) => ({ name, configured: name === 'groq_api_key' ? 'maybe' : false, internal: Boolean(SECRET_DEFS[name].internal), updatedAt: null, scheme: null }));
  const app = fakeSecrets({ rules: { 'GET /api/secrets': { answer: rows } } });
  const o = await open(app);
  assert.equal(stateOf(o.ctl, 'groq_api_key'), 'unknown');
  await o.ctl.save('groq_api_key', FAKE);
  assert.deepEqual(app.writes(), [], 'Save sends nothing over a slot that may hold a key');
  o.ctl.askReplace('groq_api_key', FAKE);
  assert.deepEqual({ ...o.ctl.state().confirm }, { kind: 'replace', name: 'groq_api_key' });
  assert.deepEqual(app.writes(), [], 'and the question comes first');
});

test('item 4: two reads in a row — the first one answers AFTER the second and is dropped, also while a change is on its way', { timeout: 10000 }, async () => {
  let n = 0;
  const releases = [];
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const ctl = createKeysController({
    request: async (method, path, body) => {
      const answer = await app.request(method, path, body); // made now: it is the list as it is NOW
      if (method === 'GET' && (n += 1) >= 2) await new Promise((r) => { releases.push(r); });
      return answer;
    },
    timeZone: 'UTC',
  });
  await ctl.load(); // read 1 (not held)
  const first = ctl.load(); // read 2: held, its answer says saved
  await tick();
  app.store.clear();
  const second = ctl.load(); // read 3: held, its answer says missing
  await tick();
  releases[1](); // the newer one lands first
  await second;
  assert.equal(stateOf(ctl, 'openai_api_key'), 'missing');
  releases[0](); // the older, slower one lands later: it is dropped
  await first;
  assert.equal(stateOf(ctl, 'openai_api_key'), 'missing', 'the old list (saved) did not come back');
});

test('item 7: the key is wiped from the request body on every failure path, whoever still holds that object', { timeout: 10000 }, async () => {
  for (const [code, status] of [['offline', 0], ['invalid', 400], ['laptop_only', 403], ['csrf', 403]]) {
    for (const way of ['save', 'replace']) {
      const app = fakeSecrets({ saved: way === 'replace' ? ['openai_api_key'] : [] });
      let held = null;
      const request = (method, path, body) => {
        if (method === 'PUT') { held = body; throw refusal(code, status); }
        return app.request(method, path, body);
      };
      const ctl = createKeysController({ request, timeZone: 'UTC' });
      await ctl.load();
      if (way === 'save') await ctl.save('openai_api_key', FAKE);
      else { ctl.askReplace('openai_api_key', FAKE); await ctl.confirm(FAKE); }
      assert.ok(held, `${code} ${way}: a request was made`);
      assert.equal(held.value, null, `${code} ${way}: the key is gone from the body`);
      assert.equal(JSON.stringify(ctl.state()).includes(FAKE), false);
    }
  }
});

test('item 9: a change picks its sentence from the list ITS OWN re-read returned, even when the group is opened again meanwhile', { timeout: 10000 }, async () => {
  const app = fakeSecrets();
  const releases = [];
  let gets = 0;
  const ctl = createKeysController({
    request: async (method, path, body) => {
      const answer = await app.request(method, path, body);
      if (method === 'GET' && (gets += 1) >= 2) await new Promise((r) => { releases.push(r); });
      return answer;
    },
    timeZone: 'UTC',
  });
  await ctl.load(); // read 1 (not held): the slot is not set
  const saving = ctl.save('openai_api_key', FAKE); // the PUT, then its own re-read (read 2, held)
  await flush();
  assert.equal(app.writes().length, 1);
  const reopened = ctl.load(); // the group is opened again: read 3 (held) wins over read 2
  await tick();
  releases[0](); // the change's own re-read lands first; the newer read has not landed yet
  await saving;
  const m = ctl.state().message;
  assert.equal(m.kind, 'saved', 'the sentence follows the list the change read back, not the list from before the write');
  assert.equal(ctl.state().busy, null);
  releases[1]();
  await reopened;
  assert.equal(stateOf(ctl, 'openai_api_key'), 'saved');
});
