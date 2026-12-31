// In a real browser, on a throw-away app: the quiet Check screen (small notes folded), "Set aside" and back on My videos
// with 62 old pieces in a short window and on a phone, and a script that was not written saying why with "Try again".
// Made-up titles; nothing is posted or approved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, answer, textOf, count, rectOf } from './v5-ui3-browser-kit.mjs';
import { createContentItem } from '../src/content/store.js';
import { ASIDE } from '../public/v5/strings/en.aside.js';

const WINDOWS = [{ width: 1280, height: 580 }, { width: 390, height: 844 }];
const WARNINGS = ['writing.human', 'title.keyword', 'hook.rehook'].map((id) => ({ id, group: 'Craft', label: '', status: 'warn', detail: 'Made up.', fix: null }));
const LONG_AGO = '2026-01-05T10:00:00.000Z';
const LONGER_AGO = '2026-01-01T10:00:00.000Z'; // the fillers: under the two pieces the test presses

async function prepare(db, seed) {
  const warned = seed.review.avatar.open;
  db.run('UPDATE qc_reports SET checks_json = ? WHERE content_id = ?', JSON.stringify(WARNINGS), warned);
  for (const n of [1, 2, 3]) {
    db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, 'v', 'h', 'approved', 'owner', ?, ?)",
      `apr_quiet${n}`, `cnt_earlier${n}`, JSON.stringify(['writing.human', 'title.keyword']), LONG_AGO);
  }
  const piece = (title, state, reason = null, when = LONG_AGO) => {
    const id = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', state }).id;
    db.run('UPDATE content_items SET state = ?, state_reason = ?, created_at = ?, updated_at = ? WHERE id = ?', state, reason, when, when, id);
    return id;
  };
  const old = piece('An old idea nobody touched', 'idea');
  const failed = piece('A script that did not get written', 'researched', 'Script not written: the free AI limit was used up. Press Try again.');
  for (let n = 1; n <= 60; n += 1) piece(`A made up idea number ${n}`, 'idea', null, LONGER_AGO);
  return { ids: { warned, old, failed } };
}

const windowOf = (page, { width, height }) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const focusName = (page) => page.evalJs('document.activeElement?.dataset?.focus ?? "body"');
const said = (page, words) => page.wait(`document.querySelector('#videos-said')?.textContent === ${JSON.stringify(words)}`);

/** The button stands inside the window with the page at its top, and it is what a press there would hit. */
async function inWindow(page, selector, height) {
  const at = await page.evalJs(`(() => { window.scrollTo(0, 0); const e = document.querySelector(${JSON.stringify(selector)}); const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { bottom: Math.round(r.bottom), top: Math.round(r.top), hit: !!hit && (hit === e || e.contains(hit)) }; })()`);
  assert.ok(at.top >= 0 && at.bottom <= height && at.hit, `${selector} is not on the first screen of ${height}: ${JSON.stringify(at)}`);
}

test('quiet Check, set aside and back with 62 old pieces, and the reason of a script that was not written', { skip, timeout: 600_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t, { prepare });
  const { ids } = seed;
  const oldButton = `[data-aside="${ids.old}"]`;
  const againButton = `[data-again="${ids.failed}"]`;

  for (const { width } of WINDOWS) {
    await page.size(width);
    await page.go(`#/review/${ids.warned}`, 'document.querySelector(".rv-small") !== null');
    assert.equal(await count(page, '.rv-problems li[data-check]'), 1, 'only what is new stands open');
    assert.equal(await textOf(page, '.rv-small summary'), '2 small notes, same as your last videos');
    assert.equal(await page.evalJs('document.querySelector(".rv-small").open'), false);
    await page.guards(width);
    await shot(`quiet-check-${width}`);
  }

  for (const size of WINDOWS) {
    const { width, height } = size;
    await windowOf(page, size);
    await page.go('#/videos?tab=drafts', `document.querySelector('${againButton}') !== null`);
    assert.equal(await textOf(page, '[data-old]'), 'Set aside 62 not touched for 30 days');
    await page.guards(width);
    await shot(`quiet-videos-${width}`);

    // "Try again" and "Set aside" side by side, under the row's main button
    const again = await rectOf(page, againButton);
    const aside = await rectOf(page, `[data-aside="${ids.failed}"]`);
    const main = await page.evalJs(`(() => { const r = document.querySelector('${againButton}').closest('.vc').querySelector('.vl').getBoundingClientRect(); return { bottom: r.bottom + window.scrollY }; })()`);
    const againTop = await page.evalJs(`document.querySelector('${againButton}').getBoundingClientRect().top + window.scrollY`);
    assert.ok(Math.abs((again.y + again.h / 2) - (aside.y + aside.h / 2)) <= 2, `one line: ${JSON.stringify({ again, aside })}`);
    assert.ok(againTop >= main.bottom - 1, 'under the main button');
    if (width <= 640) for (const b of [again, aside]) assert.ok(b.h >= 44, `a finger's height: ${b.h}`);
    const heights = await page.evalJs(`[...document.querySelectorAll('.vc:not(.vq)')].slice(0, 8).map((c) => [c.querySelector('.vname').textContent.slice(0, 18), Math.round(c.getBoundingClientRect().height)])`);
    t.diagnostic(`card heights at ${width}: ${JSON.stringify(heights)}`);

    // the list of 62 stands on the first screen with both of its answers
    await click(page, '[data-old]');
    await page.wait('document.querySelector(".vold-list") !== null');
    assert.equal(await count(page, '.vold-list li'), 62);
    await inWindow(page, '[data-old-yes]', height);
    await inWindow(page, '[data-old-no]', height);
    await page.guards(width);
    await shot(`quiet-old-list-${width}`);
    await answer(page, '[data-old-no]');
    assert.equal(await focusName(page), 'old');

    // one row: set aside, the keyboard stays in the list and the result is read out; then back
    await click(page, oldButton);
    await page.wait(`document.querySelector('${oldButton}') === null && document.querySelector('.vaside') !== null`);
    await said(page, ASIDE.done);
    const next = await focusName(page);
    assert.ok(next.startsWith('aside-') && next !== `aside-${ids.old}`, `focus after set aside: ${next}`);
    assert.equal(await textOf(page, '.vaside summary'), 'Set aside (1)');
    await click(page, '.vaside summary');
    await page.guards(width);
    await shot(`quiet-set-aside-${width}`);
    await click(page, `[data-bring="${ids.old}"]`);
    await page.wait(`document.querySelector('${oldButton}') !== null && document.querySelector('.vaside') === null`);
    await said(page, ASIDE.returned);
    assert.equal(await focusName(page), `aside-${ids.old}`);
  }

  // all of them at once, on the phone: the keyboard lands on the place that now holds them
  await click(page, '[data-old]');
  await page.wait('document.querySelector(".vold-list") !== null');
  await answer(page, '[data-old-yes]');
  await page.wait(`document.querySelector('.vold-list') === null && document.querySelector('.vaside') !== null`);
  await said(page, ASIDE.done);
  assert.equal(await textOf(page, '.vaside summary'), 'Set aside (62)');
  assert.equal(await focusName(page), 'away');
  await shot('quiet-all-aside-390');
});
