// W3.2 S3: the Post screen's "Your posts" panel and the Home "Posted" door, in a real browser (src/media/cdp.js) against the real
// offline server on a seeded throw-away data folder (test/v5-w32-server-helper.mjs). Nothing is sent and nothing is published.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchBrowser, locateBrowser } from '../src/media/cdp.js';
import { openDatabase } from '../src/db/database.js';
import { paths } from '../src/config.js';
import { SESSION_COOKIE } from '../src/web/session.js';

const skip = !locateBrowser() ? 'no browser installed' : false;

/** The seeded posts, plus the two details the states need: a check that waits for him, and server words that must never show. */
function prepare(seed) {
  const db = openDatabase(paths.db);
  try {
    db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ needsManualCheck: true }), seed.states.needs_reconciliation);
    db.run("UPDATE posts SET recovery_hint = 'HINT-TEXT', last_error = 'ERROR-TEXT' WHERE id = ?", seed.states.failed);
  } finally { db.close(); }
}

async function openBrowser(t, server) {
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective));' });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (expression, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await evalJs(expression).catch(() => false)) return;
      if (Date.now() > end) throw new Error(`Timed out: ${expression}\nPage: ${await evalJs('document.body?.innerText?.slice(0, 400)').catch(() => '')}`);
      await sleep(100);
    }
  };
  const go = async (hash, ready) => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${server.base}/?ui=3${hash}` });
    await wait(ready);
  };
  const guards = async () => {
    assert.deepEqual(await evalJs('window.__csp'), [], 'no CSP violation');
    assert.deepEqual(errors, [], 'no script error');
    assert.equal(await evalJs('document.querySelectorAll("#view [style]").length'), 0, 'no style attribute');
  };
  return { send, evalJs, wait, go, guards };
}

test('the Post screen says what each post is doing, and the Posted column opens it', { skip, timeout: 180_000 }, async (t) => {
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  prepare(seed);
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787');
  const posts = await server.get('/api/posts');
  const videoOf = (state) => posts.find((p) => p.id === seed.states[state]).content_id;
  const page = await openBrowser(t, server);

  /** Opens one video's Post screen and reads the panel, the head and whether the button is there. */
  const read = async (id) => {
    await page.go(`#/post/${id}`, 'document.querySelector("#p-head .phead") !== null && document.querySelector("#p-states .pstates") !== null');
    await page.guards();
    return page.evalJs(`({
      words: [...document.querySelectorAll('#p-states .chip')].map((e) => e.textContent),
      lines: [...document.querySelectorAll('#p-states .pl .d')].map((e) => e.textContent),
      review: document.querySelector('#p-states .pl .d a.tlink')?.getAttribute('href') ?? null,
      button: document.querySelector('#post-go') ? (document.querySelector('#post-go').disabled ? 'off' : 'on') : 'none',
      whenHidden: document.querySelector('#p-when-box').hidden,
      editHidden: document.querySelector('#p-edit').offsetParent === null && document.querySelector('#p-cover-box').offsetParent === null,
      head: document.querySelector('#p-head').textContent,
      page: document.body.textContent,
    })`);
  };

  const held = await read(seed.held);
  assert.deepEqual(held.words, ['Approval needed again']);
  assert.deepEqual(held.lines, ['Something changed after your approval. Look at the video and approve again in Check.']);
  assert.equal(held.button, 'none', 'no OK: the button is not there until it can be pressed');
  assert.equal(held.review, `#/review/${seed.held}`, 'the held line links to Review');

  const processing = await read(videoOf('processing_remote'));
  assert.deepEqual(processing.words, ['Processing on the platform']);

  const unknown = await read(videoOf('needs_reconciliation'));
  assert.deepEqual(unknown.words, ['Upload outcome unknown']);
  assert.deepEqual(unknown.lines, ['Look at YouTube. If the video is there, press I posted it myself. If it is not, press Try again.']);

  const failed = await read(videoOf('failed'));
  assert.deepEqual(failed.words, ['Failed']);
  assert.equal(failed.button, 'none', 'no account is connected here, so nothing can be scheduled from this screen');
  assert.ok(!failed.page.includes('HINT-TEXT'), 'the hint is never shown');
  assert.ok(failed.page.includes('ERROR-TEXT'), 'a failed post says why, in the saved words when no known cause fits');

  const privately = await read(videoOf('uploaded_private'));
  assert.deepEqual(privately.words, ['Private upload']);
  assert.equal(privately.button, 'none');

  const done = await read(seed.weeks[0][0]);
  assert.deepEqual(done.words, ['Published', 'Published', 'Published']);
  assert.equal(done.button, 'none', 'a posted video is not offered again');
  assert.equal(done.whenHidden, true);
  assert.equal(done.editHidden, true, 'nothing to edit: the copies are already on the platforms');
  assert.equal(held.editHidden, false);
  assert.match(done.head, /^Posted on Instagram, YouTube and Facebook/);

  // The door: the whole card of a Posted video opens its Post screen; a held video is not there.
  await page.go('#/videos?tab=posted', 'document.querySelector(".vgrid.posted a.vl") !== null');
  await page.guards();
  assert.equal(await page.evalJs(`document.querySelectorAll('.vgrid a[href="#/post/${seed.held}"]').length`), 0);
  const card = await page.evalJs(`(() => { const li = document.querySelector('.vgrid.posted a.vl').closest('li'); li.scrollIntoView({ block: 'center' }); const r = li.querySelector('.fr').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, height: li.getBoundingClientRect().height, href: li.querySelector('a.vl').getAttribute('href') }; })()`);
  assert.ok(card.height >= 44, `card height ${card.height}`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: card.x, y: card.y, button: 'left', clickCount: 1 });
  await page.wait(`location.hash === ${JSON.stringify(card.href)} && document.querySelector('#p-states .pstates') !== null`);
  await page.guards();
});
