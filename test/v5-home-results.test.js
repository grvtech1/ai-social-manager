// W3.2 S5: the block under the Home board, in a real browser on the seeded throw-away server. The numbers are asked for
// only after the board has drawn (the board's own list request is held here, and no numbers request goes out meanwhile);
// "why-views" is never asked for; when the numbers fail, the board still works and the block says so in one quiet line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const B = STRINGS.home.block;
const asked = (page, part) => page.calls.filter(([, u]) => new URL(u).pathname.startsWith(part)).length;

test('Home block: numbers after the board, never why-views, and a quiet line when they fail', { skip, timeout: 240_000 }, async (t) => {
  const { startW32Server, assertNoAttempts } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  await seedW32();
  const server = await startW32Server(t);
  const page = await openBrowser(t, server);

  // 1. The board's list of videos waits here: while it waits, nothing asks for the numbers.
  const held = [];
  page.on('Fetch.requestPaused', (p) => held.push(p));
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/content', requestStage: 'Request' }, { urlPattern: '*/api/analytics/summary*', requestStage: 'Request' }] });
  await page.size(1440);
  await page.go('#/home', 'document.querySelector("#board-slot") !== null');
  for (let i = 0; i < 100 && !held.some((p) => p.request.url.endsWith('/api/content')); i += 1) await sleep(100);
  assert.ok(held.some((p) => p.request.url.endsWith('/api/content')), 'the board asked for its videos');
  await sleep(1500);
  assert.equal(asked(page, '/api/analytics/'), 0, 'no numbers request before the board has drawn');
  assert.equal(await page.evalJs('document.querySelector(".board") === null'), true, 'the board is not drawn yet');
  for (const p of held.splice(0)) await page.send('Fetch.continueRequest', { requestId: p.requestId });

  // 2. The board draws, then the numbers are asked for once (let through) and drawn below it.
  await page.wait('document.querySelector(".board") !== null');
  for (let i = 0; i < 100 && !held.length; i += 1) await sleep(100);
  // While the numbers load, his keyboard is on the Next link: their arrival does not take the focus away.
  await page.wait('document.querySelector(".hb-next a") !== null');
  await page.evalJs('document.querySelector(".hb-next a").focus()');
  for (const p of held.splice(0)) await page.send('Fetch.continueRequest', { requestId: p.requestId });
  await page.wait('document.querySelector(".hb .res-outcomes, .hb .res-note:not([role])") !== null');
  assert.equal(await page.evalJs('document.activeElement?.closest(".hb-next") !== null'), true, 'the Next link keeps the focus');
  assert.equal(asked(page, '/api/analytics/summary'), 1, 'one numbers request');
  assert.equal(await page.evalJs('!!(document.querySelector(".board").compareDocumentPosition(document.querySelector(".hb")) & Node.DOCUMENT_POSITION_FOLLOWING)'), true, 'the block sits below the board');
  // The seed has videos in review, so Next links one of them, the way the board would open it.
  assert.match(await page.evalJs('document.querySelector(".hb-next a")?.getAttribute("href") ?? ""'), /^#\/(?:script|edit|make|review|post)\/[\w%-]+$/);
  // The app refreshes its videos by itself: the numbers are still asked for only once on this visit.
  await page.evalJs('window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange"))');
  await sleep(3000);
  assert.equal(asked(page, '/api/analytics/summary'), 1, 'still one numbers request');
  for (const width of [390, 1440]) { await page.size(width); await page.guards(width); }

  // 3. The numbers fail: the board is still there and works, the block says so quietly (no alert, no button).
  page.on('Fetch.requestPaused', (p) => {
    if (p.request.url.includes('/api/analytics/summary')) page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 500, body: Buffer.from('{"ok":false}').toString('base64') }).catch(() => {});
    else page.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
  });
  held.length = 0;
  await page.go('#/home', `document.querySelector(".hb")?.innerText.includes(${JSON.stringify(B.failed)})`);
  assert.ok(await page.evalJs('document.querySelectorAll(".board .vi").length') > 0, 'the board still shows the videos');
  assert.equal(await page.evalJs('document.querySelectorAll(".hb [role=alert], .hb button").length'), 0);
  await page.evalJs('document.querySelector(".board [data-more]")?.click()');
  await page.guards(1440);

  assert.equal(asked(page, '/api/analytics/why-views'), 0, 'why-views is never asked for');
  assert.deepEqual(page.writes(), [], 'nothing but GET');
  assertNoAttempts(server.dir);
});
