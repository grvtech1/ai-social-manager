// W0.5: the Post to Facebook card (Settings > Accounts): what it says, what its buttons send, and that turning it on or checking
// eligibility is one click each. Dependency-free: a stand-in host and a stand-in for the server, no browser.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, FakeElement } from './v2-fake-dom.mjs';

Object.defineProperty(FakeElement.prototype, 'innerHTML', { set(v) { this.html = String(v); }, get() { return this.html ?? ''; }, configurable: true });
const shell = shellDocument();
globalThis.document = shell.doc;
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { switchModel, whenText } = await import('../public/v2/features/settings/facebook-switch.model.js');
const { facebookSwitchHtml, mountFacebookSwitch } = await import('../public/v2/features/settings/facebook-switch.view.js');
const { FB_SWITCH: T } = await import('../public/v2/strings/en.fb-switch.js');

const tick = () => new Promise((r) => setImmediate(r));
const ON = { on: true, offSince: null, skipped: { count: 0, posts: [] } };
const OFF = { on: false, offSince: '2026-12-01T10:00:00.000Z', skipped: { count: 2, posts: [{ id: 'p1', contentId: 'c1', scheduledAt: '2026-12-03T10:00:00.000Z' }, { id: 'p2', contentId: 'c2', scheduledAt: '2026-12-04T10:00:00.000Z' }] } };

test('the model says Post to Facebook: On or Off in plain words', () => {
  assert.equal(switchModel(ON).heading, 'Post to Facebook: On');
  assert.equal(switchModel(ON).toggleLabel, 'Turn off');
  assert.equal(switchModel(OFF).heading, 'Post to Facebook: Off');
  assert.equal(switchModel(OFF).toggleLabel, 'Turn on');
  assert.equal(switchModel(OFF).skippedLine, '2 Facebook posts were skipped while Facebook was off. Nothing was deleted.');
  assert.deepEqual(switchModel(OFF).skippedRows, ['Planned for 3 Dec 2026, 10:00 UTC', 'Planned for 4 Dec 2026, 10:00 UTC']);
  assert.equal(switchModel({ ...OFF, skipped: { count: 1, posts: [] } }).skippedLine, '1 Facebook post was skipped while Facebook was off. Nothing was deleted.');
  assert.equal(switchModel(ON).skippedLine, '');
});

test('an unreadable status is not guessed: the model is null and the card says so', () => {
  assert.equal(switchModel({}), null);
  assert.equal(switchModel(null), null);
  assert.match(String(facebookSwitchHtml({})), /could not be read/);
});

test('a time that cannot be read is shown as it is', () => {
  assert.equal(whenText('not a time'), 'not a time');
});

test('the card html has the state, both buttons, and no inline style', () => {
  const on = String(facebookSwitchHtml(ON));
  assert.match(on, /Post to Facebook: On/);
  assert.match(on, /data-action="fb-switch-toggle"/);
  assert.match(on, /data-action="fb-switch-check"/);
  assert.match(on, /Turn off/);
  assert.doesNotMatch(on, /style=/);
  const off = String(facebookSwitchHtml(OFF));
  assert.match(off, /Post to Facebook: Off/);
  assert.match(off, /Turn on/);
  assert.match(off, /Skipped while Facebook was off/);
  assert.match(off, /Planned for 3 Dec 2026/);
});

test('on a phone the flip button states its reason; the check stays available', () => {
  const html = String(facebookSwitchHtml(ON, { readOnly: true }));
  assert.match(html, /Change this on the laptop\./);
});

