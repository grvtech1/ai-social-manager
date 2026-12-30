import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { launchBrowser } from '../src/media/cdp.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { startW32Server } from './v5-w32-server-helper.mjs';
import { seedW32 } from './v5-w32-seed.mjs';
import { STRINGS } from '../public/v5/strings/en.js';

const T = STRINGS.results;
const summaryPath = '/api/analytics/summary';
const duePath = '/api/analytics/due';
const costPath = '/api/analytics/efficiency';
const link = 'header.top a[href="#/results"]';
const chips = ['youtube', 'instagram', 'facebook'];

async function openBrowser(t, server) {
  const browser = await launchBrowser({ width: 1440, height: 900 });
  t.after(() => browser.close());
  const { cdp } = browser;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (name, params = {}) => cdp.send(name, params, sessionId);
  const errors = [], writes = [], reads = [];
  cdp.on('Runtime.exceptionThrown', p => errors.push(p.exceptionDetails.text));
  cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') errors.push('console error'); });
  cdp.on('Network.requestWillBeSent', ({ request }) => {
    const path = new URL(request.url).pathname;
    if (request.method !== 'GET') writes.push(request.method + ' ' + path);
    else if (path.startsWith('/api/analytics/')) reads.push(path);
  });
  for (const domain of ['Page', 'Runtime', 'Network']) await send(domain + '.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.violations = []; document.addEventListener("securitypolicyviolation", e => violations.push(e.violatedDirective));',
  });
  for (const [name, value] of [[SESSION_COOKIE, server.key], ['ui', '3']]) {
    await send('Network.setCookie', { name, value, url: server.base, httpOnly: true, sameSite: 'Strict' });
  }
  const js = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async expression => {
    for (let i = 0; i < 120; i++) {
      if (await js(expression).catch(() => false)) return;
      await sleep(100);
    }
    throw Error('Timed out waiting for ' + expression);
  };
  return { js, wait, send, cdp, errors, writes, reads };
}

async function press(send, key, windowsVirtualKeyCode) {
  const event = { key, code: key, windowsVirtualKeyCode };
  await send('Input.dispatchKeyEvent', key === 'Enter' ? { ...event, type: 'keyDown', text: '\r' } : { ...event, type: 'rawKeyDown' });
  await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
}

async function checkControls({ js, send }) {
  const controls = 'a[href], input, button, summary';
  const boxes = await js(`[...document.querySelectorAll('${controls}')].filter(e => e.checkVisibility())
    .map(e => { const b = (e.closest('label') ?? e).getBoundingClientRect(); return [e.id || e.className, b.width, b.height]; })`);
  for (const [id, w, h] of boxes) assert.ok(w >= 44 && h >= 44, id + ' ' + w + ' x ' + h);
  await js('document.querySelector(".skip").focus()');
  const seen = new Set([0]);
  for (let i = 1; i < boxes.length; i++) {
    await press(send, 'Tab', 9);
    const index = await js(`[...document.querySelectorAll('${controls}')].filter(e => e.checkVisibility()).indexOf(document.activeElement)`);
    assert.ok(index >= 0 && !seen.has(index), 'each visible control gets focus once');
    seen.add(index);
  }
  assert.equal(seen.size, boxes.length);
}

async function checkWeek({ js, send }, platform) {
  const selector = '[data-platform="' + platform + '"]';
  await js(`document.querySelector('${selector}').focus()`);
  await press(send, 'Enter', 13);
  assert.equal(await js('document.activeElement.dataset.platform'), platform);
  assert.deepEqual(await js('[...document.querySelectorAll("[data-platform][aria-pressed=true]")].map(e => e.dataset.platform)'), [platform]);
  if (platform === 'facebook') {
    assert.ok((await js('document.querySelector("#res-ranks").innerText')).includes(T.rankReasons.not_enough_difference));
    assert.equal(await js('document.querySelectorAll("#res-ranks li").length'), 0);
  } else {
    for (const side of ['best', 'worst']) {
      assert.equal(await js(`document.querySelectorAll(".res-${side} li").length`), 3);
    }
  }
}

async function fromHome(b, server, width) {
  const { js, send, wait } = b;
  await send('Emulation.setDeviceMetricsOverride', { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: server.base + '/?ui=3&width=' + width + '#/home' });
  await wait('document.readyState === "complete" && !!document.querySelector("#topic") && !!document.querySelector(".week")');
  const anchors = await js(`[...document.querySelectorAll('${link}')].map(e => {
    const r = e.getBoundingClientRect(); return [e.textContent.trim(), r.width, r.height, r.x + r.width / 2, r.y + r.height / 2];
  })`);
  assert.equal(anchors.length, 1, 'one Results link on Home');
  const [label, w, h, x, y] = anchors[0];
  assert.equal(label, 'Results');
  assert.ok(w >= 44 && h >= 44 && x < width);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
  await wait('location.hash === "#/results" && !!document.querySelector("#res-ranks")');
  assert.match(await js('document.querySelector("[data-lead]").textContent'), /views on |No best video/); // the answer says the state (release 11: the page's name is the h1)
  assert.equal(await js(`document.querySelectorAll('${link}').length`), 1);
  assert.equal(await js('document.querySelector("[data-platform][aria-pressed=true]").dataset.platform'), 'youtube');
}

