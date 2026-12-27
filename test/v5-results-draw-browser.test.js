// UI3 Results as a drawing, in a real browser on the seeded throw-away folder. Real clicks at 1440 and 390 px: the bars, the
// switches, a group, "Make a video of this" (one write), a bar opening its video, a failed read said as a failed read, and the
// minutes written in the Approve box arriving with the approval. All data is made up; nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startKit, skip, click, intercept, rewrite, errorJson, type, textOf, count } from './v5-ui3-browser-kit.mjs';
import { ASKED, COST, FRESH, MINUTES } from '../public/v5/strings/en.results-draw.js';
import { nowIso } from '../src/core/util.js';

const EFFICIENCY = '*/api/analytics/efficiency*';

function prepare(db) {
  // One YouTube video far above the rest.
  const top = db.get("SELECT p.id FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.platform = 'youtube' AND p.state = 'published' AND c.sample = 0 ORDER BY p.published_at DESC LIMIT 1");
  db.run("UPDATE metric_observations SET value = 4200 WHERE post_id = ? AND metric = 'views'", top.id);
  const questions = ['Which app did you use for the captions?', 'Does this work on an old phone?', 'Can you show it for a shop?', 'Is it free?'];
  questions.forEach((text, i) => db.run("INSERT INTO comments (id, platform, author, text, category, status, published_at, fetched_at, source) VALUES (?, ?, 'made up viewer', ?, 'question', 'new', ?, ?, 'manual')",
    `cm_draw_${i}`, i % 2 ? 'instagram' : 'youtube', text, nowIso(), nowIso()));
  db.run("INSERT INTO cost_ledger (at, day, month, provider, operation, estimated_usd) VALUES (?, ?, ?, 'fixture', 'fixture', 0.48)",
    nowIso(), nowIso().slice(0, 10), nowIso().slice(0, 7));
  const approved = db.all("SELECT DISTINCT content_id FROM approvals WHERE decision = 'approved' LIMIT 3");
  for (const { content_id: id } of approved) db.run('UPDATE approvals SET minutes_spent = 40 WHERE content_id = ?', id);
  // Every seeded render is 1 s long: give half of them another length, so there are two groups to open.
  db.run('UPDATE renders SET duration_s = 40 WHERE rowid % 2 = 0');
  return { top: top.id };
}

const ready = 'document.querySelector(".dw-row") !== null';
/** Time and money stands at the foot and is read when he comes near it: scroll there, then wait for `what`. */
async function toMoney(page, what = '#rc-body .rc-part') {
  await page.evalJs('document.querySelector("#rc-body").scrollIntoView()');
  await page.wait(`document.querySelector(${JSON.stringify(what)}) !== null`);
  await page.evalJs('scrollTo(0, 0)');
}

