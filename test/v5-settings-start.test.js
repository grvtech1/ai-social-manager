// The Settings page as it opens: the line beside its name says what is true and what waits for him, and a choice that cannot work yet says what is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startLines } from '../public/v5/features/settings/start.model.js';
import { mountStart } from '../public/v5/features/settings/start.page.js';
import { needOf, mountNeeds } from '../public/v5/features/settings/needs.page.js';
import { readKeys } from '../public/v5/features/settings/keys.model.js';
import { INDEX } from '../public/v5/features/settings/find.index.js';
import { createEditStore, openModel } from '../public/v5/features/settings/settings.model.js';
import { pageView } from '../public/v5/features/settings/settings.view.js';
import { leadOf } from '../public/v5/features/settings/accounts.view.js';

const ops = (over = {}) => ({ stopped: false, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...over.paused }, ...(over.stopped ? { stopped: true } : {}) });
const card = (id, status = 'connected', kind = null) => ({ id, status, expiry: kind && { kind, day: '3 Jan' } });
const good = [card('youtube'), card('instagram'), card('facebook', 'off')];
const say = (state) => startLines(state).map((l) => l.text);

test('good news is one sentence, and only as much as is known', () => {
  assert.deepEqual(say({ ops: ops(), platforms: good }), ['Nothing is stopped, and your sign-ins work.']);
  assert.deepEqual(say({ ops: ops(), platforms: null }), ['Nothing is stopped or paused.']);
  assert.deepEqual(say({ ops: ops(), platforms: [card('youtube'), card('instagram', 'unknown')] }), ['Nothing is stopped or paused.']);
  assert.deepEqual(say({ ops: ops(), platforms: [card('youtube', 'off')] }), ['Nothing is stopped or paused.'], 'no sign-in is not "your sign-ins work"');
  assert.deepEqual(say({}), [], 'nothing known, nothing said');
  assert.deepEqual(say({ platforms: good }), [], 'the stop is not known: no good news');
});

test('what waits for him comes instead, the stop first, each with a way that the page knows', () => {
  const lines = startLines({ ops: ops({ stopped: true, paused: { scheduler: true, publishing: true } }), platforms: [card('youtube', 'needs'), card('instagram', 'connected', 'soon'), card('facebook', 'connected', 'ended')] });
  assert.deepEqual(lines.map((l) => l.text), ['Posting is stopped.', 'Paused: Scheduled work, Posting.', 'YouTube needs you to sign in again.', 'The Instagram sign-in ends soon.', 'Facebook needs you to sign in again.']);
  const known = new Set(INDEX.map((e) => e.id));
  for (const l of lines) assert.ok(known.has(l.find) && l.link, l.find);
  assert.deepEqual(say({ ops: ops(), platforms: [card('instagram', 'connected', 'until')] }), ['Nothing is stopped, and your sign-ins work.']);
});

test('a key that is missing is named where the choice stands; saved, unknown or not needed says nothing', () => {
  const keys = (saved = [], known = true) => (known ? readKeys(['kaggle_api_token', 'kaggle_api_token_2', 'kaggle_api_token_3', 'elevenlabs_api_key'].map((name) => ({ name, configured: saved.includes(name) }))) : null);
  assert.equal(needOf('kaggle', { keys: keys() }).slot, 'kaggle_api_token');
  assert.equal(needOf('kaggle', { keys: keys(['kaggle_api_token_2']) }), null, 'any Kaggle account is enough');
  assert.equal(needOf('kaggle', { keys: keys([], false) }), null);
  assert.equal(needOf('voice', { keys: keys(), voice: 'elevenlabs' }).slot, 'elevenlabs_api_key');
  assert.equal(needOf('voice', { keys: keys(), voice: 'voxcpm2' }).slot, 'kaggle_api_token');
  assert.equal(needOf('voice', { keys: keys(), voice: 'openai' }), null, 'the app did not say anything about that key');
  assert.equal(needOf('voice', { keys: keys(), voice: 'kokoro' }), null);
});

const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

test('the line reads twice, writes nothing, and a read that fails leaves its part out', async () => {
  const slot = { innerHTML: '' };
  const calls = [];
  const request = async (method, path) => { calls.push([method, path]); if (path === '/api/accounts') throw new Error('no'); return { ops: { emergencyStop: false, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false } } }; };
  const start = mountStart({ view: { querySelector: () => slot }, request, isAlive: () => true });
  await start.show();
  assert.deepEqual(calls, [['GET', '/api/ops'], ['GET', '/api/accounts']]);
  assert.match(slot.innerHTML, />Nothing is stopped or paused\.</);
});

test('the missing key is drawn with its way there, follows the voice he picks, and a phone asks nothing', async () => {
  const slot = { dataset: { need: 'voice' }, innerHTML: '', hidden: true };
  const store = createEditStore({ settings: { production: { voice: { provider: 'elevenlabs' } } }, memory: {} });
  let calls = 0;
  const rig = (phone) => mountNeeds({ view: { querySelectorAll: () => [slot] }, store, phone: () => phone, isAlive: () => true, request: async () => { calls += 1; return [{ name: 'elevenlabs_api_key', configured: false }]; } });
  await rig(true).show('voice');
  assert.equal(calls, 0);
  const needs = rig(false);
  await needs.show('brand');
  assert.equal(calls, 0, 'only the sections that have such a choice');
  await needs.show('voice');
  await flush();
  assert.equal(slot.hidden, false);
  assert.match(slot.innerHTML, /data-find="part:keys:elevenlabs_api_key"/);
  store.apply('production.voice.provider', 'kokoro', null);
  needs.redraw();
  assert.deepEqual([slot.hidden, slot.innerHTML], [true, '']);
});

test('a long sheet names its parts in one line of links, a short one does not; every link has its heading', () => {
  const model = openModel({ settings: {}, memory: {} });
  const page = String(pageView(model, { current: 'brand' }));
  const sheet = (id) => page.slice(page.indexOf(`id="set-p-${id}"`)).split('</section><section class="set-panel"')[0];
  const jumps = (id) => [...sheet(id).matchAll(/data-jump="([^"]+)">([^<]+)</g)].map((m) => [m[1], m[2]]);
  const brand = jumps('brand');
  assert.deepEqual(brand.map(([, label]) => label), ['Captions', 'Video', 'Brand', 'Colours and cards', 'Presenter', 'Notes for the AI']);
  for (const [id] of brand) assert.ok(sheet('brand').includes(`<h3 id="${id}" tabindex="-1">`), id);
  assert.deepEqual(jumps('accounts').map(([, label]) => label), ['YouTube', 'Instagram', 'Facebook', 'Phone', 'Telegram', 'Keys']);
  assert.deepEqual(jumps('safety'), []);
});

test('of the accounts only the one that waits for him has the black button', () => {
  const all = (youtube, instagram, facebook) => ({ youtube: { status: youtube }, instagram: { status: instagram }, facebook: { status: facebook } });
  assert.equal(leadOf(all('connected', 'needs', 'off')), 'instagram');
  assert.equal(leadOf(all('connected', 'connected', 'off')), null, 'one left out on purpose is not a task');
  assert.equal(leadOf(all('off', 'off', 'off')), 'youtube');
  assert.equal(leadOf(null), null);
});
