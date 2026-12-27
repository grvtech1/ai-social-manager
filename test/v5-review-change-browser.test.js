// UI3 step 4: "Change something" on the Review screen, in a real browser on the seeded throw-away server (test/v5-ui3-browser-kit.mjs).
// Covers: the button and the panel (kinds review and approved only), where the rows lead for each kind of video (script, recording, brought
// in, animated), the focus on opening and after the job list arrives, Escape and Close, the keyboard ring, Reject (reason box, off while a job
// runs, the status line after it, an error), the hold between Reject and Approve, and 44 px targets at 1280 and 390 px.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-review-change-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves review-change-<state>-<width>.png. Expected time: about 45 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, answer, type, focused, intercept, okJson, errorJson, textOf, count, rectOf } from './v5-ui3-browser-kit.mjs';
import { decide as D } from '../public/v5/strings/en.decide.js';
import { CHANGE } from '../public/v5/strings/en.change.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';

const OPEN = '[data-change="open"]';
const BODY = '#rv-change-body:not([hidden])';
const JOBS_READ = 'document.querySelector("[data-pd=reject]:not([disabled])") !== null';
const ROWS = '[...document.querySelectorAll(".rv-ch-row")].map((e) => e.getAttribute("href") ?? "reject")';

/** Edits the newest version of one video: the kind of video is read from these fields. */
function edit(db, id, fn) {
  const row = db.get('SELECT id, package_json FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', id);
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(fn(JSON.parse(row.package_json))), row.id);
}

function prepare(db, seed) {
  const recorded = seed.review.narration.open;
  const imported = seed.review.clone.open;
  const animated = seed.review.avatar.shut;
  edit(db, recorded, (p) => ({ ...p, generation: { method: 'manual', provider: 'recording' } }));
  db.run("UPDATE content_versions SET created_by = 'import' WHERE content_id = ?", imported);
  edit(db, animated, (p) => ({ ...p, presenter: { ...p.presenter, mode: 'animated' } }));
  const approved = db.get('SELECT content_id AS id FROM posts WHERE id = ?', seed.states.scheduled).id;
  return { kinds: { script: seed.review.camera.open, rejectMe: seed.review.avatar.open, recorded, imported, animated, approved, posts: seed.weeks[0][0], notReady: seed.noRender } };
}

const review = async (page, id, width, ready = `document.querySelector(${JSON.stringify(OPEN)}) !== null`) => {
  await page.size(width);
  await page.go(`#/review/${id}`, ready);
};
const open = async (page) => {
  await click(page, OPEN);
  await page.wait(`document.querySelector(${JSON.stringify(BODY)}) !== null`);
};

