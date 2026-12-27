// Home, the head of the setup list: how many of the six setup steps are done (brand, three accounts, voice, phone). The six facts
// are the older look's own; a reading that failed means no count at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupChecklist } from '../public/v2/features/settings/accounts.model.js';
import { setupDone, preflightRows } from '../public/v5/features/home/home.model.js';
import { loadSetupDone } from '../public/v5/features/home/home.api.js';
import { bandView } from '../public/v5/features/home/home.view.js';

const BRAND = { brand: { name: 'Demo Channel', handles: { youtube: '@demo' } }, production: { voice: { provider: 'kokoro' } } };
const on = { status: 'connected' };
const off = { status: 'disconnected' };
const PHONE = { serving: true, devices: [{ id: 1 }] };

const STATES = [
  { settings: {}, accounts: {}, phone: { serving: false, devices: [] } },
  { settings: BRAND, accounts: { youtube: on, instagram: off, facebook: off }, phone: { serving: true, devices: [] } },
  { settings: { brand: { name: 'Demo Channel', handles: {} } }, accounts: { youtube: on, instagram: on, facebook: on }, phone: PHONE },
  { settings: BRAND, accounts: { youtube: on, instagram: on, facebook: on }, phone: PHONE },
];

test('setupDone counts the same six facts as the older look', () => {
  for (const state of STATES) {
    const old = setupChecklist(state);
    const added = Boolean(state.phone.serving && state.phone.devices.length);
    assert.deepEqual(setupDone({ settings: state.settings, accounts: state.accounts, phone: added }), { done: old.done, total: old.total });
  }
});

test('setupDone: nothing is counted when one of the three readings is missing', () => {
  assert.equal(setupDone({ settings: null, accounts: {}, phone: true }), null);
  assert.equal(setupDone({ settings: BRAND, accounts: null, phone: true }), null);
  assert.equal(setupDone({ settings: BRAND, accounts: {}, phone: null }), null);
});

const api = (answers) => async (method, path) => {
  const a = answers[path];
  if (a instanceof Error) throw a;
  return a;
};
const answers = (phone) => ({ '/api/settings': { settings: BRAND }, '/api/accounts': { youtube: on, instagram: on, facebook: off }, '/api/phone': phone });

test('loadSetupDone reads settings, accounts and the phone', async () => {
  assert.deepEqual(await loadSetupDone(api(answers(PHONE))), { done: 5, total: 6 });
  assert.deepEqual(await loadSetupDone(api(answers({ serving: false, devices: [] }))), { done: 4, total: 6 });
});

test('loadSetupDone: a paired phone is refused the phone page, and that itself says the phone is added', async () => {
  const laptopOnly = Object.assign(new Error('no'), { code: 'laptop_only' });
  assert.deepEqual(await loadSetupDone(api(answers(laptopOnly))), { done: 5, total: 6 });
  assert.equal(await loadSetupDone(api(answers(new Error('down')))), null);
  assert.equal(await loadSetupDone(api({ ...answers(PHONE), '/api/accounts': new Error('down') })), null);
});

// Release 11: "needs 2 things" beside "4 of 6 done" read as two answers to one question. With lines of his own the list has
// that one number and says the six steps in words; the count stands only when no line is his (a technician's).
test('the setup list has one number: his lines, or the six steps when none is his, and nothing once all six are done', () => {
  const rows = preflightRows({ checks: [{ id: 'd', level: 'warn', message: 'Disk low', fix: '' }] });
  const [chip, list] = String(bandView(rows, { done: 4, total: 6 })).split('</summary>');
  assert.match(chip, /Setup needs 1 thing/);
  assert.doesNotMatch(chip + list, /of 6/);
  assert.match(list, /Brand, accounts, voice and phone are not all set up yet\. <a class="tlink" href="#\/settings">Finish in Settings<\/a>/);
  assert.equal((list.match(/class="band-row /g) ?? []).length, 1, 'the list is as it was');
  const tech = preflightRows({ checks: [{ id: 'whisper', level: 'warn', message: 'Offline speech reading is not set up', fix: '' }] });
  assert.match(String(bandView(tech, { done: 4, total: 6 })), /Brand, accounts, voice and phone: 4 of 6 done/);
  for (const done of [{ done: 6, total: 6 }, null, undefined]) assert.doesNotMatch(String(bandView(rows, done)), /of 6|not all set up/);
  assert.equal(String(bandView([], { done: 4, total: 6 })), '', 'no list, no head');
});