async function checkLayout(b, width, summary, before) {
  const { js } = b;
  // Polish round (27 Dec): the page opens with a result; the numbers that are due are one line until asked.
  await b.wait('!!document.querySelector("[data-due-open]")');
  const inSight = selector => js(`document.querySelector("${selector}").getBoundingClientRect().bottom < innerHeight`);
  assert.ok(await inSight('[data-lead]'), 'the answer is on the first screen');
  assert.equal(await js('document.querySelectorAll(".res-fold[open]").length'), 0);
  await js('document.querySelectorAll("[data-res-fold=more], [data-res-fold=cost]").forEach(d => { d.open = true })');
  // The groups stand on the page itself, each of the four ways; the drawing has a bar to press.
  assert.deepEqual(await js('[...document.querySelectorAll(".rg-block h3")].map(e => e.textContent)'), ['By length', 'By series', 'By topic', 'By opening']);
  assert.ok(await js('document.querySelectorAll(".dw-row a").length > 0'));
  // Time and money stands at the foot: it is not asked for until he comes near it.
  assert.deepEqual(b.reads.slice(before), [summaryPath, summaryPath, duePath], 'opening asks only for what it shows');
  await js('document.querySelector("#rc-body").scrollIntoView()');
  await b.wait('!!document.querySelector("#rc-body .rc-part")');
  assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'));
  assert.equal(await js('document.querySelectorAll(".results [style]").length'), 0);
  assert.doesNotMatch(await js('document.querySelector(".results").innerText'), /NaN|undefined|null/);
  const stats = await js('[...document.querySelectorAll(".res-followers")].map(e => e.innerText)');
  assert.equal(stats.length, 3);
  assert.match(stats[0], /10 videos/); // 12 distinct, minus the 65-view post and the net loss.
  assert.match(stats[1], /11 videos/);
  assert.ok(stats[2].includes(T.reasons.too_few_views));
  assert.ok((await js('document.querySelector(".res-outcomes").innerText')).includes(T.reasons.almost_no_views));
  if (process.env.V5_SHOTS_DIR) {
    const height = await js('document.documentElement.scrollHeight');
    const shot = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 } });
    fs.writeFileSync(path.join(process.env.V5_SHOTS_DIR, 'results-' + width + '.png'), Buffer.from(shot.data, 'base64'), { flag: 'w' });
  }
  await checkControls(b);
  for (const platform of chips) await checkWeek(b, platform);
  assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'));
  assert.deepEqual(await js('window.violations'), []);
  assert.deepEqual(b.errors, []);
  assert.deepEqual(b.writes, []);
}

async function checkRetry(b, server, summary) {
  const { js, wait, send, reads } = b;
  const before = reads.length;
  const replies = [{ ok: false, error: { message: 'Private detail' } }, { ok: true, data: summary }];
  const off = b.cdp.on('Fetch.requestPaused', ({ requestId }) => {
    const body = Buffer.from(JSON.stringify(replies.shift() ?? {})).toString('base64');
    send('Fetch.fulfillRequest', { requestId, responseCode: 200, body,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }] }).catch(err => b.errors.push(err.message));
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: server.base + summaryPath }] });
  try {
    await send('Page.navigate', { url: server.base + '/?ui=3&retry=1#/results' });
    await wait('!!document.querySelector("[data-retry]")');
    assert.equal(await js('document.querySelector(".res-state p").textContent'), T.failed);
    assert.equal(await js('document.querySelector("[data-retry]").textContent'), T.retry);
    await checkControls(b);
    await js('document.querySelector("[data-retry]").focus()'); // the way to What the app learned stands after it
    await press(send, 'Enter', 13);
    await wait('!!document.querySelector("#res-ranks")');
    // Each drawn page also asks which posts wait for numbers (the slip on top); the failed load does not. It asks just after the page is drawn.
    for (let i = 0; i < 60 && reads.length < before + 3; i += 1) await new Promise((done) => setTimeout(done, 50));
    assert.deepEqual(reads.slice(before), [summaryPath, summaryPath, duePath]);
    assert.ok(await js('document.querySelectorAll(".dw-row a").length > 0'), 'the drawing is there after the retry');
    assert.ok(await js('"lead" in document.activeElement.dataset'), 'after a retry the focus is on the answer');
    for (const width of [320, 390, 640, 768, 1024, 1440]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
      assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), 'overflow at ' + width);
    }
    assert.deepEqual(await js('window.violations'), []);
    assert.deepEqual(b.errors, []);
    assert.deepEqual(b.writes, []);
  } finally {
    await send('Fetch.disable');
    off();
  }
}

test('read-only Results from Home on an isolated S1a server', async t => {
  await seedW32();
  const server = await startW32Server(t);
  const summary = await server.get(summaryPath);
  const b = await openBrowser(t, server);
  for (const width of [1440, 390]) {
    await t.test('one click, rankings, outcomes, keyboard and layout at ' + width, async () => {
      const before = b.reads.length;
      await fromHome(b, server, width);
      await checkLayout(b, width, summary, before);
      // W3.2 S5: Home's block asks for the numbers once (after its board), then the Results page asks once.
      // ...and the drawn Results page asks once which posts wait for numbers. Time and money is asked once, after he scrolled to it.
      assert.deepEqual(b.reads.slice(before), [summaryPath, summaryPath, duePath, costPath]);
    });
  }
  await t.test('one retry loads the drawn page without writes', () => checkRetry(b, server, summary));
});