test('Review: Change something in a real browser', { skip, timeout: 240_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t, { prepare });
  const k = seed.kinds;

  await t.test('a video in review: the button under Approve, nothing shown until it is pressed, sizes at 1280 and 390', async () => {
    for (const width of [1280, 390]) {
      await review(page, k.script, width);
      assert.equal(await count(page, BODY), 0, 'the panel is closed');
      assert.equal(await page.evalJs(`document.querySelector(${JSON.stringify(OPEN)}).getAttribute("aria-expanded")`), 'false');
      const approve = await rectOf(page, '#rv-slot-0');
      const button = await rectOf(page, OPEN);
      assert.ok(button.y >= approve.y + approve.h - 1, 'the button sits below the Approve box');
      assert.ok(button.h >= 44, `the button is 44 px: ${button.h}`);
      await shot(`review-change-closed-${width}`);
      await open(page);
      assert.equal(await page.evalJs(`document.querySelector(${JSON.stringify(OPEN)}).getAttribute("aria-expanded")`), 'true');
      assert.match(await textOf(page, '#rv-change-body'), new RegExp(CHANGE.title.replace('?', '\\?')));
      for (const row of await page.evalJs('[...document.querySelectorAll(".rv-ch-row")].map((e) => e.getBoundingClientRect().height)')) assert.ok(row >= 56, `row ${row}`);
      assert.ok((await rectOf(page, '[data-change="close"]')).h >= 44, 'Close is 44 px');
      assert.equal(await page.evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');
      await shot(`review-change-open-${width}`);
      assert.deepEqual(page.writes(), [], 'opening sends nothing');
    }
  });

  await t.test('rows for a video made from a script, focus after the job list, Escape and Close', async () => {
    await review(page, k.script, 1280);
    await open(page);
    assert.deepEqual(await page.evalJs(ROWS), [`#/script/${k.script}`, `#/make/${k.script}`, 'reject']);
    await page.wait(JOBS_READ); // the job list arrived and the panel was drawn again
    assert.equal(await focused(page), 'a[data-row=words]', 'the focus is still on the first row after the redraw');
    await page.key('Escape', 'Escape', 27);
    assert.equal(await count(page, BODY), 0, 'Escape closes the panel');
    assert.equal(await focused(page), 'button[data-change=open]', 'the focus is back on the button');
    await open(page);
    await click(page, '[data-change="close"]');
    assert.equal(await count(page, BODY), 0);
    assert.equal(await focused(page), 'button[data-change=open]');
    assert.deepEqual(page.writes(), []);
  });

  await t.test('by keyboard: Enter opens, Tab moves between rows, the focus ring is drawn', async () => {
    await review(page, k.script, 1280);
    await page.evalJs(`document.querySelector(${JSON.stringify(OPEN)}).focus()`);
    await page.key('Enter', 'Enter', 13);
    await page.wait(`document.querySelector(${JSON.stringify(BODY)}) !== null`);
    await page.wait(JOBS_READ);
    await page.key('Tab', 'Tab', 9);
    assert.equal(await focused(page), 'a[data-row=looks]');
    const ring = await page.evalJs('(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, parseFloat(s.outlineWidth)]; })()');
    assert.notEqual(ring[0], 'none', 'a ring is drawn');
    assert.ok(ring[1] >= 3, `ring ${ring[1]} px`);
  });

  await t.test('Reject: a reason is needed, Keep it sends nothing, an error stays in the panel', async () => {
    await review(page, k.script, 1280);
    await open(page);
    await page.wait(JOBS_READ);
    await click(page, '[data-pd="reject"]');
    assert.equal(await focused(page), 'button[data-pd=no]', 'the question opens on Keep it');
    await click(page, '[data-pd="go"]');
    assert.match(await textOf(page, '#rv-change-body'), new RegExp(D.reject.need.replace('?', '\\?')));
    assert.equal(await focused(page), 'textarea#pd-why');
    await shot('review-change-reject-1280');
    await page.key('Escape', 'Escape', 27);
    assert.equal(await count(page, '#pd-why'), 0, 'Escape closes the question first');
    assert.equal(await count(page, BODY), 1, 'the panel stays');
    assert.deepEqual(page.writes(), [], 'nothing was sent');

    // the server says no: the words show, the panel stays, and the Approve box holds no wait sentence afterwards
    const hold = await intercept(page, '*/reject', () => 'hold');
    await click(page, '[data-pd="reject"]');
    await answer(page, '#pd-why'); // in a low window the box comes to where the button was, and a press there within WAIT_MS is a double press
    await type(page, 'Too slow at the start');
    await click(page, '[data-pd="go"]');
    for (let i = 0; i < 50 && !hold.held.length; i += 1) await new Promise((r) => { setTimeout(r, 100); });
    assert.equal(hold.held.length, 1, 'one reject request is on its way');
    // one at a time: the box is drawn again after every tick
    for (let n = await count(page, '#rv-slot-0 input[type=checkbox]'); n > 0; n -= 1) await page.evalJs('document.querySelector("#rv-slot-0 input[type=checkbox]:not(:checked)")?.click()');
    await click(page, '#rv-slot-0 [data-go]');
    assert.match(await textOf(page, '#rv-slot-0'), new RegExp(D.busyElsewhere.slice(0, 30)), 'the OK waits while Reject is on its way');
    await shot('review-change-busy-1280');
    await hold.release(errorJson(409, 'conflict', 'This video cannot be rejected now.'));
    await page.wait('document.querySelector("#rv-change-body")?.innerText.includes("cannot be rejected now")');
    assert.doesNotMatch(await textOf(page, '#rv-slot-0'), new RegExp(D.busyElsewhere.slice(0, 30)), 'the wait sentence is gone');
    await hold.off();
    // closed and opened again: the old error does not come back
    await click(page, '[data-change="close"]');
    await open(page);
    assert.doesNotMatch(await textOf(page, '#rv-change-body'), /cannot be rejected now/);
    assert.equal(page.writes().filter(([, u]) => u.includes('/approve')).length, 0, 'the OK was never sent');
  });

  await t.test('Reject is off while a job of this video runs', async () => {
    await review(page, k.script, 390);
    const jobs = await intercept(page, '*/api/jobs*', () => okJson([{ id: 'job_fake', type: 'content.render', status: 'running', payload: { contentId: k.script } }]));
    await open(page);
    await page.wait(`document.querySelector("#rv-change-body").innerText.includes(${JSON.stringify(D.jobs.busy.slice(0, 30))})`);
    assert.match(await textOf(page, '#rv-change-body'), new RegExp(D.jobs.busy.slice(0, 30)));
    await shot('review-change-jobs-390');
    assert.equal(await page.evalJs('document.querySelector("[data-pd=reject]").disabled'), true);
    await jobs.off();
  });

  await t.test('Reject with a reason: the video stops, the status line is focused, the panel is gone', async () => {
    const rejects = () => page.writes().filter(([m, u]) => m === 'POST' && u.endsWith('/reject')).length;
    const before = rejects(); // the refused one above
    for (const width of [390]) {
      await review(page, k.rejectMe, width);
      await open(page);
      await page.wait(JOBS_READ);
      await click(page, '[data-pd="reject"]');
      await shot(`review-change-question-${width}`);
      await answer(page, '#pd-why');
      await type(page, 'The start is too slow');
      await click(page, '[data-pd="go"]');
      await page.wait('document.querySelector("#rv-notice") !== null');
      assert.equal(await focused(page), 'p#rv-notice', 'the focus is on the status line');
      assert.match(await textOf(page, '#rv-notice'), new RegExp(D.reject.done));
      assert.equal(await page.evalJs('document.querySelector("#rv-notice").getAttribute("role")'), 'status');
      assert.equal(await count(page, OPEN), 0, 'a stopped video has no panel');
      await shot(`review-change-rejected-${width}`);
    }
    assert.equal(rejects() - before, 1, 'one reject was sent');
  });

  await t.test('an approved video: two rows and no Reject; a recording goes to Edit; brought in and animated videos have no rows but the Remake sentence', async () => {
    await review(page, k.approved, 1280);
    await open(page);
    assert.deepEqual(await page.evalJs(ROWS), [`#/script/${k.approved}`, `#/make/${k.approved}`]);
    assert.equal(await count(page, '[data-pd="reject"]'), 0);
    assert.equal(await count(page, 'a[href^="#/post/"]'), 1, 'the way on to Post is still there');
    await shot('review-change-approved-1280');

    await review(page, k.recorded, 1280);
    await open(page);
    assert.deepEqual(await page.evalJs(ROWS), [`#/edit/${k.recorded}`, `#/edit/${k.recorded}`, 'reject']);
    assert.match(await textOf(page, '.rv-ch-row'), new RegExp(CHANGE.wordsEdit.slice(0, 20)));
    await shot('review-change-recording-1280');

    for (const [id, sentence, name] of [[k.imported, REMAKE.imported, 'imported'], [k.animated, REMAKE.animated, 'animated']]) {
      await review(page, id, 1280);
      await open(page);
      assert.deepEqual(await page.evalJs(ROWS), ['reject']);
      assert.ok((await textOf(page, '.rv-ch-note')).includes(sentence), `${name} says: ${sentence}`);
      await shot(`review-change-${name}-1280`);
    }
  });

  await t.test('no panel on a video that is posted, not ready, or the older kinds', async () => {
    for (const id of [k.posts, k.notReady]) {
      await review(page, id, 1280, 'document.querySelector(".rv-page") !== null');
      assert.equal(await count(page, '[data-change-panel]'), 0, id);
      assert.equal(await count(page, OPEN), 0, id);
    }
  });

  await t.test('Check again and Make the video again are where they were, and the screen is clean', async () => {
    await review(page, k.script, 1280);
    // "Check again" is one of the changes now: it shows when "Change something" is opened.
    await page.wait('document.querySelector("[data-remake-panel]:not([hidden])") !== null');
    await click(page, OPEN);
    assert.match(await textOf(page, '[data-remake-panel]'), /Need another look\?/);
    await page.guards(1280);
  });
});
