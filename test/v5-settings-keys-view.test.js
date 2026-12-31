// App v5 (UI3 Settings slice C1, keys): the 24 key slots and the three sign-in readouts as markup. Pure: state in, markup out (no DOM, no network).
// What this proves: every slot is a row with a password field that has no value, is not autocompleted and is drawn once in the frame (so typing is never
// wiped); a key is never shown (only saved, not set or not known, and the day); a phone sees words only (no field, no button); a confirm has Cancel
// first; a damaged list claims nothing; the app's own labels and hints never reach the markup; no style attribute.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keysSkeletonView, keyRegionViews, keyRegionIds } from '../public/v5/features/settings/keys.view.js';
import { readKeys, KEY_SLOTS, SIGN_INS } from '../public/v5/features/settings/keys.model.js';
import { keys as K } from '../public/v5/strings/en.keys.js';
import { SECRET_DEFS } from '../src/core/secrets.js';

const FAKE = 'fake-key-not-real';
const RAW = 'RAW-WORDS-OF-THE-APP-SENTINEL';
const HOSTILE = '"><img src=x onerror=alert(1)>';
const part = (status, data = null, kind = null) => Object.freeze({ status, data, kind });

const list = (patch = {}) => Object.keys(SECRET_DEFS).map((name) => ({
  name, label: RAW, group: 'AI', hint: RAW, internal: Boolean(SECRET_DEFS[name].internal), configured: false, updatedAt: null, scheme: null, ...(patch[name] ?? {}),
}));
const saved = (extra = {}) => ({ configured: true, updatedAt: '2026-11-08T10:00:00Z', scheme: 'dpapi-currentuser', value: FAKE, ...extra });
const stateOf = (over = {}, patch = {}) => Object.freeze({
  keys: part('ready', readKeys(list({ openai_api_key: saved(), ...patch }), { timeZone: 'UTC' })), confirm: null, busy: null, message: null, ...over,
});
const frame = (phone = false) => String(keysSkeletonView({ phone }));
const draw = (state, phone = false) => Object.fromEntries(Object.entries(keyRegionViews(state, { phone })).map(([k, v]) => [k, String(v)]));
const all = (state, phone = false) => Object.values(draw(state, phone)).join('\n');
const btn = (out, act) => out.match(new RegExp(`<button[^>]*data-acc="${act}"[^>]*>[^<]*</button>`))?.[0] ?? null;

test('the frame is one row for each of the 24 slots, grouped, each with a name, a hint, and (on a laptop) a password field with no value; the closed GitHub slot has none', () => {
  const out = frame();
  assert.match(out, /<section[^>]*id="acc-keys"[^>]*aria-labelledby="acc-h-keys"[^>]*tabindex="-1"/);
  assert.equal(out.match(/<li class="key-row"/g).length, 24);
  for (const { name, group } of KEY_SLOTS) {
    assert.ok(out.includes(`id="key-${name}"`), name);
    assert.ok(out.includes(K.names[name].label), `the name of ${name}`);
    assert.ok(out.includes(`data-region="row-${name}"`), `a region for ${name}`);
    assert.ok(out.includes(`id="key-g-${group}"`), group);
  }
  const fields = [...out.matchAll(/<input[^>]*>/g)].map((m) => m[0]);
  assert.equal(fields.length, 23); // every slot but the old GitHub Models token, which can only be removed
  assert.doesNotMatch(out, /key-in-github_models_token/);
  for (const f of fields) {
    assert.match(f, /type="password"/);
    assert.match(f, /autocomplete="new-password"/, 'item 10: Chrome ignores "off" on a password field');
    assert.match(f, /data-1p-ignore/);
    assert.match(f, /data-lpignore="true"/);
    assert.match(f, /autocapitalize="off"/);
    assert.match(f, /spellcheck="false"/);
    assert.doesNotMatch(f, /\sname=/, 'no name: nothing for a password manager to file the key under');
    assert.match(f, /data-acc-input="key"/);
    assert.doesNotMatch(f, /\svalue=/, 'nothing is ever written into a field by us');
    assert.match(f, /data-fid="key-in:[a-z0-9_]+"/);
  }
  assert.equal([...out.matchAll(/<label[^>]*for="key-in-([a-z0-9_]+)"/g)].length, 23, 'every field has its label');
  assert.doesNotMatch(out, /\sstyle=/);
  assert.doesNotMatch(out, /<form/);
  assert.equal(new Set([...out.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])).size, [...out.matchAll(/\sid="([^"]+)"/g)].length, 'unique ids');
});

