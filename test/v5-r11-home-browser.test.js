// Release 11, Home round in a real browser at 1440, 1280 and 390: the small pictures, the setup list in plain words, the
// way into the brief, the shorter phone page, quiet repeated rows on Videos, the title on Results, Calendar and Search.
// Pictures are saved when ASM_SHOTS_DIR is set. All data is made up; nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startKit, skip, click, textOf, count, type, intercept, okJson, rectOf } from './v5-ui3-browser-kit.mjs';

const WIDTHS = [1440, 1280, 390];

const CHECKS = [
  { id: 'disk', level: 'block', message: 'Free space is low: 1.2 GB (made up)', fix: 'Free some space: clean up old files in Operations.' },
  { id: 'ffmpeg', level: 'warn', message: 'The video tools are missing, so videos cannot be made', fix: 'Run the app setup again.' },
  { id: 'whisper', level: 'warn', message: 'Offline speech reading is not set up', fix: 'Set its program and model folder in the tools file of the app.' },
  { id: 'zonos', level: 'warn', message: 'Your cloned voice is not set up on this PC', fix: 'Check the voice folders in the tools file of the app.' },
];

const HOME = 'document.querySelectorAll(".dy").length === 7 && document.querySelector(".brief-link") !== null && document.querySelector("#preflight") !== null && document.querySelector("#days-slot .sbox p:not([role])") !== null';
// The words (or the one letter) of every slip that is seen use its width: a grid that sizes itself to them leaves them a few pixels wide.
const NARROW = `[...document.querySelectorAll('.slip > .pt')].filter((e) => e.getClientRects().length && e.offsetWidth < e.parentElement.clientWidth * 0.7)
  .map((e) => { const [c, p] = [getComputedStyle(e), getComputedStyle(e.parentElement)]; return [e.parentElement.className, e.offsetWidth + '/' + e.parentElement.clientWidth, c.display, c.width, c.justifySelf, p.display, p.gridTemplateColumns, navigator.userAgent.match(/Chrome\/\d+/)?.[0]].join(' '); })`;
const sideways = (page) => page.evalJs('document.documentElement.scrollWidth - document.documentElement.clientWidth');
const height = (page) => page.evalJs('document.documentElement.scrollHeight');
const seen = (page, selector) => page.evalJs(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.checkVisibility()).length`);
const small = (page, selector) => page.evalJs(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.checkVisibility())
  .filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 90))`);

