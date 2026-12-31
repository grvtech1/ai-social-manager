// The two versions of one recording in a real browser, on the made-up tap talk: the slip with both, after Short, after Undo, without an answer of
// the free AI, after an answer that fails the checks, and longer than the app may post; in the owner's real window, a large one and a phone.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-short-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { startKit, sleep, skip } from './v5-ui3-browser-kit.mjs';
import { ID } from './v5-edit-route-kit.js';
import { READY, click, key, kept, media, shot, sideways, slip, slipSays, standingIn, top } from './v5-edit-first-browser-kit.js';
import { DRIP } from './short-version-fixture.js';
import { BAD_ANSWER, ONE_TAKE, dripPackage } from './v5-edit-short-fixture.js';

const SIZES = [[1280, 580], [1440, 900], [390, 844]];
const FULL = dripPackage();
const OUT = FULL.takePlan.short.out.map((o) => o.lineId);
const SHORT = applyEditorCommand({ package: FULL }, { type: 'lines.decision', lineIds: OUT, decision: 'drop', short: true }, {}).project.package;

test('Short and Full on Edit, one press apart', { skip: skip || (!locateFfmpeg() && 'no ffmpeg'), timeout: 420_000 }, async (t) => {
  const { page } = await startKit(t); // the seed wants an empty data folder: the files come after
  await media(DRIP);
  const extra = {}; // what only the read of the editor carries
  const app = await standingIn(page, { pkg: FULL, editorExtra: extra, reads: { '/api/jobs/j1': () => ({ job: { id: 'j1', status: 'succeeded' } }) } }, DRIP);
  const all = kept(app);
  /** Opens the edit anew with this package. */
  async function show(pkg, [width, height]) {
    Object.assign(app.state, { pkg, undo: [], redo: [], rev: app.state.rev + 1 });
    await page.size(width);
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await page.go('#/videos', 'location.hash === "#/videos"');
    await page.go(`#/edit/${ID}`, READY);
    await sleep(900);
    await look(width);
  }
  /** The slip where he sees it: on a phone it stands under the player. */
  const look = async (width) => { await (width < 600 ? page.evalJs('document.querySelector("#e-first").scrollIntoView({ block: "center" })') : top(page)); await sleep(200); };
  const pressed = () => page.evalJs('[...document.querySelectorAll(".fe-ver[aria-pressed=true]")].map((b) => b.dataset.first).join()');

  for (const size of SIZES) {
    const [width] = size;
    await t.test(`${width}: Full, Short, Undo`, async () => {
      await show(FULL, size);
      await shot(page, `${width}-full`);
      assert.equal(await pressed(), 'version:full');
      assert.ok(await sideways(page) <= 0, 'sideways');
      const seen = await page.evalJs('(() => { const box = (q) => document.querySelector(q).getBoundingClientRect(); const vers = [...document.querySelectorAll(".fe-ver")].map((b) => b.getBoundingClientRect()); return { slip: Math.round(box(".fe-slip").height), sentence: Math.round(box("#e-doc .ln").top), low: Math.min(...vers.map((v) => v.height)), row: Math.abs(vers[0].top - vers[1].top) < 6, left: Math.round(vers[0].left), black: [...document.querySelectorAll(".btn.k")].filter((b) => b.getBoundingClientRect().height).length }; })()');
      t.diagnostic(`${width}: ${JSON.stringify(seen)}`);
      assert.deepEqual({ low: seen.low >= (width < 600 ? 44 : 40), row: seen.row, black: seen.black }, { low: true, row: true, black: 1 });
      const writes = app.writes.length;
      await page.evalJs('(() => { const v = document.querySelector("#e-video"); const pause = v.pause; v.stops = 0; Object.defineProperty(v, "paused", { configurable: true, get: () => false }); v.pause = () => { v.stops += 1; delete v.paused; delete v.pause; pause.call(v); }; })()');
      await click(page, '[data-first="compare"]');
      assert.ok(await page.evalJs('document.querySelector("#e-video").stops') > 0, 'the video does not go on behind the window');
      const visible = () => page.evalJs('document.querySelectorAll(".fc-row:not([hidden])").length');
      assert.equal(await visible(), all);
      assert.equal(await page.evalJs('document.querySelectorAll(".fc-label strong").length'), 1);
      assert.ok(await page.evalJs('document.querySelector(".fe-compare").scrollWidth <= document.querySelector(".fe-compare").clientWidth'));
      await shot(page, `${width}-compare`);
      await click(page, '[data-filter="1"]');
      assert.equal(await visible(), all - OUT.length);
      await click(page, '[data-filter="2"]');
      assert.equal(await visible(), OUT.length);
      await key(page, 'Escape');
      await page.wait('!document.querySelector(".fe-compare")');
      assert.equal(await page.evalJs('document.activeElement.dataset.first'), 'compare');
      // a double click on the button whose second click falls on a line: core/press-guard.js swallows it here as everywhere
      const press = async (selector, clickCount) => {
        const at = await page.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
      };
      await press('[data-first=compare]', 1);
      await page.wait('document.querySelector(".fe-compare")?.open');
      await press('.fc-row', 2);
      await sleep(300);
      assert.equal(await visible(), all, 'the second click of a double click presses no line in it');
      if (width < 600) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
        await page.wait('innerWidth === 320');
        await shot(page, '320-compare');
        assert.ok(await page.evalJs('(() => { const d = document.querySelector(".fe-compare"); const r = d.getBoundingClientRect(); return d.scrollWidth <= d.clientWidth && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()'), 'at 320');
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: size[1], deviceScaleFactor: 1, mobile: true });
        await page.wait(`innerWidth === ${width}`);
      }
      await key(page, 'Escape');
      assert.equal(app.writes.length, writes);
      await click(page, '[data-first="version:short"]');
      await slipSays(page, `The short version: ${OUT.length} lines out.`);
      assert.deepEqual([app.writes.length - writes, kept(app), await pressed()], [1, all - OUT.length, 'version:short']);
      await look(width);
      assert.ok(Math.abs(await page.evalJs('document.querySelector(".fe-ver").getBoundingClientRect().left') - seen.left) < 4, 'the tabs do not move under his pointer');
      await shot(page, `${width}-short`);
      assert.ok(await sideways(page) <= 0, 'sideways in Short');
      await click(page, '[data-first="compare"]');
      assert.equal(await visible(), all);
      await click(page, '.fc-out');
      assert.equal(await page.evalJs('!!document.querySelector("#e-doc [data-lineid]")'), true);
      assert.equal(app.writes.length, writes + 1);
      await click(page, '[data-first^="open:"][aria-expanded="true"]');
      await click(page, '[data-first^="open:"]');
      await shot(page, `${width}-short-open`);
      assert.match(await page.evalJs('document.querySelector("#e-doc").textContent'), /not needed for the short one/);
      await click(page, '[data-first="undo"]');
      await slipSays(page, 'The short one leaves out');
      assert.deepEqual([kept(app), await pressed()], [all, 'version:full']);
      await look(width);
      await shot(page, `${width}-undone`);
    });

    if (width === 1280) await t.test('Compare cuts goes with what it shows: a change of the edit closes it, and so does leaving', async () => {
      await show(FULL, size);
      const writes = app.writes.length;
      const isOpen = '!!document.querySelector(".fe-compare[open]")';
      await click(page, '[data-first="compare"]');
      assert.equal(await page.evalJs(isOpen), true);
      await page.evalJs('document.querySelector("#e-doc .ln button.w").click()'); // a cut that was on its way
      await page.wait(`!(${isOpen})`);
      assert.equal(app.writes.length, writes + 1);
      await show(FULL, size);
      await click(page, '[data-first="compare"]');
      assert.equal(await page.evalJs(isOpen), true);
      await page.go('#/videos', 'location.hash === "#/videos"');
      await page.wait('!document.querySelector(".review-dialog")');
    });

    await t.test(`${width}: a short version he should look at`, async () => {
      await show({ ...FULL, takePlan: { ...FULL.takePlan, short: { ...FULL.takePlan.short, check: 'left', at: FULL.takePlan.short.out.at(-1).lineId } } }, size);
      await shot(page, `${width}-look`);
      assert.match(await slip(page), /Check the ending: the answer to one line did not fit in the short version\. Show the line/);
      await click(page, '[data-first^="see:"]');
      await shot(page, `${width}-look-line`);
      assert.ok(await page.evalJs(`(() => { const box = document.querySelector('#e-doc .ln.focus')?.getBoundingClientRect(); return Boolean(box) && box.top >= 0 && box.bottom <= innerHeight; })()`), 'the line stands in the window');
      assert.ok(await sideways(page) <= 0, 'sideways');
    });

    await t.test(`${width}: no answer, a failed one, and too long for one post`, async () => {
      extra.firstEdit = { takes: 2, ai: 'google', short: true };
      await show(dripPackage({ answer: null }), size);
      await shot(page, `${width}-no-answer`);
      assert.match(await slip(page), /1 line says nearly the same\..*Only your words go there\./);
      assert.equal(await pressed(), '');
      assert.ok(await sideways(page) <= 0, 'sideways without an answer');
      if (width === 1280) {
        await click(page, '[data-first="make:ai"]');
        await slipSays(page, 'The AI is reading your words.');
        await shot(page, `${width}-making`);
        await slipSays(page, 'The AI gave no clear answer.', 15_000);
        await look(width);
        await shot(page, `${width}-still-none`);
      }
      await show(dripPackage({ answer: null, takes: ONE_TAKE }), size);
      await shot(page, `${width}-one-take`);
      assert.match(await slip(page), /^First edit\s*For a short version .*\.\s*Make a short version$/);
      await show(dripPackage({ answer: BAD_ANSWER }), size);
      await shot(page, `${width}-failed`);
      assert.match(await slip(page), /The AI found no good short version.*Make a short version/);
      delete extra.firstEdit;
      extra.stale = true;
      await show(FULL, size);
      await shot(page, `${width}-reset-first`);
      assert.match(await slip(page), /Reset the edit first/);
      assert.equal(await page.evalJs('[...document.querySelectorAll(".fe-ver")].map((b) => getComputedStyle(b).borderTopStyle).join()'), 'dashed,dashed', 'a locked version looks locked');
      delete extra.stale;
      await show(SHORT, size);
      await shot(page, `${width}-opens-short`);
      assert.equal(await pressed(), 'version:short');
    });
  }

  await t.test('with the keyboard only', async () => {
    await show(FULL, SIZES[0]);
    await page.evalJs('document.querySelector("[data-first=\\"version:short\\"]").focus()');
    await key(page, 'Enter');
    await slipSays(page, 'The short version:');
    assert.equal(await page.evalJs('document.activeElement.dataset.first'), 'version:short', 'the focus stays on the tab he pressed');
    await page.evalJs('document.querySelector("[data-first=undo]").focus()');
    await key(page, 'Enter');
    await slipSays(page, 'The short one leaves out');
    await page.guards(1280);
  });
});