test('the frame of a phone has no field at all, and every name is still there', () => {
  const out = frame(true);
  assert.doesNotMatch(out, /<input|<select|<textarea|<button|<label/);
  assert.equal(out.match(/<li class="key-row"/g).length, 24);
  for (const { name } of KEY_SLOTS) assert.ok(out.includes(K.names[name].label), name);
});

test('the regions are the top, one for each slot and the sign-ins: each has markup', () => {
  const regions = keyRegionIds();
  assert.equal(regions.length, 26);
  assert.deepEqual(Object.keys(keyRegionViews(stateOf())).sort(), [...regions].sort());
  for (const r of regions) assert.ok(frame().includes(`data-region="${r}"`) || r === 'keys-top' || r === 'signins', r);
  assert.ok(frame().includes('data-region="keys-top"') && frame().includes('data-region="signins"'));
});

test('a saved key shows "Saved" and its day, with Replace and Remove; the key and the app\'s own words never show', () => {
  const out = draw(stateOf());
  const row = out['row-openai_api_key'];
  assert.match(row, new RegExp(`data-tone="ok">${K.state.saved}<`));
  assert.ok(row.includes('Saved on 8 Nov'));
  assert.ok(btn(row, 'replace') && btn(row, 'remove'));
  assert.equal(btn(row, 'save'), null, 'a saved slot is not saved over from a plain Save button');
  assert.match(btn(row, 'replace'), /data-name="openai_api_key"/);
  assert.match(btn(row, 'replace'), new RegExp(`aria-label="Replace the key for ${K.names.openai_api_key.label.replace(/[()]/g, '\\$&')}"`));
  assert.doesNotMatch(all(stateOf()), new RegExp(`${FAKE}|${RAW}`), 'neither the value nor the app\'s own label and hint');
  assert.doesNotMatch(frame(), new RegExp(`${FAKE}|${RAW}`));
});

test('a key that is not set offers Save only; a file that cannot be read says so and offers Save and Remove; a state that is not known offers Replace and Remove', () => {
  const out = draw(stateOf({}, { groq_api_key: { configured: false, scheme: 'unreadable' }, gemini_api_key: { configured: 'maybe' } }));
  const missing = out['row-anthropic_api_key'];
  assert.match(missing, new RegExp(`data-tone="off">${K.state.missing}<`));
  assert.ok(btn(missing, 'save'));
  assert.equal(btn(missing, 'remove') ?? btn(missing, 'replace'), null);
  const broken = out['row-groq_api_key'];
  assert.match(broken, new RegExp(`data-tone="warn">${K.state.unreadable}<`));
  assert.ok(broken.includes(K.unreadableNote));
  assert.ok(btn(broken, 'save') && btn(broken, 'remove'));
  const unknown = out['row-gemini_api_key'];
  assert.match(unknown, new RegExp(`data-tone="off">${K.state.unknown}<`));
  assert.ok(btn(unknown, 'replace') && btn(unknown, 'remove'));
  assert.doesNotMatch(unknown, new RegExp(`>${K.state.saved}<`), 'it does not claim "Saved"');
});

