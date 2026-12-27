// UI3 step 10: two posts compared at the same age on Results, in a real browser on the seeded throw-away server (test/v5-ui3-browser-kit.mjs).
// Covers: picking two videos, the table at 24 hours, 72 hours and 7 days (real age of a reading, no reading, too young), the audience and the trial
// note on Instagram, a failed load and Try again, an answer that comes after Close, Add the numbers (a wrong entry keeps the text, one send for a
// double press, the table drawn again from the server, a past check-in with the age box), and 44 px targets and no sideways scroll at 1440, 1280, 390.
// All titles and numbers are invented. Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-results-compare-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves results-compare-<state>-<width>.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, startKit, click, type, intercept, errorJson, textOf, count, sleep } from './v5-ui3-browser-kit.mjs';
import { STRINGS, fmt } from '../public/v5/strings/en.js';

const S = STRINGS.results.same;
const HOUR = 3_600_000;
const BODY = '#res-compare-body';
const ONE = 'cmp-1';
const TWO = 'cmp-2';
const COMPARE_API = '*/api/analytics/compare?a=*';

/** 60 characters, like a real title: the column names must hold it in two lines. */
const longTitle = start => `${start} with a very long name that goes on and on and on`.slice(0, 60);

function observe(db, post, platform, rows) {
  for (const [metric, value, age, label] of rows) {
    db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?,?,?,?,?,?,?,?)',
      post, platform, metric, value, new Date().toISOString(), age, label, 'api');
  }
}

/** Video one is 9 days old and has all three readings; video two is a day and a bit old. Instagram's second reel is a trial reel. */
function prepare(db) {
  const now = Date.now();
  const at = hours => new Date(now - hours * HOUR).toISOString();
  const video = (id, title, age) => {
    db.run("INSERT INTO content_items (id,title,state,created_at,updated_at) VALUES (?,?,'published',?,?)", id, title, at(age), at(age));
    db.run("INSERT INTO content_versions (id,content_id,version_no,package_json,content_hash,created_by,created_at) VALUES (?,?,1,'{}','hash','test',?)", `${id}-v`, id, at(age));
    for (const [platform, short, options] of [['youtube', 'yt', null], ['instagram', 'ig', id === TWO ? '{"trial":"MANUAL"}' : null]]) {
      db.run("INSERT INTO posts (id,content_id,platform,version_id,approval_id,state,mode,remote_id,published_at,created_at,updated_at,options_json) VALUES (?,?,?,?,'approval','published','manual',?,?,?,?,?)",
        `${id}-${short}`, id, platform, `${id}-v`, `remote-${id}-${short}`, at(age), at(age), at(age), options);
    }
  };
  video(ONE, longTitle('Invented clip one'), 216);
  video(TWO, longTitle('Invented clip two'), 28);
  observe(db, `${ONE}-yt`, 'youtube', [['views', 320, 24, '24h'], ['shownInFeed', 2400, 24, '24h'], ['views', 800, 72, '72h'], ['views', 1500, 170, '168h']]);
  observe(db, `${TWO}-yt`, 'youtube', [['views', 150, 25, '24h']]);
  observe(db, `${ONE}-ig`, 'instagram', [['reach', 900, 24, '24h'], ['views', 700, 24, '24h'], ['reels_skip_rate', 35, 24, '24h']]);
  observe(db, `${TWO}-ig`, 'instagram', [['reach', 500, 25, '24h'], ['views', 400, 25, '24h'], ['reels_skip_rate', 28, 25, '24h']]);
}

const body = page => textOf(page, BODY);
const box = (post, name) => `form[data-post="${post}"] input[name="${name}"]`;
const fold = post => `details:has(form[data-post="${post}"]) > summary`;
const active = page => page.evalJs('document.activeElement.id || document.activeElement.name || document.activeElement.tagName');
const noScroll = async (page, width) => assert.ok(await page.evalJs('document.documentElement.scrollWidth') <= width, 'no sideways scroll at ' + width);

