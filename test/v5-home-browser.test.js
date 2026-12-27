// App v5 Home in a real browser on the seeded throw-away server: the card and Later, the week, one call for the card's video, the numbers asked
// for only after the videos are drawn (and a quiet line when they fail), and "Stop all posts": it asks, sends one request, and says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { home as W } from '../public/v5/strings/en.home.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const asked = (page, part) => page.calls.filter(([, u]) => new URL(u).pathname.startsWith(part)).length;
const text = (page, sel) => page.evalJs(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ""`);

async function start(t) {
  const { startW32Server, assertNoAttempts } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  await seedW32();
  const server = await startW32Server(t);
  return { server, page: await openBrowser(t, server), assertNoAttempts };
}

test('Home: the card, Later, the week, the numbers after the videos, and Stop all posts', { skip, timeout: 300_000 }, async (t) => {
  const { server, page, assertNoAttempts } = await start(t);

  // 1. The list of videos waits here: while it waits, nothing asks for the numbers.
  const held = [];
  const onHeld = { fn: (p) => held.push(p) };
  page.on('Fetch.requestPaused', (p) => onHeld.fn(p));
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/content', requestStage: 'Request' }, { urlPattern: '*/api/analytics/summary*', requestStage: 'Request' }] });
  await page.size(1440);
  await page.go('#/home', 'document.querySelector("#now-slot .lead") !== null');
  for (let i = 0; i < 100 && !held.some((p) => p.request.url.endsWith('/api/content')); i += 1) await sleep(100);
  await sleep(1000);
  assert.equal(asked(page, '/api/analytics/'), 0, 'no numbers request before the videos are drawn');
  const letGo = (p) => page.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
  const numbers = [];
  onHeld.fn = (p) => (p.request.url.includes('/api/analytics/summary') ? numbers.push(p) : letGo(p));
  held.splice(0).forEach(onHeld.fn);
  // While the numbers load, his keyboard is on the card's button: their arrival does not take the focus away.
  await page.wait('document.querySelector(".hnow .btn.y") !== null && document.querySelectorAll(".dy").length === 7');
  for (let i = 0; i < 100 && !numbers.length; i += 1) await sleep(100);
  assert.equal(numbers.length, 1, 'the numbers are asked for once the videos are drawn');
  await page.evalJs('document.querySelector(".hnow .btn.y").focus()');
  const on = await page.evalJs('document.activeElement.dataset.focus');
  onHeld.fn = letGo;
  numbers.splice(0).forEach(letGo);
  await page.wait('document.querySelector(".hnow h1") !== null && document.querySelectorAll(".dy").length === 7 && document.querySelector("#days-slot .sbox p:not([role])") !== null');

  assert.equal(await page.evalJs('document.activeElement?.dataset.focus'), on, 'the button keeps the focus when the numbers arrive');

  // 2. The card: one page heading, one main button to a screen of that video, one call for what is known about it.
  assert.equal(await page.evalJs('document.querySelectorAll("h1").length'), 1);
  assert.match(await page.evalJs('document.querySelector(".hnow .btn.y").getAttribute("href")'), /^#\/(?:script|edit|make|review|post)\/[\w%-]+$/);
  assert.ok(asked(page, '/api/content/') <= 1, 'at most one call for the video of the card');

  // 3. Later: the next one takes its place, the focus stays on Later, and going round comes back to the first.
  const first = await text(page, '#now-h');
  await page.evalJs('document.querySelector("[data-later]").focus()');
  await page.key('Enter', 'Enter', 13);
  await page.wait(`document.querySelector("#now-h").innerText !== ${JSON.stringify(first)}`);
  assert.match(await page.evalJs('document.activeElement?.dataset.focus ?? ""'), /^later:/);
  assert.match(await text(page, '#now-say'), /^Now: /);
  for (let i = 0; i < 40 && await text(page, '#now-h') !== first; i += 1) await page.evalJs('document.querySelector("[data-later]").click()');
  assert.equal(await text(page, '#now-h'), first);

  // 4. The app reads its videos again by itself: the numbers are still asked for once on this visit.
  await page.evalJs('window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange"))');
  await sleep(2500);
  assert.equal(asked(page, '/api/analytics/summary'), 1);
  assert.equal(asked(page, '/api/analytics/why-views'), 0);

  // 5. Both sizes: nothing sideways, and on a phone every control is tall enough to tap.
  for (const width of [1440, 1100, 768, 390, 320]) { await page.size(width); await sleep(150); await page.guards(width); }
  await page.size(390);
  const small = await page.evalJs(`[...document.querySelectorAll("#view a, #view button, #view summary, #view textarea, .top a, .top label")].filter((e) => e.checkVisibility() && !e.matches("[aria-hidden]") && e.getBoundingClientRect().height < 43.5).map((e) => e.className + ":" + e.textContent.trim().slice(0, 30))`);
  assert.deepEqual(small, [], 'under 44 px');
  await page.size(1440);
  assert.deepEqual(page.writes(), [], 'nothing but GET so far');

  // 6. Stop: Esc sends nothing; the answer sends one request; Home then says it and offers no way to start posting again.
  await page.evalJs('document.querySelector("[data-posting=stop]").click()');
  await page.wait('document.activeElement?.dataset.posting === "cancel"');
  // The phone is turned while the question is open: the box moves to its other place and keeps the keyboard.
  for (const width of [390, 1440]) {
    await page.size(width);
    await sleep(300);
    assert.equal(await page.evalJs('document.activeElement?.dataset.posting'), 'cancel', `at ${width}`);
  }
  await page.key('Escape', 'Escape', 27);
  await page.wait('document.querySelector("#posting-slot .confirm") === null');
  assert.equal(await page.evalJs('document.activeElement?.dataset.posting'), 'stop');
  assert.deepEqual(page.writes(), []);
  await page.evalJs('document.querySelector("[data-posting=stop]").click()');
  await sleep(700); // past the double-press guard
  await page.evalJs('(() => { const b = document.querySelector("[data-posting=confirm]"); b.click(); b.click(); })()');
  await page.wait(`document.querySelector("#posting-slot").innerText.includes(${JSON.stringify(W.posting.stopped)})`);
  assert.deepEqual(page.writes().map(([m, u, body]) => [m, new URL(u).pathname, body]), [['POST', '/api/ops/emergency-stop', '{"on":true}']]);
  assert.equal(await page.evalJs('document.querySelectorAll("#posting-slot button").length'), 0);
  assert.ok((await text(page, '#now-h')).includes(W.now.stopped.title), 'the stop is the first thing');
  assert.equal(await page.evalJs('document.querySelector(".hnow .btn.y").getAttribute("href")'), '#/settings/safety');

  // 7. The numbers fail: the rest is there and the box says so quietly.
  onHeld.fn = (p) => {
    const failed = p.request.url.includes('/api/analytics/summary');
    page.send(failed ? 'Fetch.fulfillRequest' : 'Fetch.continueRequest', { requestId: p.requestId, ...(failed ? { responseCode: 500, body: Buffer.from('{"ok":false}').toString('base64') } : {}) }).catch(() => {});
  };
  await page.go('#/home', `document.querySelector("#days-slot")?.innerText.includes(${JSON.stringify(W.last.failed)})`);
  assert.equal(await page.evalJs('document.querySelectorAll(".dy").length'), 7);
  assert.equal(await page.evalJs('document.querySelectorAll("#days-slot [role=alert], #days-slot button").length'), 0);
  assertNoAttempts(server.dir);
});
