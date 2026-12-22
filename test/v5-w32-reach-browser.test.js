// W3.2 S6: the whole set is in reach from Home, in a real browser on the seeded throw-away server, at 390 and 1440 px.
// Every click is a real mouse press at the element's centre and is counted; each place is at most 2 clicks from Home:
//   0  the best and worst of the last 7 days and the outcome row (the block under the board)
//   1  the Results cards (the top bar's one Results link)
//   1  the Review screen's counts and the exact video (a Making row in review)
//   1  the post states (a Posted row opens Post)
//   <= 2  a held video's state on its Review screen ("See all" first when it is not among the first rows)
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateBrowser } from '../src/media/cdp.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { openBrowser } from './v5-cdp-page.mjs';
import { pace } from './v5-mouse-pace.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const HELD = STRINGS.postStates.held_for_review.word;

test('W3.2 reach: every new place is at most 2 clicks from Home, at 390 and 1440', { skip, timeout: 300_000 }, async (t) => {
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
    await pace();
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
  };
  const home = async () => {
    await page.go('#/home', 'document.querySelector(".board") !== null && document.querySelector(".hb .res-outcomes, .hb .res-note:not([role])") !== null');
    clicks = 0;
  };

  for (const width of [390, 1440]) {
    await page.size(width);

    // 0 clicks: the numbers are on Home itself.
    await home();
    assert.equal(await page.evalJs('document.querySelectorAll(".hb .res-ranks, .hb .res-outcomes").length'), 2, 'best/worst and the outcome row on Home');
    assert.equal(clicks, 0);
    await page.guards(width);

    // 1 click: the Results cards.
    await click('a[href="#/results"]');
    await page.wait('location.hash === "#/results" && document.querySelector(".res-card") !== null');
    assert.equal(clicks, 1, 'Results cards in 1 click');

    // 1 click: the Review screen's counts and the exact video.
    await home();
    await click('.board a.vl[href^="#/review/"]');
    await page.wait('document.querySelector(".review-video") !== null');
    assert.match(await page.evalJs('document.querySelector("#view").innerText'), /This is the exact video that will be posted: version \d+[\s\S]*\d+ passed/);
    assert.equal(clicks, 1, 'Review in 1 click');

    // 1 click: the post states of a posted video.
    await home();
    await click('.board a.vl.go[href^="#/post/"]');
    await page.wait('location.hash.startsWith("#/post/") && document.querySelector(".chip") !== null');
    assert.equal(clicks, 1, 'post states in 1 click');

    // <= 2 clicks: a held video's state on its Review screen.
    await home();
    const heldLink = `.board a.vl[href="#/review/${encodeURIComponent(seed.held)}"]`;
    if (!(await page.evalJs(`document.querySelector(${JSON.stringify(heldLink)}) !== null`))) await click('.board [data-more="making"][aria-expanded="false"]');
    await page.wait(`document.querySelector(${JSON.stringify(heldLink)}) !== null`);
    await click(heldLink);
    await page.wait(`document.querySelector(".rv-stands")?.innerText.includes(${JSON.stringify(HELD)})`);
    assert.ok(clicks <= 2, `held state in ${clicks} clicks`);
    await page.guards(width);
  }

  assert.deepEqual(page.writes(), [], 'nothing but GET');
  assertNoAttempts(server.dir);
});
