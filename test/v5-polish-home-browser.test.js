// Polish round (27 Dec): Home, Results, Videos, Calendar, the labels under the bar and Search in a real browser, at 1440, 1280 and 390.
// Each first view says one black button; the pictures are saved when ASM_SHOTS_DIR is set. All data is made up; nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startKit, skip, click, textOf, count, type, intercept, okJson, rewrite } from './v5-ui3-browser-kit.mjs';
import { nowIso } from '../src/core/util.js';

const WIDTHS = [1440, 1280, 390];
const INK = 'rgb(22, 20, 15)';

function prepare(db) {
  const questions = ['Which app did you use for the captions?', 'Does this work on an old phone?'];
  questions.forEach((text, i) => db.run("INSERT INTO comments (id, platform, author, text, category, status, published_at, fetched_at, source) VALUES (?, ?, 'made up viewer', ?, 'question', 'new', ?, ?, 'manual')",
    `cm_polish_${i}`, i % 2 ? 'instagram' : 'youtube', text, nowIso(), nowIso()));
  return {};
}

/** The words of every black button that is in the first view. */
const black = (page) => page.evalJs(`[...document.querySelectorAll('.btn, .vl')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().top < innerHeight
  && getComputedStyle(e).backgroundColor === '${INK}').map((e) => e.textContent.trim().slice(0, 40))`);
const sideways = (page) => page.evalJs('document.documentElement.scrollWidth - document.documentElement.clientWidth');
const small = (page, within) => page.evalJs(`[...document.querySelectorAll(${JSON.stringify(within)})].filter((e) => e.checkVisibility())
  .filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80))`);
const firstTop = (page, selector) => page.evalJs(`Math.round(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top + scrollY)`);

const RESULTS = 'document.querySelector(".dw-row") !== null && document.querySelector("[data-due-open]") !== null';

