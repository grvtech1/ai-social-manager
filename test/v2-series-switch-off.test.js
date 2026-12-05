// Series page with the Riso switch off (5 Dec scorecard, B2 + B3): the page used to ask /api/riso/episodes, got
// HTTP 409 and the browser logged a red error on every open. The shell already holds the settings, so with the
// switch off the page shows its "turn it on" note without asking the server. When the settings are not known
// (null) it still asks, and a 409 still shows the same note.
//
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/v2-series-switch-off.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, FakeElement } from './v2-fake-dom.mjs';

Object.defineProperty(FakeElement.prototype, 'innerHTML', {
  set(v) { this.html = String(v); },
  get() { return this.html ?? ''; },
  configurable: true,
});

const { doc } = shellDocument();
globalThis.document = doc;
globalThis.window = globalThis;

const { render } = await import('../public/v2/features/series/series.route.js');

function recordingApi(answer) {
  const calls = [];
  const api = async (method, url) => {
    calls.push(`${method} ${url}`);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { api, calls };
}

test('switch off in the loaded settings: the note shows and the server is not asked', async () => {
  const page = doc.createElement('div');
  const { api, calls } = recordingApi({ episodes: [], addable: [] });
  await render(page, [], {}, { api, hostname: 'localhost', settings: { risoReels: { enabled: false } } });
  assert.deepEqual(calls, [], 'no request while the switch is off');
  const note = page.querySelector('[data-riso-disabled]');
  assert.ok(note, 'the "turn it on" note is shown');
  assert.match(note.innerHTML, /#\/settings\/system\?tab=advanced/, 'the note links to the setting');
});

test('settings without a risoReels block count as off (the server would answer 409)', async () => {
  const page = doc.createElement('div');
  const { api, calls } = recordingApi({ episodes: [], addable: [] });
  await render(page, [], {}, { api, hostname: 'localhost', settings: {} });
  assert.deepEqual(calls, []);
  assert.ok(page.querySelector('[data-riso-disabled]'));
});

test('switch on: the list is asked for as before', async () => {
  const page = doc.createElement('div');
  const { api, calls } = recordingApi({ episodes: [], addable: [] });
  await render(page, [], {}, { api, hostname: 'phone.example', settings: { risoReels: { enabled: true } } });
  assert.deepEqual(calls, ['GET /api/riso/episodes']);
  assert.equal(page.querySelector('[data-riso-disabled]'), null);
});

test('settings not known (null): the page asks, and a 409 still shows the note', async () => {
  const page = doc.createElement('div');
  const off = Object.assign(new Error('Turn on Riso reels in Settings first.'), { code: 'riso_disabled', status: 409 });
  const { api, calls } = recordingApi(off);
  await render(page, [], {}, { api, hostname: 'localhost', settings: null });
  assert.deepEqual(calls, ['GET /api/riso/episodes']);
  assert.ok(page.querySelector('[data-riso-disabled]'));
});

test('switch off: an episode link and the free-space page show the note too, with no request', async () => {
  for (const rest of [['ep_1'], ['free-space']]) {
    const page = doc.createElement('div');
    const { api, calls } = recordingApi({});
    await render(page, rest, {}, { api, hostname: 'localhost', settings: { risoReels: { enabled: false } } });
    assert.deepEqual(calls, [], `no request for ${rest[0]}`);
    assert.ok(page.querySelector('[data-riso-disabled]'), `note shown for ${rest[0]}`);
  }
});
