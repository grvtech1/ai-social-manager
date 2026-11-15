// R4-V2 link-up: Settings > Accounts has a third tab, "More tools", that mounts the older publishing and assets pages through
// features/bridges/accounts.bridge.js. Dependency-free: the fake DOM, a stand-in for the bridge, no server. The tab is opened with ?tab=tools
// and with a click on the tab; leaving the page (destroy) closes what the tab mounted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, clickAt, FakeElement } from './v2-fake-dom.mjs';

// The fake DOM builds nodes only; the panels are drawn with innerHTML, so it is kept as plain text here (the browser test draws the real thing).
Object.defineProperty(FakeElement.prototype, 'innerHTML', { set(v) { this.html = String(v); }, get() { return this.html ?? ''; }, configurable: true });

const shell = shellDocument();
globalThis.document = shell.doc;
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { render } = await import('../public/v2/features/settings/accounts.view.js');
const { STRINGS } = await import('../public/v2/strings/en.js');

const tick = () => new Promise((r) => setImmediate(r));
const SETTINGS = { settings: { brand: {}, production: {}, ai: {} } };

function rig(params = {}) {
  const log = [];
  const mountLegacy = (host, opts) => {
    const handle = { host, opts, destroyed: 0, destroy() { this.destroyed += 1; } };
    log.push(handle);
    return handle;
  };
  const ask = async (key) => (String(key).includes('settings') ? SETTINGS : { mode: 'publish_approved' });
  const call = async () => ({});
  const page = shell.doc.createElement('div');
  shell.view.append(page);
  const done = render(page, [], params, { laptop: true }, { ask, call, mountLegacy });
  const tabs = () => Array.from(page.querySelectorAll('[role="tab"]'));
  return { page, log, done, tabs };
}

test('Accounts has three tabs: Platforms, Phone access, More tools (15 Nov: not "Accounts" a third time)', async () => {
  const r = rig();
  const handle = await r.done;
  assert.deepEqual(r.tabs().map((t) => t.textContent), ['Platforms', 'Phone access', 'More tools']);
  assert.equal(STRINGS.settingsA.accounts.tabs.tools, 'More tools');
  assert.equal(r.log.length, 0, 'nothing is mounted until the tab is opened');
  handle.destroy();
});

test('opening More tools mounts the bridge once, with the tools view, in that tab\'s panel', async () => {
  const r = rig();
  const handle = await r.done;
  clickAt(r.tabs()[2]);
  await tick();
  assert.equal(r.log.length, 1);
  assert.deepEqual({ ...r.log[0].opts }, { view: 'tools' });
  assert.equal(r.log[0].host.getAttribute('role'), 'tabpanel');
  clickAt(r.tabs()[0]);
  clickAt(r.tabs()[2]);
  await tick();
  assert.equal(r.log.length, 1, 'opening it again does not mount a second time');
  assert.equal(r.log[0].destroyed, 0);
  handle.destroy();
});

test('?tab=tools opens More tools first, and leaving the page closes what it mounted', async () => {
  const r = rig({ tab: 'tools' });
  const handle = await r.done;
  await tick();
  assert.equal(r.log.length, 1);
  assert.equal(r.tabs()[2].getAttribute('aria-selected'), 'true');
  handle.destroy();
  assert.equal(r.log[0].destroyed, 1, 'destroy() closes the mounted tools');
  handle.destroy();
  assert.equal(r.log[0].destroyed, 1, 'a second destroy() does not close it twice');
});