test('a list that could not be read claims nothing: every slot is "Not known", no button, and the top says so with Try again', () => {
  const out = draw({ keys: part('failed', null, 'offline'), confirm: null, busy: null, message: null });
  for (const { name } of KEY_SLOTS) {
    assert.match(out[`row-${name}`], new RegExp(`>${K.state.unknown}<`), name);
    assert.doesNotMatch(out[`row-${name}`], /<button/, name);
  }
  assert.ok(out['keys-top'].includes(K.readFailed));
  assert.ok(btn(out['keys-top'], 'retry'));
  const stale = draw({ keys: part('failed', null, 'stale'), confirm: null, busy: null, message: null });
  assert.ok(btn(stale['keys-top'], 'reload'));
  assert.equal(btn(stale['keys-top'], 'retry'), null);
  const loading = draw({ keys: part('loading'), confirm: null, busy: null, message: null });
  assert.ok(loading['keys-top'].includes(K.loading));
});

test('Replace and Remove open a confirm in the row of their slot only, with Cancel first and the one button that does it after', () => {
  const rep = draw(stateOf({ confirm: { kind: 'replace', name: 'openai_api_key' } }));
  const box = rep['row-openai_api_key'];
  assert.match(box, /role="alertdialog"/);
  assert.ok(box.indexOf('data-acc="cancel"') > -1 && box.indexOf('data-acc="cancel"') < box.indexOf('data-acc="confirm"'), 'Cancel comes first');
  assert.ok(box.includes(K.replaceConfirm) && box.includes(K.replaceBody));
  assert.ok(box.includes(`Replace the key for ${K.names.openai_api_key.label}?`));
  assert.doesNotMatch(rep['row-gemini_api_key'], /alertdialog/);
  const rem = draw(stateOf({ confirm: { kind: 'remove', name: 'openai_api_key' } }))['row-openai_api_key'];
  assert.ok(rem.indexOf('data-acc="cancel"') < rem.indexOf('data-acc="confirm"'));
  assert.ok(rem.includes(K.removeConfirm) && rem.includes(K.removeBody));
});

test('a message sits only in the row of its own slot, or at the top for the whole part; an error is an alert; Try again only where it can help', () => {
  const msg = (over) => ({ tone: 'error', kind: 'offline', scope: 'openai_api_key', text: K.errors.offline, retry: true, reload: false, ...over });
  const out = draw(stateOf({ message: msg({}) }));
  assert.match(out['row-openai_api_key'], /role="alert"[^>]*data-kind="offline"/);
  assert.ok(btn(out['row-openai_api_key'], 'retry'));
  assert.doesNotMatch(out['row-gemini_api_key'], /acc-msg/);
  assert.doesNotMatch(out['keys-top'], /acc-msg/);
  const top = draw(stateOf({ message: msg({ scope: 'group' }) }));
  assert.match(top['keys-top'], /acc-msg/);
  const ok = draw(stateOf({ message: msg({ tone: 'ok', kind: 'saved', text: K.said.saved, retry: false }) }));
  assert.match(ok['row-openai_api_key'], /role="status"[^>]*data-tone="ok"/);
  assert.equal(btn(ok['row-openai_api_key'], 'retry'), null);
  const hostile = all(stateOf({ message: msg({ tone: 'ok', text: HOSTILE, retry: false }) }));
  assert.doesNotMatch(hostile, /<img/);
});

test('while a request runs every button is unavailable and the pressed row says it is at work', () => {
  const out = draw(stateOf({ busy: 'openai_api_key' }));
  assert.match(btn(out['row-openai_api_key'], 'replace'), /aria-busy="true"/);
  assert.match(btn(out['row-openai_api_key'], 'replace'), /aria-disabled="true"/);
  assert.match(btn(out['row-anthropic_api_key'], 'save'), /aria-disabled="true"/);
  assert.doesNotMatch(btn(out['row-anthropic_api_key'], 'save'), /aria-busy/);
  assert.match(btn(out['keys-top'], 'refresh'), /aria-disabled="true"/);
  assert.doesNotMatch(btn(draw(stateOf())['row-anthropic_api_key'], 'save'), /aria-disabled/);
});

