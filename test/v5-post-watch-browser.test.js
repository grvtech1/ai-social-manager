// The Post screen left open while its posts go out, in a real browser against the real offline server on a throw-away data folder: the page
// follows on its own. The posts are moved in the test's own database, as the worker would. Nothing is sent and nothing is published.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { openDatabase } from '../src/db/database.js';
import { paths } from '../src/config.js';
import { updateSettings } from '../src/core/settings.js';
import { SESSION_COOKIE } from '../src/web/session.js';

const skip = !locateBrowser() ? 'no browser installed' : false;

test('the page follows the posts on its own: next, sending, out and failed; the preview and the focus stay', { skip, timeout: 180_000 }, async (t) => {
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const id = seed.weeks[0][0]; // three posts, all out: put back to the moment after "Post now"
  const move = (platform, state, more = {}) => {
    const db = openDatabase(paths.db);
    const now = new Date().toISOString();
    try {
      db.run('UPDATE posts SET state = ?, scheduled_at = ?, published_at = ?, last_error = ?, updated_at = ? WHERE content_id = ? AND platform = ?', state, more.at ?? now, state === 'published' ? now : null, more.error ?? null, now, id, platform);
      if (more.item) db.run('UPDATE content_items SET state = ?, updated_at = ? WHERE id = ?', more.item, now, id);
    } finally { db.close(); }
  };
  const db = openDatabase(paths.db);
  try { updateSettings(db, { publishing: { mode: 'publish_approved' } }); } finally { db.close(); } // no worker runs in this server, so nothing goes out
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787');
  const ahead = new Date(Date.now() + 3 * 3_600_000).toISOString();
  move('instagram', 'uploading', { item: 'uploading' });
  move('youtube', 'scheduled', { at: ahead });
  move('facebook', 'scheduled', { at: ahead });

  const browser = await launchBrowser({ width: 1280, height: 900 });
  t.after(() => browser.close().catch(() => {}));
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.setCookie', { name: SESSION_COOKIE, value: server.key, url: server.base });
  const evalJs = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const words = () => evalJs("[...document.querySelectorAll('#p-states .chip')].map((e) => e.textContent)");
  const until = async (want, ms = 15_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const got = await words().catch(() => null);
      if (JSON.stringify(got) === JSON.stringify(want)) return;
      if (Date.now() > end) assert.deepEqual(got, want);
      await sleep(100);
    }
  };
  await send('Page.navigate', { url: `${server.base}/?ui=3#/post/${id}` });
  await until(['Sending', 'Scheduled', 'Scheduled'], 30_000);
  await evalJs("window.__same = document.querySelector('#p-preview').firstElementChild; document.querySelector('#p-states a, #p-states button, #p-states summary, #p-top a').focus(); window.__at = document.activeElement.outerHTML;");

  move('youtube', 'scheduled');
  await until(['Sending', 'Next', 'Scheduled']);
  move('instagram', 'failed', { error: 'The temporary link did not open' });
  move('youtube', 'uploading');
  await until(['Failed', 'Sending', 'Scheduled']);
  assert.match(await evalJs("document.querySelector('#p-now').textContent"), /Instagram did not post/, 'read out');
  move('youtube', 'published', { item: 'published' });
  await until(['Failed', 'Published', 'Scheduled']);
  assert.match(await evalJs("document.querySelector('#p-head').textContent"), /Posted on YouTube/);
  assert.equal(await evalJs("window.__same === document.querySelector('#p-preview').firstElementChild"), true, 'the preview was not drawn again');
  assert.equal(await evalJs('document.activeElement !== document.body'), true, 'the focus is not lost');
  assert.deepEqual(errors, [], 'no script error');
});