// One server and one kit for both: the seed only goes into an empty folder, once in a file.
test('Results as a drawing', { skip, timeout: 420_000 }, async (t) => {
  const { page, shot, db, seed } = await startKit(t, { prepare });

  await t.test('read it, press it, make a video of a question', async () => {

    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go('#/results', ready);
      await page.evalJs('document.querySelectorAll(".res-fold").forEach((d) => { d.open = true; })'); // the later parts are folded now
      await toMoney(page);
      assert.equal(await count(page, '.dw-ring'), 1, 'one red mark');
      assert.match(await textOf(page, '.dw-row.is-mark'), /4,200[\s\S]*far above the rest/);
      assert.match(await page.evalJs('document.querySelector(".dw-axis text").textContent'), /^usual [\d,.]+$/);
      assert.match(await textOf(page, '#dw-fresh'), /^Newest numbers: YouTube /);
      assert.equal(await page.evalJs('document.querySelector("[data-draw-metric=skipped]").checkVisibility()'), false, 'YouTube has no skipped');
      const small = await page.evalJs(`[...document.querySelectorAll('.dw a, .dw button, .rg summary, .ra button, .ra a, .rg-why')].filter((e) => e.checkVisibility())
        .filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map((e) => e.outerHTML.slice(0, 80))`);
      assert.deepEqual(small, [], 'every control is big enough to press');
      await shot(`results-draw-${width}`);
      await page.guards(width);

      // Instagram, then the skipped number: the same page, the bars of one platform only.
      await click(page, '[data-draw-platform=instagram]');
      await click(page, '[data-draw-metric=skipped]');
      await page.wait('/%/.test(document.querySelector(".dw-row .dw-value")?.innerText ?? "")');
      assert.match(await textOf(page, '#dw-said'), /^Instagram, Skipped: \d+ videos\.$/);
      assert.match(await textOf(page, '#rg-body'), /Instagram, Skipped\. Change these above the bars\./);
      await click(page, '.rg-length summary');
      assert.ok(await count(page, '.rg-length details[open] .rg-videos a') > 0, 'the group shows its videos');
      await shot(`results-draw-skipped-${width}`);
      await page.guards(width);
      // Back to a platform without that number: it falls back to views.
      await click(page, '[data-draw-platform=facebook]');
      assert.equal(await page.evalJs('document.querySelector("[data-draw-metric=views]").getAttribute("aria-pressed")'), 'true');
    }
    assert.deepEqual(page.writes(), [], 'looking writes nothing');

    // One press on a question makes one video idea.
    await click(page, '[data-ra-make=cm_draw_0], [data-ra-make]');
    await page.wait(`document.querySelector('.ra').innerText.includes(${JSON.stringify(ASKED.saved)})`);
    assert.equal(page.writes().length, 1);
    assert.match(new URL(page.writes()[0][1]).pathname, /^\/api\/comments\/cm_draw_\d\/topic$/);
    assert.equal(db("SELECT id FROM topics WHERE origin = 'audience_question'").length, 1);
    await click(page, '[data-ra-more]');
    await shot('results-draw-asked-390');
    await page.go('#/results', ready);
    await page.evalJs('document.querySelectorAll(".res-fold").forEach((d) => { d.open = true; })'); // the later parts are folded now
    assert.ok((await textOf(page, '.ra')).includes(ASKED.had), 'it is not offered a second time');

    // A bar opens its video.
    await click(page, '.dw-row a');
    await page.wait('location.hash.startsWith("#/post/")');
  });

  await t.test('a fault while reading is said, and the Approve box sends the minutes', async () => {
    const before = page.writes().length;
    const wrote = () => page.writes().slice(before);
    await page.size(390);

    // Time and money fail: said so, with a retry; the drawing stands.
    let fail = true;
    const held = await intercept(page, EFFICIENCY, () => (fail ? errorJson(500, 'internal', 'no') : 'pass'));
    await page.go('#/results', ready);
    await page.evalJs('document.querySelectorAll(".res-fold").forEach((d) => { d.open = true; })'); // the later parts are folded now
    await toMoney(page, '[data-rc-retry]');
    assert.ok((await textOf(page, '#rc-body')).includes(COST.failed));
    assert.ok(!(await textOf(page, '#rc-body')).includes(COST.nothing));
    assert.ok(await count(page, '.dw-row') > 0);
    fail = false;
    await click(page, '[data-rc-retry]');
    await page.wait('document.querySelector("#rc-body .rc-part") !== null');
    assert.match(await textOf(page, '#rc-body'), /About 40 minutes a video\.\s*From 3 of \d+ videos you approved\./);
    await shot('results-draw-money-390');
    await held.off();

    // An answer without the dates of the numbers or the questions: both are said as unread.
    const changed = await rewrite(page, '*/api/analytics/summary', (data) => ({ ...data, viewsByPlatform: null, audienceQuestions: null }));
    await page.go('#/results', 'document.querySelector(".dw-row") !== null');
    await page.evalJs('document.querySelectorAll(".res-fold").forEach((d) => { d.open = true; })'); // the later parts are folded now
    assert.ok((await textOf(page, '#dw-fresh')).includes(FRESH.failed));
    assert.ok((await textOf(page, '.ra')).includes(ASKED.unread));
    await changed.off();

    // The Approve box: a number that cannot be kept is refused before anything is sent.
    const id = seed.review.camera.open;
    await page.go(`#/review/${id}`, 'document.querySelector("[data-minutes]") !== null');
    const boxes = await page.evalJs('[...document.querySelectorAll("#view input[type=checkbox]")].map((b) => b.dataset.box)');
    for (const box of boxes) await click(page, `[data-box="${box}"]`);
    await click(page, '[data-minutes]');
    await type(page, '700');
    await click(page, '[data-go]');
    await page.wait(`document.querySelector('.ap-say')?.innerText === ${JSON.stringify(MINUTES.bad)}`);
    assert.deepEqual(wrote(), [], 'nothing approved');
    await shot('results-draw-minutes-390');
    await page.evalJs('document.querySelector("[data-minutes]").select()');
    await type(page, '45');
    assert.equal(await count(page, '.ap-say'), 0, 'the refusal goes when he writes again');
    await click(page, '[data-go]');
    await page.wait('/Approved, version\\s\\d+/.test(document.querySelector(".rv-head")?.innerText ?? "")');
    assert.equal(wrote().length, 1);
    assert.equal(JSON.parse(wrote()[0][2]).minutesSpent, 45);
    assert.deepEqual(db("SELECT minutes_spent FROM approvals WHERE content_id = ? AND decision = 'approved'", id).map((r) => r.minutes_spent), [45]);
  });
});
