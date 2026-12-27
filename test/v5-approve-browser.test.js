// W3.2 S7: Approve inside the new app, in a real browser against the offline server on the seeded throw-away folder
// (test/v5-w32-server-helper.mjs refuses a live data folder). Keyboard only. Every request is recorded at the browser's
// network layer. Nothing ticked: Approve is grey and nothing is sent. A tick keeps the focus; leaving the page drops the
// ticks; "Go to the first check" ticks nothing. Every box, then Approve: exactly one POST naming the video file, the checks
// report and exactly the ticked checks; the page then shows the approved layout. Nothing is ever published.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateBrowser } from '../src/media/cdp.js';
import { CREATOR_CHECK_IDS } from '../public/v5/features/review/check-ids.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const BOXES = '#view input[type=checkbox]';

test('Approve: nothing ticked sends nothing; every box then Approve approves exactly what he ticked', { skip, timeout: 240_000 }, async (t) => {
  const { startW32Server, assertNoAttempts } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const server = await startW32Server(t);
  const page = await openBrowser(t, server);
  const count = (sel) => page.evalJs(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  let clicks = 0;
  const press = async (k, code, keyCode) => { clicks += 1; await page.key(k, code, keyCode); };

  // Home to Review with its Approve box: one key press on the link (My videos opens on Needs you, where a video in review is).
  await page.go('#/videos', 'document.querySelector(".vgrid a.vl[href^=\'#/review/\']") !== null');
  await page.evalJs('document.querySelector(".vgrid a.vl[href^=\'#/review/\']").focus()');
  clicks = 0;
  await press('Enter', 'Enter', 13);
  await page.wait('document.querySelector("[data-go]") !== null');
  assert.equal(clicks, 1, 'Home to Review in one press');
  const id = seed.review.camera.open;

  for (const width of [390, 1440]) {
    await page.size(width);
    await page.go(`#/review/${id}`, 'document.querySelector("[data-go]") !== null');

    const boxes = await count(BOXES);
    assert.ok(boxes > 0);
    assert.equal(await count(`${BOXES}:checked`), 0, 'nothing ticked at first');
    assert.equal(await page.evalJs('document.querySelector("[data-first]").hidden'), false, 'a first check to go to');
    assert.equal(await page.evalJs('document.querySelector("[data-go]").disabled'), true);
    assert.match(await page.evalJs('document.querySelector("#ap-why").innerText'), new RegExp(`Tick ${boxes} more box`));
    // Pressing the grey button sends nothing.
    await page.evalJs('document.querySelector("[data-go]").click()');

    // On the phone "Tick your checks" lands on the first box and ticks nothing. On a wide window the boxes are in sight, so there is
    // no such button and Tab goes to them.
    if (width < 761) {
      await page.evalJs('document.querySelector("[data-first]").focus()');
      await page.key('Enter', 'Enter', 13);
    } else {
      assert.equal(await page.evalJs('document.querySelector("[data-first]").getClientRects().length'), 0);
      await page.evalJs(`document.querySelector("${BOXES}").focus()`);
    }
    await page.wait('document.activeElement?.matches("input[type=checkbox]:not(:checked)")');
    assert.equal(await count(`${BOXES}:checked`), 0);

    // A tick by keyboard: the box stays ticked after the redraw and keeps the focus.
    const first = await page.evalJs('document.activeElement.dataset.box');
    await press(' ', 'Space', 32);
    await page.wait(`document.querySelector('[data-box="${first}"]')?.checked === true`);
    assert.equal(await page.evalJs('document.activeElement?.dataset.box'), first, 'the focus stays on the box');
    if (boxes > 1) assert.equal(await page.evalJs('document.querySelector("[data-go]").disabled'), true);

    // Leaving the page drops the ticks.
    await page.go('#/videos', 'document.querySelector(".vtabs") !== null');
    await page.go(`#/review/${id}`, 'document.querySelector("[data-go]") !== null');
    assert.equal(await count(`${BOXES}:checked`), 0, 'ticks are gone after leaving');
    await page.guards(width);
  }
  assert.deepEqual(page.writes(), [], 'nothing sent before Approve');

  // Every box by keyboard, then Approve: one press each.
  clicks = 0;
  const ids = await page.evalJs(`[...document.querySelectorAll("${BOXES}")].map((b) => b.dataset.box ?? b.dataset.screen ?? 'accept')`);
  const selector = (box) => (box === 'accept' ? '[data-accept]' : `[data-box="${box}"], [data-screen="${box}"]`);
  for (const box of ids) {
    await page.evalJs(`document.querySelector(${JSON.stringify(selector(box))}).focus()`);
    await press(' ', 'Space', 32);
    await page.wait(`document.activeElement?.checked === true`);
  }
  await page.wait('document.querySelector("[data-go]").disabled === false');
  // Nothing is left to go to: "Go to the first check" is hidden, and comes back when a box is ticked off again.
  assert.equal(await page.evalJs('document.querySelector("[data-first]").hidden'), true, 'no first check left');
  await page.evalJs(`document.querySelector(${JSON.stringify(selector(ids[0]))}).click()`);
  await page.wait('document.querySelector("[data-first]").hidden === false');
  await page.evalJs(`document.querySelector(${JSON.stringify(selector(ids[0]))}).click()`);
  await page.wait('document.querySelector("[data-first]").hidden === true');
  await page.wait('document.querySelector("[data-go]").disabled === false');
  await page.evalJs('document.querySelector("[data-go]").focus()');
  await press('Enter', 'Enter', 13);
  assert.equal(clicks, ids.length + 1, 'each tick and the Approve press counted once');

  // The approved layout: "Approved, version N", no box, a link to Post.
  await page.wait('/Approved, version\\s\\d+/.test(document.querySelector(".rv-head")?.innerText ?? "")');
  assert.equal(await count(BOXES), 0);
  assert.equal(await count('[data-go]'), 0);
  assert.equal(await count(`#view a[href="#/post/${id}"]`), 1);
  await page.guards(1440);

  const writes = page.writes();
  assert.equal(writes.length, 1, 'exactly one write');
  const [method, url, postData] = writes[0];
  assert.equal(method, 'POST');
  assert.equal(new URL(url).pathname, `/api/content/${id}/approve`);
  const body = JSON.parse(postData);
  assert.ok(body.renderId && body.qcId && body.versionId);
  // The camera video has only his own check boxes: no screen to confirm and no "I watched this version" tick, so neither is sent.
  assert.ok(ids.every((x) => CREATOR_CHECK_IDS.includes(x)), 'only his own checks here');
  assert.equal('privacy' in body, false);
  assert.equal('accept' in body, false);
  assert.deepEqual(body.acknowledged.filter((x) => CREATOR_CHECK_IDS.includes(x)).sort(), ids.filter((x) => CREATOR_CHECK_IDS.includes(x)).sort());

  const after = await server.get(`/api/content/${id}`);
  assert.equal(after.item.state, 'approved');
  assertNoAttempts(server.dir);
});
