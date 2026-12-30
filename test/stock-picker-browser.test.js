// "Find stock…" on a point, in a real browser on the real routes of a test database, with Pexels as a stand-in that only counts. In a video made of
// his recording the box opens empty and nothing leaves until he types; in a video from a script it still opens with words and looks by itself.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/stock-picker-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, edited } from './words-permission-helpers.js';
import { HERE, filmed } from './heard-here-helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { boot, closeAfter, hooks, skip, sleep } from './editor-suggest-browser-helpers.js';

closeAfter(test.after);

hooks.pages['/clips.html'] = ['text/html', '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="csrf-token" content="fixture"></head><body><div id="modal-root"></div><div id="toasts"></div><script type="module" src="/clips.js"></script></body></html>'];
hooks.pages['/clips.js'] = ['text/javascript', "import { openPresenter } from '/js/views/presenter.js';\nwindow.__clips = (id) => openPresenter({ id }, async () => {}).then(() => true);\nwindow.__ready = true;\n"];

/** The clips window of this video open in the browser, and every search that left the app. */
async function clips(t, v) {
  const router = createRouter();
  registerPresenter(router, { db: v.db, secrets: { ...KEYS, has: () => true }, getSettings: () => v.settings });
  hooks.router = router;
  const page = await boot();
  const sent = [];
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const at = new URL(String(url));
    if (at.hostname === '127.0.0.1' || at.hostname === 'localhost') return real(url, init); // the browser's own line
    sent.push([at.host, at.searchParams.get('query')]);
    return new Response('{"videos":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
  });
  await page.goto('/clips.html');
  await page.waitFor('window.__ready === true', 15000);
  await page.evalJs(`window.__clips(${JSON.stringify(v.contentId)})`);
  await page.waitFor("document.querySelector('[data-stock]') !== null");
  await page.evalJs("document.querySelector('[data-stock]').click()");
  await page.waitFor("document.querySelector('[name=q]') !== null");
  return { ...page, sent, box: () => page.evalJs("document.querySelector('[name=q]').value") };
}

test('a video of his recording: the box opens empty, nothing is searched, and then only what he types', { skip }, async (t) => {
  const v = await edited(t, 'google', 'google');
  const p = await clips(t, v);
  assert.equal(await p.box(), '');
  await sleep(400);
  assert.deepEqual(p.sent, []);
  await p.evalJs("document.querySelector('[name=q]').focus()");
  await p.type('busy market');
  await p.evalJs("document.querySelector('[data-search]').click()");
  await p.waitFor("document.querySelector('#stock-results').textContent.length > 0");
  assert.deepEqual(p.sent, [['api.pexels.com', 'busy market']]);
});

test('a video from a script: the box opens with words of the script and looks for them', { skip }, async (t) => {
  const v = filmed(HERE);
  v.contentId = createContentItem(v.db, { title: 'From a script', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' }).id;
  addVersion(v.db, v.contentId, packageFromIdea(getIdea('token-basics'), v.settings), { createdBy: 'owner' });
  const p = await clips(t, v);
  const box = await p.box();
  assert.ok(box.length > 0);
  await p.waitFor("document.querySelector('#stock-results').textContent.length > 0");
  assert.deepEqual(p.sent, [['api.pexels.com', box]]);
});