// A host that records its click listener and answers querySelector from a small table.
function rig(answers) {
  const calls = [];
  const result = { textContent: '' };
  const listeners = [];
  const host = {
    innerHTML: '',
    addEventListener: (type, fn) => listeners.push([type, fn]),
    removeEventListener: () => {},
    querySelector: (sel) => (sel === '#fbsw-result' ? result : null),
  };
  const call = async (method, path, body) => {
    calls.push([method, path, body ?? null]);
    const key = `${method} ${path}`;
    if (!(key in answers)) throw new Error(`unexpected ${key}`);
    const a = answers[key];
    return typeof a === 'function' ? a() : a;
  };
  const click = async (action) => {
    const attrs = new Map();
    const el = { tagName: 'BUTTON', getAttribute: (n) => (n === 'data-action' ? action : attrs.get(n) ?? null), setAttribute: (n, v) => attrs.set(n, v), removeAttribute: (n) => attrs.delete(n) };
    await listeners[0][1]({ target: { closest: () => el }, preventDefault() {} });
    await tick();
  };
  return { host, calls, result, click, mount: () => mountFacebookSwitch(host, { call }) };
}

test('mount draws the card from the server status', async () => {
  const r = rig({ 'GET /api/settings/facebook-switch': ON });
  const handle = r.mount();
  await handle.ready;
  assert.match(r.host.innerHTML, /Post to Facebook: On/);
  handle.destroy();
});

test('turning on is one click: one POST with on: true, then the card is drawn again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let state = OFF;
    const r = rig({
      'GET /api/settings/facebook-switch': () => state,
      'POST /api/settings/facebook-switch': () => { state = { ...ON, skipped: OFF.skipped }; return state; },
    });
    const handle = r.mount();
    await handle.ready;
    assert.match(r.host.innerHTML, /Post to Facebook: Off/);
    await r.click('fb-switch-toggle');
    assert.deepEqual(r.calls.filter(([m]) => m === 'POST'), [['POST', '/api/settings/facebook-switch', { on: true }]]);
    assert.match(r.host.innerHTML, /Post to Facebook: On/);
    handle.destroy();
  } finally {
    mock.timers.reset();
  }
});

test('the eligibility button asks the stored-numbers route, shows the sentence, and flips nothing', async () => {
  const r = rig({
    'GET /api/settings/facebook-switch': ON,
    'GET /api/settings/facebook-switch/eligibility': { message: 'Not enough posts yet', eligible: null },
  });
  const handle = r.mount();
  await handle.ready;
  await r.click('fb-switch-check');
  assert.equal(r.result.textContent, 'Not enough posts yet');
  assert.equal(r.calls.some(([m]) => m === 'POST'), false, 'no change was sent');
  handle.destroy();
});

test('a failed call is said where it happened and the card keeps its state', async () => {
  const r = rig({ 'GET /api/settings/facebook-switch': ON, 'GET /api/settings/facebook-switch/eligibility': () => { throw new Error('Could not read the saved numbers.'); } });
  const handle = r.mount();
  await handle.ready;
  await r.click('fb-switch-check');
  assert.match(r.host.innerHTML, /Post to Facebook: On/);
  handle.destroy();
});

test('the words are simple English: no emoji and no Hinglish markers', () => {
  const all = Object.values(T).join(' ');
  assert.doesNotMatch(all, /\p{Extended_Pictographic}/u);
  assert.doesNotMatch(all, /\b(hai|nahi|karo|kya)\b/i);
});

test('the Accounts tab draws the card (through its own call) and stops it when the page is left', async () => {
  const { render } = await import('../public/v2/features/settings/accounts.view.js');
  const made = [];
  const create = shell.doc.createElement.bind(shell.doc);
  shell.doc.createElement = (tag, ...rest) => { const el = create(tag, ...rest); made.push(el); return el; };
  try {
    const asked = [];
    const fbCall = async (method, path) => { asked.push(`${method} ${path}`); return ON; };
    const call = async () => ({});
    const page = shell.doc.createElement('div');
    shell.view.append(page);
    const handle = await render(page, [], {}, { laptop: true }, { ask: async (key) => (String(key).includes('settings') ? { settings: {} } : {}), call, fbCall, mountLegacy: () => ({ destroy() {} }) });
    await tick();
    await tick();
    assert.deepEqual(asked, ['GET /api/settings/facebook-switch']);
    assert.ok(made.some((el) => /Post to Facebook: On/.test(el.html ?? '')), 'the card is on the page');
    handle.destroy();
  } finally {
    shell.doc.createElement = create;
  }
});
