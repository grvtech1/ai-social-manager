// UI3 step 5a in a real browser on the seeded throw-away server (test/v5-ui3-browser-kit.mjs): Videos (rows, Clear search), "Later" on Home after
// a reload, Results (the answer, all videos, compare) and Settings (find a setting, jump, short cuts), at 1280 and 390 px.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-ui3-step5a-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves step5a-<screen>-<width>.png. Expected time: about 60 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, type, textOf, count, rectOf, focused, rewrite } from './v5-ui3-browser-kit.mjs';
import { STRINGS } from '../public/v5/strings/en.js';
import { find as F } from '../public/v5/strings/en.find.js';

const WIDTHS = [1280, 390];
const N = STRINGS.results.next;
const A = STRINGS.results.all;
const TWO_KINDS = ['News', 'Problem → fix'];

/** The seeded posts say no kind in their titles: give them two kinds with different numbers, 8 videos and more in each (older copies fill it up). */
function twoKinds(summary) {
  const older = summary.posts.map((p) => ({ ...p, id: `${p.id}-older`, contentId: `${p.contentId}-older`, publishedAt: new Date(Date.parse(p.publishedAt) - 60 * 86_400_000).toISOString() }));
  const posts = [...summary.posts, ...older];
  const ids = [...new Set(posts.filter((p) => !p.sample).map((p) => p.contentId))];
  return { ...summary, posts: posts.map((p) => {
    const at = ids.indexOf(p.contentId);
    if (at < 0) return p;
    const news = at % 2 === 0;
    const views = (news ? 800 : 200) + at * 5;
    return { ...p, topic: TWO_KINDS[news ? 0 : 1], raw: { ...p.raw, views }, latest: { value: views * 2, at: p.publishedAt } };
  }) };
}

/** The same, and no post waits for its numbers: that slip lies above the answer, and on a phone it fills the first screen. */
const answerFirst = (data) => (Array.isArray(data) ? [] : data?.posts ? twoKinds(data) : data);

