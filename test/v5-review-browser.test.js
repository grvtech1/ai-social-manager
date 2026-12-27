// W3.2 S4: the Review screen in a real browser (src/media/cdp.js) against the real offline server on a seeded throw-away data
// folder (test/v5-w32-server-helper.mjs). Phone (390) and laptop (1440) width, keyboard only. Every request the page makes is
// recorded at the browser's network layer (CDP Network.requestWillBeSent: fetch, XHR, beacons, forms, media and navigations):
// pressing every control sends nothing but GET.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateBrowser } from '../src/media/cdp.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const FOCUSABLE = '#view a[href], #view button:not([disabled]), #view summary, #view video[controls], #view input:not([disabled])';
// "Check again" lies under "Change something": what is not on the screen is measured after that opens.
const SHOWN = `[...document.querySelectorAll(${JSON.stringify(FOCUSABLE)})].filter((e) => e.checkVisibility())`;

test('Review: the exact video first, plain checks, keyboard only, and nothing but GET with the Approve box mounted', { skip, timeout: 240_000 }, async (t) => {
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787');
  const page = await openBrowser(t, server);
  const id = seed.review.camera.open;

  for (const width of [390, 1440]) {
    await page.size(width);
    await page.go(`#/review/${id}`, 'document.querySelector(".review-video") !== null');
    await page.wait('document.querySelector(".review-video").readyState >= 1'); // loadedmetadata
    const box = await page.evalJs('(() => { const r = document.querySelector(".review-video").getBoundingClientRect(); return { w: r.width, h: r.height, top: r.top + scrollY }; })()');
    assert.ok(Math.abs(box.w / box.h - 0.5625) < 0.02, `video box ratio ${box.w}x${box.h}`);
    if (width === 390) assert.ok(box.top + box.h <= 844 || box.top < 844, `video top ${box.top}`);
    const text = await page.evalJs('document.querySelector("#view").innerText');
    assert.match(text, /This is the exact video that will be posted: version\s\d+/);
    assert.match(text, /Passed/);
    assert.doesNotMatch(text, /older app/);
    assert.ok(await page.evalJs('document.querySelectorAll("#view input[type=checkbox]").length') > 0, 'the Approve box is mounted');
    assert.equal(await page.evalJs('document.querySelectorAll("#view input[type=checkbox]:checked").length'), 0, 'nothing ticked');

    // Every control is at least 44 px tall and Tab reaches each one.
    const small = await page.evalJs(`${SHOWN}.map((e) => (e.tagName === 'INPUT' ? e.closest('label') ?? e : e)).filter((e) => e.tagName !== 'VIDEO' && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80))`);
    assert.deepEqual(small, [], 'controls under 44 px');
    const want = await page.evalJs(`${SHOWN}.length`);
    await page.evalJs('document.activeElement?.blur(); window.__seen = new Set(); document.addEventListener("focusin", (e) => { if (e.target.closest("#view")) window.__seen.add(e.target); });');
    for (let i = 0; i < 90; i += 1) await page.key('Tab', 'Tab', 9);
    assert.equal(await page.evalJs(`${SHOWN}.filter((e) => !window.__seen.has(e)).length`), 0, `Tab reaches all ${want} controls`);
    await page.evalJs('document.querySelector("[data-change=open]").click()');
    await page.wait('document.querySelector("[data-remake=qc]")?.getBoundingClientRect().height > 0');
    assert.ok(await page.evalJs('document.querySelector("[data-remake=qc]").getBoundingClientRect().height >= 44'), 'Check again under Change something is 44 px');
    await page.evalJs('document.querySelector("[data-change=open]").click()');

    // "Tick your checks" (the phone's button; a wide window shows the boxes) moves the focus to the first box not ticked, by
    // keyboard, and ticks nothing.
    if (width < 761) {
      await page.evalJs('document.querySelector("[data-first]").focus()');
      await page.key('Enter', 'Enter', 13);
    } else await page.evalJs('document.querySelector("#view input[type=checkbox]").focus()');
    await page.wait('document.activeElement?.matches("input[type=checkbox]:not(:checked)")');
    assert.equal(await page.evalJs('document.querySelectorAll("#view input[type=checkbox]:checked").length'), 0, 'going there ticks nothing');
    await page.evalJs('document.querySelectorAll("#view summary").forEach((s) => s.click())');

    // A flagged screen's "Play from" button (the seed has no flagged screen, so one is placed as the Approve box draws it):
    // the review video jumps to that moment, takes the focus, and nothing is sent.
    await page.evalJs('document.querySelector(".ap").insertAdjacentHTML("beforeend", \'<p class="ap-at"><button type="button" class="btn ap-seek" data-seek="0.5">Play from 0:00</button></p>\')');
    await page.evalJs('document.querySelector("[data-seek]").focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait('Math.abs(document.querySelector(".review-video").currentTime - 0.5) < 0.2 || document.querySelector(".review-video").currentTime > 0.5');
    assert.equal(await page.evalJs('document.activeElement?.classList.contains("review-video")'), true, 'the video has the focus');
    assert.ok(await page.evalJs('document.querySelector(".ap-seek").getBoundingClientRect().height') >= 44, 'the play button is 44 px');
    assert.deepEqual(page.writes(), [], 'playing a moment sends nothing');
    await page.evalJs('document.querySelector(".review-video").pause(); document.querySelector(".ap-at").remove()');
    await page.guards(width);
    assert.ok(page.calls.some(([, u]) => u.includes('/api/content/')), 'the spy sees the page load');
    assert.deepEqual(page.writes(), [], 'nothing but GET');
  }

  // A held video says where it stands; a deleted file says it is missing; Home opens Review in one click.
  await page.go(`#/review/${seed.held}`, 'document.querySelector(".rv-stands") !== null');
  assert.match(await page.evalJs('document.querySelector(".rv-stands").innerText'), /Approval needed again/);
  // A deleted file: either the player failed and says so (and is hidden), or the page knew before and has no player.
  await page.go(`#/review/${seed.deleted}`, `(document.querySelector(".rv-missing:not([hidden])") && document.querySelector(".review-video").hidden)
    || (!document.querySelector(".review-video") && /missing/.test(document.querySelector(".rv-page .say.bad")?.innerText ?? ""))`);
  await page.guards(1440);
  // No usable id: one sentence and a way back at the control height (40 px on a wide screen, tokens.css --ctl).
  await page.go('#/review/not%20an%20id', 'document.querySelector(".rv-page .board-state") !== null');
  assert.deepEqual(await page.evalJs('[...document.querySelectorAll(".rv-page .board-state .btn")].filter((e) => e.getBoundingClientRect().height < 40).length'), 0, 'way back under 40 px');
  // Videos opens on Needs you: a video in review there opens Review.
  await page.go('#/videos', 'document.querySelector(".vgrid a.vl[href^=\'#/review/\']") !== null');
  await page.evalJs('document.querySelector(".vgrid a.vl[href^=\'#/review/\']").click()');
  await page.wait('document.querySelector(".review-video") !== null');
  await page.guards(1440);
  assert.deepEqual(page.writes(), [], 'nothing but GET');
});