test('the release 11 Home round', { skip, timeout: 540_000 }, async (t) => {
  const { page, shot } = await startKit(t);
  const checks = await intercept(page, '*/api/preflight*', () => okJson({ checks: CHECKS }));

  await t.test('Home: a slip with words, never three lines; a way into the brief; the phone page is folded', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/home', HOME);
      assert.ok(await seen(page, '.queue .hf.slip .pt') > 0, `slips show words at ${width}`);
      assert.equal(await sideways(page), 0);
      t.diagnostic(`HOME ${width}: page ${await height(page)} px`);
      assert.match(await textOf(page, '.top .needs'), /^Setup: 2 to do/);
      assert.ok((await rectOf(page, '.brief-link')).h >= (width === 390 ? 44 : 40), 'the brief link is a full target');
      await shot(`r11-home-${width}`);
      await page.guards(width);
    }
    await page.size(390);
    await page.go('#/home', HOME);
    assert.equal(await seen(page, '#days-slot .sbox, #record-slot > *'), 0, 'folded on a phone');
    const folded = await height(page);
    assert.ok((await rectOf(page, '.hmore')).h >= 44);
    await click(page, '.hmore');
    assert.ok(await seen(page, '#days-slot .sbox, #record-slot > *') >= 2, 'nothing is lost: one press shows both');
    assert.equal(await page.evalJs('document.querySelector(".hmore").getAttribute("aria-expanded")'), 'true');
    t.diagnostic(`HOME 390: folded ${folded} px, open ${await height(page)} px`);
    await page.size(1440);
    await page.go('#/home', HOME);
    assert.equal(await seen(page, '.hmore'), 0, 'no fold on a wide window');
    assert.ok(await seen(page, '#days-slot .sbox') === 1);
    await click(page, '.brief-link');
    await page.wait('document.querySelector("dialog.brief[open] li, dialog.brief[open] .brief-state") !== null');
  });

  await t.test('the setup list: plain words, his lines counted, under the main thing on a phone', async () => {
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go('#/home', HOME);
      await click(page, '.top a[href="#preflight"]');
      await page.wait('document.querySelector("#preflight").open === true');
      const list = await textOf(page, '#preflight');
      assert.doesNotMatch(list, /tools file/);
      assert.match(list, /A technician sets this up/);
      assert.match(list, /Setup needs 2 things/);
      const [band, hero] = [await rectOf(page, '#preflight'), await rectOf(page, '.hnow')];
      if (width === 390) assert.ok(band.y >= hero.y + hero.h, 'on a phone it stands under the main thing');
      else assert.ok(band.y < hero.y, 'on a wide window it stands on top');
      assert.equal(await sideways(page), 0);
      await shot(`r11-home-setup-${width}`);
      await page.guards(width);
    }
  });
  await checks.off();

  await t.test('Videos: the first three stand out, the repeated rows are one quiet line each', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/videos?tab=needs', 'document.querySelector(".vc") !== null');
      const rows = await count(page, '.vgrid .vc');
      if (rows > 4) {
        assert.equal(await count(page, '.vc.vq'), rows - 3);
        assert.ok((await rectOf(page, '.vc.vq')).h < (await rectOf(page, '.vc:not(.vq)')).h, 'a quiet row is lower');
      }
      t.diagnostic(`VIDEOS ${width}: ${rows} rows, page ${await height(page)} px`);
      assert.equal(await sideways(page), 0);
      await shot(`r11-videos-${width}`);
      await page.guards(width);
    }
  });

  await t.test('Results has its name and the best video stays where it was', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/results', 'document.querySelector(".dw-row") !== null && document.querySelector(".res-top") !== null');
      assert.equal(await textOf(page, '.results h1'), 'Results');
      assert.equal(await count(page, '.results h1'), 1);
      const [head, card, labels] = [await rectOf(page, '.res-title'), await rectOf(page, '.res-top > section'), await rectOf(page, '.labels')];
      t.diagnostic(`RESULTS ${width}: labels end ${Math.round(labels.y + labels.h)}, title ${Math.round(head.y)}..${Math.round(head.y + head.h)}, first card ${Math.round(card.y)}`);
      // release 10 had the first card 43 px under the labels
      assert.ok(card.y - (labels.y + labels.h) <= 44, `the first card is ${card.y - (labels.y + labels.h)} px under the labels`);
      assert.equal(await sideways(page), 0);
      await shot(`r11-results-${width}`);
      await page.guards(width);
    }
  });

  await t.test('Calendar and Search draw the same small picture', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/calendar', 'document.querySelectorAll(".cal-day").length === 7 && document.querySelector(".cal-pic") !== null');
      assert.equal(await sideways(page), 0);
      assert.deepEqual(await page.evalJs(NARROW), [], `${width}: the words on a small slip have the slip's width`);
      await shot(`r11-calendar-${width}`);
      await page.guards(width);
    }
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go('#/home', 'document.querySelectorAll(".dy").length === 7');
      for (const key of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type: key, key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 });
      await page.evalJs('document.querySelector("#search").select()');
      await type(page, 'sample');
      await page.wait('document.querySelector(".find-pic") !== null');
      assert.deepEqual(await page.evalJs(NARROW), [], `${width}: the letter on a tiny slip is not cut`);
      await shot(`r11-search-${width}`);
    }
  });
});