const inView = (page, selector) => page.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`);

test('UI3 step 5a: Videos, Home "Later", Results and Settings', { skip, timeout: 300_000 }, async (t) => {
  const { page, shot } = await startKit(t);

  for (const width of WIDTHS) {
    await t.test(`Videos at ${width}: a queue of rows, one action each, and Clear search`, async () => {
      await page.size(width);
      await page.go('#/videos', 'document.querySelectorAll(".videos-page .vc").length > 1');
      assert.equal(await page.evalJs('document.title'), 'Videos · AI PopUp');
      const rows = await page.evalJs('[...document.querySelectorAll(".videos-page .vc")].map((r) => ({ h: r.getBoundingClientRect().height, acts: r.querySelectorAll("a, button:not([data-aside])").length, aside: r.querySelectorAll("[data-aside]").length }))');
      assert.ok(rows.every((r) => r.acts <= 1), 'one action per row');
      assert.ok(rows.every((r) => r.aside <= 1), 'beside it at most the quiet "Set aside"');
      assert.ok(await page.evalJs('[...document.querySelectorAll(".videos-page .vc")].filter((r) => r.getBoundingClientRect().bottom <= innerHeight).length') >= Math.min(3, rows.length), 'several videos on the first screen');
      await shot(`step5a-videos-${width}`);
      await page.evalJs('document.querySelector("#search").focus()');
      await type(page, 'zebra-nothing');
      await page.wait('document.querySelector("[data-clear]") !== null');
      // The search list lies over the page while he types; Enter puts it away and the filtered page stays.
      await page.evalJs('document.querySelector("#search").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))');
      await shot(`step5a-videos-nomatch-${width}`);
      await click(page, '[data-clear]');
      await page.wait('document.querySelectorAll(".videos-page .vc").length > 1');
      assert.equal(await page.evalJs('document.querySelector("#search").value'), '');
      await page.evalJs('document.querySelector("#search").focus()');
      await type(page, 'zebra-nothing');
      await page.wait('document.querySelector("[data-clear]") !== null');
      await page.evalJs('document.querySelector("#search").blur()');
      await page.evalJs('document.querySelector("[data-drafts]").closest("details").open = true');
      await click(page, '[data-drafts]');
      await page.wait('document.querySelector(\'[data-tab="drafts"]\').getAttribute("aria-pressed") === "true"');
      assert.equal(await page.evalJs('document.querySelector("#search").value'), '', '"Open your drafts" ends the search');
      assert.equal(await count(page, '[data-clear]'), 0);
      await page.guards(width);
    });

    await t.test(`Results at ${width}: the answer first, then all videos and a compare`, async () => {
      await page.size(width);
      const changed = await rewrite(page, '*/api/analytics/*', answerFirst);
      try {
        await page.go('#/results', 'document.querySelector("[data-lead]") !== null');
        assert.equal(await page.evalJs('document.title'), 'Results · AI PopUp');
        // Polish round (27 Dec): the page opens with the best video; what to make next stands beside it, still on the first screen.
        const lead = await textOf(page, '#res-next-title');
        assert.ok(lead.includes('News') && !lead.includes(N.few), lead);
        assert.ok(await inView(page, '#res-next-title'), 'the answer is on the first screen');
        assert.ok(await count(page, '.res-kind') >= 2);
        await shot(`step5a-results-${width}`);
        await page.evalJs('document.querySelectorAll(".res-fold").forEach((d) => { d.open = true; })'); // the later parts are folded now
        const pick = (n) => `.res-video:nth-child(${n}) [data-pick]`;
        await click(page, pick(1));
        assert.ok((await textOf(page, '#res-pick-bar')).includes(A.one));
        await click(page, pick(2));
        assert.equal(await page.evalJs('[...document.querySelectorAll("[data-pick]")].filter((b) => !b.disabled).length'), 2);
        await click(page, '[data-compare]');
        assert.equal(await focused(page), 'h3#res-compare-title');
        assert.ok(await inView(page, '#res-compare-title'));
        await page.wait('document.querySelector("#res-compare .res-table") !== null'); // the numbers at the same age come from the server
        await shot(`step5a-results-compare-${width}`);
        await click(page, '#res-compare [data-compare-close]'); // the two picks stay; Clear on their bar takes them away
        await click(page, '#res-pick-bar [data-unpick]');
        assert.equal(await focused(page), 'h2#res-all-title');
        assert.equal(await count(page, '.res-table'), 0);
        assert.equal(await count(page, '[data-pick]:disabled'), 0);
        for (const box of ['.res-pick', '.res-which summary', '[data-res-fold=more] > summary']) assert.ok((await rectOf(page, box)).h >= 44, box); // 'More numbers' is a folded line now
        await page.guards(width);
      } finally { await changed.off(); }
    });

    await t.test(`Results at ${width}: not enough videos is said, with no invented lead`, async () => {
      const changed = await rewrite(page, '*/api/analytics/summary*', (s) => ({ ...s, posts: twoKinds(s).posts.slice(0, 6), byTopic: [], byOpening: [] }));
      try {
        await page.go('#/results', 'document.querySelector("[data-lead]") !== null');
        // Polish round (27 Dec): the first sheet says why no best video is named; what to make next keeps its own words beside it.
        assert.equal(await textOf(page, '[data-lead]'), STRINGS.results.top.noName);
        assert.equal(await textOf(page, '#res-next-title'), N.few);
        await shot(`step5a-results-few-${width}`);
      } finally { await changed.off(); }
    });

    await t.test(`Settings at ${width}: find a setting, jump to it and see it marked`, async () => {
      await page.size(width);
      await page.go('#/settings', 'document.querySelector("#set-find-in") !== null');
      assert.equal(await count(page, '#set-quick .set-memo'), 6); // paper notes now, with the value on each
      await shot(`step5a-settings-${width}`);
      const input = await rectOf(page, '#set-find-in');
      assert.ok(input.h >= 44);
      assert.ok(await page.evalJs('parseFloat(getComputedStyle(document.querySelector("#set-find-in")).fontSize)') >= 16, 'a phone does not zoom in');
      await click(page, '#set-find-in');
      await type(page, 'subtitle');
      await page.wait('document.querySelectorAll("#set-find-out .set-hit").length > 0');
      assert.equal(await page.evalJs('document.querySelector("#set-quick").hidden'), true);
      await shot(`step5a-settings-find-${width}`);
      await page.key('Enter', 'Enter', 13);
      await page.wait('document.querySelector(".set-found") !== null');
      assert.equal(await page.evalJs('document.querySelector(".set-found").contains(document.activeElement) || document.querySelector(".set-found").matches(".set-ro")'), true);
      assert.equal(await page.evalJs('document.querySelector(".set-found").closest(".set-panel").hidden'), false);
      assert.ok(await inView(page, '.set-found'));
      await shot(`step5a-settings-found-${width}`);
      // A phone shows one thing at a time: the way back leads to the search again. On a wide screen the first card of the drawer does.
      await click(page, width < 600 ? '.set-up' : '.set-go[data-go=""]');
      await page.evalJs('(() => { const i = document.querySelector("#set-find-in"); i.focus(); i.select(); })()');
      await type(page, 'zebra');
      await page.wait(`document.querySelector("#set-find-out").textContent.includes(${JSON.stringify(F.noneHelp)})`);
      await page.key('Escape', 'Escape', 27);
      assert.equal(await page.evalJs('document.querySelector("#set-find-in").value + document.querySelector("#set-find-out").innerHTML'), '');
      await click(page, '#set-quick [data-find="publishing.mode"]');
      assert.equal(await page.evalJs('document.querySelector(".set-found").dataset.path'), 'publishing.mode');
      assert.equal(await count(page, '.set-savebar'), 0, 'looking for a setting changes nothing');
      await page.guards(width);
    });
  }

  await t.test('Home: "Later" is still later after a reload', async () => {
    await page.size(1280);
    const ready = 'document.querySelector("#now-slot [data-later]") !== null';
    await page.go('#/home', ready);
    const key = await page.evalJs('document.querySelector("#now-slot [data-later]").dataset.later');
    await click(page, '#now-slot [data-later]');
    await page.wait(`document.querySelector("#now-slot [data-later]")?.dataset.later !== ${JSON.stringify(key)}`);
    await page.go('#/home', 'document.querySelector("#now-slot .lead") !== null');
    assert.notEqual(await page.evalJs('document.querySelector("#now-slot [data-later]")?.dataset.later ?? null'), key);
    await shot('step5a-home-later-1280');
  });

  assert.deepEqual(page.writes(), [], 'nothing was written');
});
