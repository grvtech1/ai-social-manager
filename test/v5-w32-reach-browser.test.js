// W3.2 S6: the whole set is in reach from Home, in a real browser on the seeded throw-away server, at 390 and 1440 px.
// Every click is a real mouse press at the element's centre and is counted; Videos is one click from Home and opens on Needs you:
//   0  the views of the last 7 days
//   1  the Results cards, the best and worst and the outcome row (the top bar's one Results link)
//   2  the Review screen's checks and the exact video (Videos, a card in review)
//   3  the post states (Videos, the Posted tab, a card opens Post)
//   <= 3  a held video's state on its Review screen (Videos, "Show more" when it is not among the first cards, the card)
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateBrowser } from '../src/media/cdp.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const HELD = STRINGS.postStates.held_for_review.word;

test('W3.2 reach: every place is at most 3 clicks from Home, at 390 and 1440', { skip, timeout: 300_000 }, async (t) => {
  const { startW32Server, assertNoAttempts } = await import('./v5-w32-server-helper.mjs');
  const { seedW32 } = await import('./v5-w32-seed.mjs');
  const seed = await seedW32();
  const server = await startW32Server(t);
  const page = await openBrowser(t, server);

  let clicks = 0;
  /** A real mouse click at the centre of the first element matching `selector` (scrolled into view first). */
  const click = async (selector) => {
    const at = await page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
      e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    assert.ok(at, `nothing to click: ${selector}`);
    clicks += 1;
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
  };
  const home = async () => {
    await page.go('#/home', 'document.querySelector(".week") !== null && document.querySelector("#days-slot .sbox p:not([role])") !== null');
    clicks = 0;
  };

  const videos = async () => {
    await home();
    await click('a[href="#/videos"]');
    await page.wait('document.querySelector(".vtabs") !== null');
  };

  for (const width of [390, 1440]) {
    await page.size(width);

    // 0 clicks: the numbers are on Home itself.
    await home();
    assert.match(await page.evalJs('document.querySelector("#days-slot").innerText'), /^Last 7 days/, 'the last 7 days on Home');
    assert.equal(clicks, 0);
    await page.guards(width);

    // 1 click: the Results page, with its drawing.
    await click('a[href="#/results"]');
    await page.wait('location.hash === "#/results" && document.querySelector(".dw-row") !== null');
    assert.equal(await page.evalJs('document.querySelectorAll(".res-ranks, .res-outcomes").length'), 2, 'best/worst and the outcome row on Results');
    assert.equal(clicks, 1, 'Results in 1 click');

    // 2 clicks: the Review screen's counts and the exact video.
    await videos();
    await click('.vgrid a.vl[href^="#/review/"]');
    await page.wait('document.querySelector(".review-video") !== null');
    assert.match(await page.evalJs('document.querySelector("#view").innerText'), /This is the exact video that will be posted: version\s\d+[\s\S]*Passed\s*\d+/);
    assert.equal(clicks, 2, 'Review in 2 clicks');

    // 3 clicks: the post states of a posted video.
    await videos();
    await click('[data-tab="posted"]');
    await click('.vgrid.posted a.vl[href^="#/post/"]');
    await page.wait('location.hash.startsWith("#/post/") && document.querySelector(".chip") !== null');
    assert.equal(clicks, 3, 'post states in 3 clicks');

    // <= 3 clicks: a held video's state on its Review screen.
    await videos();
    const heldLink = `.vgrid a.vl[href="#/review/${encodeURIComponent(seed.held)}"]`;
    if (!(await page.evalJs(`document.querySelector(${JSON.stringify(heldLink)}) !== null`))) await click('[data-more]');
    await page.wait(`document.querySelector(${JSON.stringify(heldLink)}) !== null`);
    await click(heldLink);
    await page.wait(`document.querySelector(".rv-stands")?.innerText.includes(${JSON.stringify(HELD)})`);
    assert.ok(clicks <= 3, `held state in ${clicks} clicks`);
    await page.guards(width);
  }

  assert.deepEqual(page.writes(), [], 'nothing but GET');
  assertNoAttempts(server.dir);
});