/** The seeded app has more than 20 videos: show them all, then tick the two invented ones. */
async function pickTwo(page) {
  await page.evalJs('document.querySelector("[data-res-fold=all]").open = true'); // All your videos is a folded line now
  if (await page.evalJs('document.querySelector("[data-more]") !== null')) await click(page, '[data-more]');
  for (const id of [ONE, TWO]) await click(page, `[data-pick="${id}"]`);
}

async function pickAndCompare(page, width) {
  await page.size(width);
  await page.go('#/results', 'document.querySelector(".res-all [data-pick]") !== null');
  await pickTwo(page);
  await click(page, '[data-compare]');
  await page.wait(`document.querySelector("${BODY} table") !== null`);
}

async function fill(page, post, name, text) {
  await page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(box(post, name))}); e.focus(); e.select(); })()`);
  await type(page, text);
}

test('Results: two posts at the same age, in a real browser', { skip, timeout: 420_000 }, async (t) => {
  const { page, db } = await startKit(t, { prepare });
  // Only the comparison block, so the sticky bar of the list is not in the picture. Saved only when ASM_SHOTS_DIR is set.
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    const r = await page.evalJs('(() => { const e = document.querySelector("#res-compare"); e.scrollIntoView(); const b = e.getBoundingClientRect(); return { x: b.x + scrollX, y: b.y + scrollY, width: b.width, height: b.height }; })()');
    const image = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...r, scale: 1 } });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(image.data, 'base64'));
  };
  const writes = () => page.writes().map(([method, url, post]) => [method, new URL(url).pathname, post && JSON.parse(post)]);

  await t.test('the first answer fails: it says so and Try again loads it; the title takes the focus', async () => {
    await page.size(1440);
    await page.go('#/results', 'document.querySelector(".res-all [data-pick]") !== null');
    await pickTwo(page);
    const stop = await intercept(page, COMPARE_API, () => errorJson(500, 'boom', 'Private detail'));
    await click(page, '[data-compare]');
    await page.wait('document.querySelector("[data-compare-retry]") !== null');
    assert.ok((await body(page)).includes(S.failed) && !(await body(page)).includes('Private detail'));
    await stop.off();
    await page.evalJs('document.querySelector("[data-compare-retry]").focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait(`document.querySelector("${BODY} table") !== null`);
    assert.equal(await active(page), 'res-compare-title');
  });

  await t.test('an answer that comes after Close paints nothing', async () => {
    await click(page, '[data-compare-close]'); // the two picks stay and their bar comes back
    await page.wait('document.querySelector("#res-pick-bar [data-compare]") !== null');
    const held = await intercept(page, COMPARE_API, () => 'hold');
    await click(page, '[data-compare]');
    await page.wait('document.querySelector("#res-compare-body [role=status]") !== null');
    await click(page, '[data-compare-close]');
    await held.release();
    await sleep(400);
    await held.off();
    assert.equal(await page.evalJs('document.querySelector("#res-compare").innerHTML'), '');
  });

  await t.test('the table at 24 hours: who is ahead in words, the real age of a reading, no reading, the audience', async () => {
    await click(page, '[data-compare]');
    await page.wait(`document.querySelector("${BODY} table") !== null`);
    assert.equal(await page.evalJs('document.querySelector("#res-pick-bar").innerHTML'), '', 'the bar of the two picks is not over the numbers');
    assert.equal(await count(page, `${BODY} table`), 2);
    const text = await body(page);
    assert.ok(text.includes('YouTube: compare at 24 hours') && text.includes('Instagram: compare at 24 hours'));
    assert.ok(text.includes(S.metrics.shownInFeed) && text.includes(S.shownHelp));
    assert.ok(text.includes(S.noReading), 'video two has no Shown in feed');
    assert.ok(text.includes(fmt(S.readAt, { age: fmt(S.ageHours, { n: 25 }) })) === false, 'an hour off is not shown');
    assert.equal(await page.evalJs('document.querySelectorAll("#res-compare-body .res-ahead").length > 0'), true);
    assert.equal(await page.evalJs('document.querySelector("#res-compare-body table:nth-of-type(1) .res-ahead")?.closest("tr").querySelector("th").textContent.includes("Views")'), true);
    assert.ok(text.includes(S.audience.trial) && text.includes(S.audience.normal) && text.includes(S.trialNote));
    assert.equal(await page.evalJs('document.querySelectorAll("#res-compare-body section:nth-of-type(2) .res-ahead").length'), 0, 'a trial reel in the pair: nobody is ahead');
    assert.ok(text.includes(fmt(S.sample, { n: 3 })));
    assert.equal(await page.evalJs('document.querySelector("[data-hours=\\"24\\"]").getAttribute("aria-pressed")'), 'true');
    await shot('results-compare-24h-1440');
  });

  await t.test('phone: long titles keep two lines, the two Add buttons stack (and sit in one row at 1440), the open box is not covered', async () => {
    await pickAndCompare(page, 390);
    const heads = await page.evalJs('[...document.querySelectorAll("#res-compare-body .res-title")].map(e => [e.textContent.length, e.clientHeight, e.scrollHeight, parseFloat(getComputedStyle(e).fontSize)])');
    assert.ok(heads.length >= 4);
    for (const [length, shown, whole, size] of heads) {
      assert.equal(length, 60, 'the whole title is in the text, for a screen reader');
      assert.ok(shown < 3 * size * 1.5, 'two lines at most: ' + shown);
      assert.ok(whole >= shown);
    }
    assert.equal(await page.evalJs('document.querySelector("#res-pick-bar").innerHTML'), '');
    const rows = await page.evalJs('[...document.querySelectorAll("#res-compare-body .res-add")].map(e => { const r = e.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.width]; })');
    assert.equal(rows.length, 2);
    assert.ok(rows[1][0] >= rows[0][1] - 1 && Math.abs(rows[0][2] - rows[1][2]) < 2, 'stacked at 390');
    await noScroll(page, 390);
    await shot('results-compare-folds-390');
    await click(page, fold(`${TWO}-yt`));
    console.log('HIT ' + await page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(box(`${TWO}-yt`, 'shownInFeed'))}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect();
      const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const chain = []; for (let n = e; n && n !== document.body; n = n.parentElement) { const q = n.getBoundingClientRect();
      chain.push(n.tagName + '.' + n.className + ' ' + Math.round(q.x) + ',' + Math.round(q.y) + ' ' + Math.round(q.width) + 'x' + Math.round(q.height) + (n.tagName === 'DETAILS' ? ' open=' + n.open : '')); }
      return JSON.stringify({ r: [r.x, r.y, r.width, r.height].map(Math.round), vw: innerWidth, vh: innerHeight, sx: scrollX, sy: Math.round(scrollY), t: t && t.tagName + '.' + t.className, chain }); })()`));
    const hit = await page.evalJs('(() => { const e = document.querySelector(' + JSON.stringify(box(`${TWO}-yt`, "shownInFeed")) + '); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e; })()');
    assert.equal(hit, true, 'nothing lies over the number box');
    await shot('results-compare-fold-open-390');
    await pickAndCompare(page, 1440);
    const wide = await page.evalJs('[...document.querySelectorAll("#res-compare-body .res-add")].map(e => { const r = e.getBoundingClientRect(); return [r.top, r.left]; })');
    assert.ok(Math.abs(wide[0][0] - wide[1][0]) < 2 && wide[1][1] > wide[0][1], 'one row at 1440');
    await shot('results-compare-folds-1440');
  });

  await t.test('72 hours and 7 days by keyboard: the focus stays on the button; a young post says so; an older reading says its age', async () => {
    await page.evalJs('document.querySelector("[data-hours=\\"72\\"]").focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("[data-hours=\\"72\\"]").getAttribute("aria-pressed") === "true"');
    assert.equal(await page.evalJs('document.activeElement.dataset.hours'), '72');
    const text = await body(page);
    assert.ok(text.includes(fmt(S.young, { age: S.ages[72] })) && text.includes('800'));
    await page.key('Tab', 'Tab', 9);
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("[data-hours=\\"168\\"]").getAttribute("aria-pressed") === "true"');
    const week = await body(page);
    assert.ok(week.includes('1,500') && week.includes(fmt(S.readAt, { age: fmt(S.ageDays, { n: 7.1 }) })));
    assert.ok(week.includes(fmt(S.young, { age: S.ages[168] })));
    await shot('results-compare-7d-1440');
    await click(page, '[data-hours="24"]');
  });

  await t.test('Add the numbers: a wrong entry keeps the text and sends nothing; a double press sends once; the table is drawn again from the server', async () => {
    await click(page, fold(`${TWO}-yt`));
    await click(page, box(`${TWO}-yt`, 'shownInFeed'));
    await type(page, '12x');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("[aria-invalid=true]") !== null');
    assert.equal(await active(page), 'shownInFeed');
    assert.equal(await page.evalJs(`document.querySelector(${JSON.stringify(box(`${TWO}-yt`, 'shownInFeed'))}).value`), '12x');
    assert.deepEqual(writes(), []);
    assert.ok((await body(page)).includes('Digits only, for example 2400'));
    await shot('results-compare-error-1440');
    await fill(page, `${TWO}-yt`, 'shownInFeed', '900');
    await page.evalJs(`(() => { const b = document.querySelector('form[data-post="${TWO}-yt"] [type=submit]'); b.click(); b.click(); })()`);
    await page.wait('document.querySelector("#res-compare-notice") !== null');
    assert.equal(await active(page), 'res-compare-notice');
    assert.ok((await body(page)).includes(S.add.saved) && (await body(page)).includes('900') && (await body(page)).includes(S.typed));
    assert.deepEqual(writes(), [['POST', `/api/analytics/compare/${TWO}-yt/numbers`, { hours: 24, values: { shownInFeed: 900 } }]]);
    assert.deepEqual((await db("SELECT value, source FROM metric_observations WHERE post_id = ? AND metric = 'shownInFeed' AND source = 'manual_form'", `${TWO}-yt`)).map(r => ({ ...r })), [{ value: 900, source: 'manual_form' }]);
  });

  await t.test('a past check-in asks for the age of the post; a wrong age is told next to the box; then it saves', async () => {
    await click(page, fold(`${ONE}-yt`));
    await click(page, box(`${ONE}-yt`, 'stayedPct'));
    await type(page, '40%');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("[aria-invalid=true]") !== null');
    assert.equal(await active(page), 'readingAgeHours');
    assert.ok((await body(page)).includes(S.add.ageNeeded));
    await fill(page, `${ONE}-yt`, 'readingAgeHours', '60');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("#res-compare-body").innerText.includes("must be from 15.6 to 32.4")');
    assert.equal(writes().length, 1, 'still only the first save');
    await fill(page, `${ONE}-yt`, 'readingAgeHours', '26');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("#res-compare-body").innerText.includes("40%")');
    assert.equal(writes().length, 2);
    assert.deepEqual(writes()[1][2], { hours: 24, readingAgeHours: 26, values: { stayedPct: 40 } });
    const text = await body(page);
    assert.ok(text.includes('40%') && text.includes(fmt(S.readAt, { age: fmt(S.ageHours, { n: 26 }) })), text);
  });

  for (const width of [1440, 1280, 390]) {
    await t.test(`layout at ${width}: no sideways scroll, 44 px targets, no inline style`, async () => {
      await pickAndCompare(page, width);
      if (await page.evalJs(`document.querySelector(${JSON.stringify(fold(`${TWO}-yt`))}) !== null`)) await click(page, fold(`${TWO}-yt`));
      await noScroll(page, width);
      const small = await page.evalJs(`[...document.querySelectorAll('#res-compare button, #res-compare input, #res-compare summary')].filter(e => e.checkVisibility())
        .map(e => { const r = e.getBoundingClientRect(); return [e.name || e.textContent.trim().slice(0, 20), r.width, r.height]; }).filter(([, w, h]) => w < 44 || h < 44)`);
      assert.deepEqual(small, []);
      assert.equal(await page.evalJs('document.querySelectorAll("#res-compare [style]").length'), 0);
      await shot(`results-compare-${width}`);
      await page.guards(width);
    });
  }
});