test('the polished screens', { skip, timeout: 540_000 }, async (t) => {
  const { page, shot, db } = await startKit(t, { prepare });

  await t.test('Results opens with a result and one black button; the rest is one line each', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/results', RESULTS);
      await page.wait('/[0-9]/.test(document.querySelector("[data-answer=report]")?.textContent ?? "") || /none yet/.test(document.querySelector("[data-answer=report]")?.textContent ?? "")');
      assert.match(await textOf(page, '.res-best h2'), /views on YouTube/); // release 11: the page's name is the h1
      assert.equal((await black(page)).length, 1, `one black button at ${width}`);
      assert.equal(await count(page, '.res-fold[open]'), 0);
      assert.equal(await count(page, '.res-fold'), 6);
      assert.equal(await sideways(page), 0);
      if (width === 390) assert.deepEqual(await small(page, '.results button, .results summary, .labels a, .res-best-name .link'), []);
      await shot(`polish-results-${width}`);
      await page.guards(width);
    }
    // The form opens by one press, by keyboard too, and keeps the platform's own button first and as the only black one.
    await page.size(1280);
    await page.go('#/results', RESULTS);
    await page.evalJs('document.querySelector("[data-due-open]").focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("[data-due-form]") !== null');
    assert.equal((await black(page)).length <= 1, true, 'still one black button with the form open');
    await shot('polish-results-form-1280');
    for (const fold of ['groups', 'asked', 'cost']) await click(page, `[data-res-fold=${fold}] > summary`);
    await page.wait('document.querySelector("#rc-body .rc-part") !== null');
    await shot('polish-results-folds-open-1280');
    assert.deepEqual(page.writes(), [], 'looking writes nothing');
  });

  await t.test('Results with one very big video, and with too few numbers', async () => {
    const top = db("SELECT p.id FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.platform = 'youtube' AND p.state = 'published' AND c.sample = 0 ORDER BY p.published_at DESC LIMIT 1")[0];
    db("UPDATE metric_observations SET value = 12400 WHERE post_id = ? AND metric = 'views'", top.id);
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go('#/results', RESULTS);
      assert.match(await textOf(page, '.dw'), /The longest bar is cut: 12,400\./);
      assert.equal(await count(page, '.dw-torn'), 1);
      await shot(`polish-results-big-${width}`);
    }
    const few = await intercept(page, '*/api/analytics/summary', () => okJson({ posts: [{ contentId: 'x', title: 'A made up clip', platform: 'youtube', publishedAt: nowIso(), raw: {}, calc: {} }],
      byTopic: [], byOpening: [], audienceQuestions: [] }));
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go('#/home', 'document.querySelector(".hm") !== null');
      await page.go('#/results', 'document.querySelector(".res-best-none") !== null');
      assert.match(await textOf(page, '.res-best-none'), /No video has numbers yet\. 3 are needed\./);
      assert.equal((await black(page)).length, 1);
      await shot(`polish-results-few-${width}`);
    }
    await few.off(); // its answer must not reach the later screens
  });

  await t.test('Videos: the headline says what did not go out, and the newest row has the black button', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/videos', 'document.querySelector(".vgrid a.vl") !== null');
      assert.match(await textOf(page, '.videos-page h1'), /did not go out/);
      assert.equal((await black(page)).length, 1);
      assert.equal(await page.evalJs('document.querySelector(".vgrid a.vl").classList.contains("y")'), true, 'it is the first row');
      const days = await page.evalJs('[...document.querySelectorAll(".vgrid time")].map((d) => d.dateTime)');
      assert.ok(days.length > 2, 'rows to compare');
      assert.deepEqual(days, days.toSorted().reverse(), 'the newest first');
      assert.equal(await sideways(page), 0);
      await shot(`polish-videos-${width}`);
      await page.guards(width);
    }
  });

  await t.test('Home: on a phone the card that needs him comes first', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/home', 'document.querySelector(".hnow .btn.y") !== null && document.querySelector("#topic") !== null');
      await page.wait('document.querySelector(".week li") !== null');
      assert.equal((await black(page)).length, 1, `one black button at ${width}`);
      assert.equal(await sideways(page), 0);
      const [card, box] = [await firstTop(page, '.hnow'), await firstTop(page, '#topic')];
      assert.equal(width === 390 ? card < box : box < card, true, `the order at ${width}`);
      if (width === 1440) {
        const tops = await page.evalJs('[".hm .choose-make", ".hm .id-ways"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top))');
        assert.ok(Math.abs(tops[0] - tops[1]) < 12, `the line under the box and the stories share a line: ${tops}`);
      }
      if (width !== 1440) {
        const room = await page.evalJs(`(() => { const f = document.querySelector('#topic'); const s = getComputedStyle(f); const c = document.createElement('canvas').getContext('2d'); c.font = s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily;
          return { words: Math.ceil(c.measureText(f.placeholder).width), field: Math.floor(f.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) }; })()`);
        t.diagnostic(`PLACEHOLDER ${width}: ${room.words} px of ${room.field} px`);
        assert.ok(room.words <= room.field, `the example fits whole in the field at ${width}: ${JSON.stringify(room)}`);
      }
      if (width === 390) {
        const gap = await page.evalJs('Math.round(document.querySelector("#day-slot").getBoundingClientRect().top - document.querySelector(".hnow .acts").getBoundingClientRect().bottom)');
        assert.ok(gap >= 24, `air between the card and the date: ${gap} px`);
      }
      await shot(`polish-home-${width}`);
      await page.guards(width);
    }
  });

  await t.test('a long number never breaks inside its ring, at 390 and 320', async () => {
    const top = db("SELECT p.id FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.platform = 'youtube' AND p.state = 'published' AND c.sample = 0 ORDER BY p.published_at DESC LIMIT 1")[0];
    for (const [views, words] of [[12400, '12,400'], [124000, '1,24,000']]) {
      db("UPDATE metric_observations SET value = ? WHERE post_id = ? AND metric = 'views'", views, top.id);
      for (const width of [390, 320]) {
        await page.size(width);
        await page.go('#/results', RESULTS);
        const at = await page.evalJs(`(() => { const row = document.querySelector('.dw-row.is-mark'); const n = row.querySelector('.dw-value strong'); row.scrollIntoView({ block: 'center' });
          return { words: n.textContent, lines: n.getClientRects().length, high: n.getBoundingClientRect().height, wide: n.getBoundingClientRect().width, ring: row.querySelector('.dw-ring').getBoundingClientRect().width,
            right: row.querySelector('.dw-ring').getBoundingClientRect().right, view: document.documentElement.clientWidth }; })()`);
        assert.equal(at.words, words);
        assert.ok(at.lines === 1 && at.high < 30, `one line at ${width}: ${JSON.stringify(at)}`);
        assert.ok(at.ring >= at.wide && at.right <= at.view, `the ring goes round the number: ${JSON.stringify(at)}`);
        assert.equal(await sideways(page), 0);
        await shot(`polish-results-long-${views}-${width}`);
      }
    }
  });

  await t.test('Home with nothing waiting for him, and before the first video', async () => {
    // Only posted videos (nothing waits), then none at all: the answer of the list is cut down, the data stays.
    for (const [name, keep] of [['nothing', (v) => v.state === 'published'], ['empty', () => false]]) {
      const cut = await rewrite(page, '*/api/content', (videos) => videos.filter(keep));
      try {
        await page.size(390);
        await page.go('#/home', 'document.querySelector("#topic") !== null && document.querySelector(".week li") !== null');
        await new Promise((done) => setTimeout(done, 800));
        await shot(`polish-home-${name}-390`);
        assert.ok((await black(page)).length <= 1, name);
        assert.equal(await page.evalJs(`document.querySelectorAll('main .btn.y, main .prompt .btn.k').length > 0`), true, `a way on: ${name}`);
      } finally { await cut.off(); }
    }
  });

  await t.test('the smallest phone: nothing scrolls sideways', async () => {
    await page.size(320);
    for (const [hash, ready] of [['#/home', '.week li'], ['#/results', '.res-fold'], ['#/videos', '.vgrid a.vl'], ['#/calendar', '.cal-add'], ['#/comments', '.labels a']]) {
      await page.go(hash, `document.querySelector("${ready}") !== null`);
      assert.equal(await sideways(page), 0, hash);
    }
  });

  await t.test('Calendar on a Wednesday: the week starts that day', async () => {
    // Only the page's clock moves, to the next Wednesday; the made-up data stays as it is.
    const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const Real = Date; const shift = ((3 - new Real().getDay() + 7) % 7 || 7) * 86400000;
      window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } }; })()` });
    await page.size(1280);
    await page.go('#/calendar', 'document.querySelector(".cal-week .cal-add") !== null');
    assert.match(await textOf(page, '.cal-day[aria-current=date]'), /Wed/i);
    await shot('polish-calendar-wednesday-1280');
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  });

  await t.test('Calendar starts with today and every free day says how to add', async () => {
    for (const width of WIDTHS) {
      await page.size(width);
      await page.go('#/calendar', 'document.querySelector(".cal-week .cal-add") !== null');
      assert.equal(await page.evalJs('document.querySelector(".cal-day").getAttribute("aria-current")'), 'date');
      assert.equal(await count(page, '.cal-week .cal-add.y'), 1);
      const sizes = await page.evalJs('[...document.querySelectorAll(".cal-week .cal-add")].map((e) => Math.round(e.offsetHeight))');
      assert.equal(new Set(sizes).size, 1, `every "+ Add" is one size: ${sizes}`);
      const covered = await page.evalJs('[...document.querySelectorAll(".cal-week .cal-line .hst + .ti")].filter((t) => t.getBoundingClientRect().top < t.previousElementSibling.getBoundingClientRect().bottom).map((t) => t.textContent)');
      assert.deepEqual(covered, [], 'no stamp lies on a title');
      assert.equal(await sideways(page), 0);
      await shot(`polish-calendar-${width}`);
      await page.guards(width);
    }
    await click(page, '[data-go=prev]');
    await page.wait('document.querySelector(".cal-week .gone") !== null');
    await shot('polish-calendar-earlier-390');
  });

  await t.test('the labels under the bar mark the page and carry the number that waits', async () => {
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go('#/comments', 'document.querySelector(".labels [data-waiting=comments]")?.textContent === "2"');
      assert.equal(await textOf(page, '.labels [aria-current=page]').then((s) => s.startsWith('Comments')), true);
      assert.equal(await sideways(page), 0);
      assert.deepEqual(await small(page, '.labels a'), []);
      await shot(`polish-labels-comments-${width}`);
    }
    await page.go('#/learned', 'document.querySelector(".labels [aria-current=page]") !== null');
  });

  await t.test('Search: nothing found says what Enter does; many videos end with all of them', async () => {
    await page.size(390);
    await page.go('#/home', 'document.querySelector(".hm") !== null');
    await click(page, '#search');
    await type(page, 'zzqqx');
    await page.wait('document.querySelector(".find-on:not([hidden])") !== null');
    assert.match(await textOf(page, '.find-on'), /Enter opens Videos with “zzqqx”/);
    await shot('polish-search-nothing-390');
    await page.key('Enter', 'Enter', 13);
    await page.wait('location.hash === "#/videos"');

    await page.size(1440);
    await page.go('#/results', RESULTS);
    await page.evalJs('(() => { const box = document.querySelector("#search"); box.value = ""; box.focus(); })()');
    await type(page, 'sample');
    await page.wait('/All videos with “sample” · [0-9]+/.test(document.querySelector(".find-list")?.textContent ?? "")');
    await shot('polish-search-many-1440');
  });
});