test('the three sign-in tokens are read only: stored, none or not known, as words, with no button', () => {
  const out = draw(stateOf({}, { youtube_tokens: { configured: true }, instagram_tokens: { configured: false }, facebook_tokens: { configured: 'maybe' } }));
  const s = out.signins;
  for (const name of SIGN_INS) assert.ok(s.includes(K.signIns.names[name]), name);
  assert.match(s, new RegExp(`YouTube sign-in</span> <span class="chip" data-tone="ok">${K.signIns.stored}<`));
  assert.match(s, new RegExp(`Instagram sign-in</span> <span class="chip" data-tone="off">${K.signIns.none}<`));
  assert.match(s, new RegExp(`Facebook Page sign-in</span> <span class="chip" data-tone="off">${K.signIns.unknown}<`));
  assert.doesNotMatch(s, /<button|<input/);
  const unknown = draw({ keys: part('failed', null, 'other'), confirm: null, busy: null, message: null }).signins;
  assert.equal([...unknown.matchAll(new RegExp(`>${K.signIns.unknown}<`, 'g'))].length, 3);
});

test('on a phone: words only. No button, no field anywhere, even with a confirm in the state; the saved states and the sign-ins are still there', () => {
  const out = all(stateOf({ confirm: { kind: 'replace', name: 'openai_api_key' }, message: { tone: 'ok', kind: 'saved', scope: 'openai_api_key', text: 'x', retry: false, reload: false } }), true);
  assert.doesNotMatch(out, /<button|<input|<select|<textarea|data-acc=|alertdialog/);
  const each = draw(stateOf(), true);
  assert.ok(each['keys-top'].includes(K.phoneLine));
  assert.match(each['row-openai_api_key'], new RegExp(`>${K.state.saved}<`));
  assert.ok(each.signins.includes(K.signIns.title));
});

test('item 8: an unreadable list with a message that has its own Try again repeats no focus name and no id; the question of the keys has ids of its own part', () => {
  const retry = { tone: 'error', kind: 'offline', scope: 'group', text: K.errors.offline, retry: true, reload: false };
  for (const kind of ['offline', 'stale']) {
    const top = draw({ keys: part('failed', null, kind), confirm: null, busy: null, message: kind === 'stale' ? { ...retry, kind, text: K.errors.stale, retry: false, reload: true } : retry })['keys-top'];
    assert.ok([...top.matchAll(/data-acc="(?:retry|reload)"/g)].length >= 2, `${kind}: the part line and the message each have a button`);
    const fids = [...top.matchAll(/data-fid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(fids.filter((x, i) => fids.indexOf(x) !== i), [], `${kind}: unique focus names`);
  }
  const row = draw(stateOf({ confirm: { kind: 'replace', name: 'openai_api_key' } }))['row-openai_api_key'];
  assert.match(row, /aria-labelledby="key-cf-t"[^>]*aria-describedby="key-cf-d"/);
  assert.ok(row.includes('id="key-cf-t"') && row.includes('id="key-cf-d"'));
  assert.equal(row.includes('acc-cf-'), false, 'the accounts part uses acc-cf-t and acc-cf-d: the two never share an id');
});

test('every control is one of the part\'s known actions (a fixed list)', () => {
  const known = new Set(['save', 'replace', 'remove', 'confirm', 'cancel', 'refresh', 'retry', 'reload']);
  const states = [stateOf(), stateOf({ confirm: { kind: 'remove', name: 'openai_api_key' } }), stateOf({ message: { tone: 'error', kind: 'offline', scope: 'group', text: 'x', retry: true, reload: false } }),
    { keys: part('failed', null, 'stale'), confirm: null, busy: null, message: null }];
  const seen = new Set();
  for (const state of states) for (const m of all(state).matchAll(/data-acc="([^"]+)"/g)) { assert.ok(known.has(m[1]), m[1]); seen.add(m[1]); }
  for (const a of known) assert.ok(seen.has(a), `drawn somewhere: ${a}`);
  const fids = [...all(stateOf({ confirm: { kind: 'remove', name: 'openai_api_key' } })).matchAll(/data-fid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(fids).size, fids.length, 'unique focus names');
});
