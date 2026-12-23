// W3.2 S7: how the Approve box ends when the approve request does not succeed, in a real browser on the seeded throw-away
// server. The approve request is held and answered inside the browser (CDP Fetch), so the server never approves anything.
// A refusal (409) keeps his ticks and says the app did not approve; no answer or a failed app (500, a dropped line) says it
// may or may not be approved; either way the page loads again and the focus goes to the heading. Two quick presses send
// one request, and leaving the page while it waits draws nothing and throws nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const A = STRINGS.approve;
const BOXES = '#view input[type=checkbox]';

test('Approve: a refusal, a failed app, a dropped line, two quick presses and leaving mid-request', { skip, timeout: 240_000 }, async (t) => {
  const { startW32Server, assertNoAttempts } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const server = await startW32Server(t);
  const page = await openBrowser(t, server);
  const id = seed.review.camera.open;

  // Every approve request waits here until the test answers it.
  const held = [];
  page.on('Fetch.requestPaused', (p) => held.push(p));
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/content/*/approve', requestStage: 'Request' }] });
  const json = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
  const answer = (status) => page.send('Fetch.fulfillRequest', { requestId: held.shift().requestId, responseCode: status,
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: json({ ok: false, error: { message: 'SERVER-WORDS' } }) });
  const drop = () => page.send('Fetch.failRequest', { requestId: held.shift().requestId, errorReason: 'ConnectionReset' });
  const waitHeld = async (n) => { for (let i = 0; i < 100 && held.length < n; i += 1) await sleep(50); assert.equal(held.length, n, 'requests waiting'); };

  const tickAllAndPress = async () => {
    await page.go(`#/review/${id}`, 'document.querySelector("[data-go]") !== null');
    while (await page.evalJs(`(() => { const b = document.querySelector("${BOXES}:not(:checked)"); if (!b) return false; b.focus(); return true; })()`)) {
      await page.key(' ', 'Space', 32);
      await sleep(30);
    }
    await page.wait('document.querySelector("[data-go]").disabled === false');
    await page.evalJs('document.querySelector("[data-go]").focus()');
    await page.key('Enter', 'Enter', 13);
    await waitHeld(1);
    assert.equal(await page.evalJs('document.querySelector("[data-go]").getAttribute("aria-busy")'), 'true');
    assert.equal(await page.evalJs('document.activeElement?.hasAttribute("data-go")'), true, 'the focus stays on Approve while it works');
  };
  const ended = async (sentence) => {
    await page.wait(`document.querySelector(".ap-say")?.innerText === ${JSON.stringify(sentence)}`);
    assert.doesNotMatch(await page.evalJs('document.querySelector("#view").innerText'), /SERVER-WORDS/);
    assert.equal(await page.evalJs('document.activeElement?.matches(".rv-head h2")'), true, 'the focus is on the heading');
  };
  const boxes = await (async () => { await page.go(`#/review/${id}`, 'document.querySelector("[data-go]") !== null'); return page.evalJs(`document.querySelectorAll("${BOXES}").length`); })();

  // 1. The app refuses (409): his ticks stay, Approve is on again, the sentence says it was not approved.
  await tickAllAndPress();
  await answer(409);
  await ended(A.refused);
  assert.equal(await page.evalJs(`document.querySelectorAll("${BOXES}:checked").length`), boxes, 'ticks kept');
  assert.equal(await page.evalJs('document.querySelector("[data-go]").disabled'), false);

  // 2. The app fails (500) and 3. the line drops: it may or may not be approved.
  await tickAllAndPress();
  await answer(500);
  await ended(A.unknown);
  await tickAllAndPress();
  await drop();
  await ended(A.unknown);

  // 4. Two quick presses send one request; 5. leaving while it waits draws nothing and throws nothing.
  await tickAllAndPress();
  await page.key('Enter', 'Enter', 13);
  await page.evalJs('document.querySelector("[data-go]").click()');
  await sleep(300);
  assert.equal(held.length, 1, 'one request for two presses');
  // Leaving inside the app (the address changes, the page stays), so the request is still waiting.
  await page.evalJs('location.hash = "#/videos"');
  await page.wait('document.querySelector(".vtabs") !== null');
  await drop();
  await sleep(500);
  assert.equal(await page.evalJs('document.querySelector(".ap") === null && document.querySelector(".vtabs") !== null'), true, 'Videos stays');
  await page.guards(1440);

  // Nothing reached the server: the video is still in review and nothing was published.
  assert.equal((await server.get(`/api/content/${id}`)).item.state, 'review_required');
  assertNoAttempts(server.dir);
});
