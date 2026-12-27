// App v5 Calendar in a real browser, on synthetic data (a scratch database, never the live app): the week with its days as named buttons, arrow keys
// between days and weeks, an open day with one main action per plan, Edit and Choose a topic in the plan's own row, a ready video scheduled on Post with
// the day filled in, and "Fill empty days" / "Plan again" that show the days first and change nothing until the list is confirmed.
// Real-app notes: a question ignores a press within 500 ms of the one before (core/press-guard.js), so each press here waits 600 ms; page.writes()
// adds up over the whole file, so every check counts from a "before" value. "Make this video" is NOT pressed: it would start a script (an AI call).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea, seedIdeaTopics } from '../src/research/ideas.js';
import { generateCalendar } from '../src/planning/calendar.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const READY = 'document.querySelectorAll(".cal-day").length === 7';
const PRESS = 600; // longer than the press guard's 500 ms
const SIZES = [1280, 760, 390];
const iso = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10); // a day near today, whatever day it is

async function readyVideo(db, title) {
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'], postTimes: { youtube: '17:15' } } });
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item.id;
}

/** A picture for the eye check, only when ASM_SHOTS_DIR is set. */
const shot = async (page, name) => {
  if (!process.env.ASM_SHOTS_DIR) return;
  fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
  const image = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
};

test('Calendar: weeks, days, plans, scheduling from a day, and plan changes that show their days first', { skip, timeout: 420_000 }, async (t) => {
  ensureDataDirs();
  const db = openDatabase(`${paths.data}/app.db`);
  t.after(() => { try { db.close(); } catch { /* closed below */ } });
  for (const p of ['youtube', 'instagram']) saveAccount(db, p, { status: 'connected', scopes: [] });
  const ready = await readyVideo(db, 'Ready to post');
  const settings = settingsFor(db);
  seedIdeaTopics(db, settings);
  generateCalendar(db, settings, { days: 10 }); // ten planned days from tomorrow
  db.close();
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const server = await startW32Server(t);
  const page = await openBrowser(t, server);
  const js = page.evalJs;
  const press = async (selector) => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await sleep(PRESS); };

  // 1. The week at three sizes: seven day buttons with names, one in the tab order, no overflow, controls tall enough, visible focus.
  for (const width of SIZES) {
    await page.size(width);
    await page.go('#/calendar', READY);
    await page.guards(width);
    await shot(page, `calendar-${width}`);
    assert.equal(await js('document.querySelectorAll(".cal-day[tabindex=\\"0\\"]").length'), 1);
    assert.equal(await js('[...document.querySelectorAll(".cal-day")].every((b) => b.getAttribute("aria-label").length > 12)'), true, 'each day has a name');
    assert.equal(await js('document.querySelector(".cal-day[aria-current=date]") !== null'), true, 'today is marked');
    const small = await js('[...document.querySelectorAll(".cal-page button, .cal-page a.btn, .labels a")].filter((el) => el.getBoundingClientRect().height < 40).length');
    assert.equal(small, 0, `controls are at least 40 px at ${width}`);
    if (width === 390) assert.equal(await js('[...document.querySelectorAll(".cal-page button, .cal-page a.btn")].filter((el) => el.getBoundingClientRect().height < 44).length'), 0, '44 px on a phone');
    await js('document.querySelector(".cal-day[tabindex=\\"0\\"]").focus()');
    assert.notEqual(await js('getComputedStyle(document.activeElement).outlineStyle'), 'none', 'focus is visible');
  }
  assert.deepEqual(page.writes(), [], 'looking at the week writes nothing');

  // 2. Arrow keys move between days; the end of the week goes on to the next week; Page Up comes back.
  await page.size(1280);
  await page.go('#/calendar', READY);
  const first = await js('document.querySelector(".cal-day").dataset.day'); // today: this week begins with it
  await js('document.querySelector(".cal-day").focus()');
  await page.key('ArrowRight', 'ArrowRight', 39);
  assert.notEqual(await js('document.activeElement.dataset.day'), first);
  await js('document.querySelectorAll(".cal-day")[6].focus()');
  await page.key('ArrowRight', 'ArrowRight', 39);
  await page.wait('document.querySelector(".cal-day").dataset.day !== ' + JSON.stringify(first));
  assert.equal(await js('document.activeElement.classList.contains("cal-day")'), true, 'the focus is on a day of the new week');
  assert.match(await js('location.hash'), /^#\/calendar\?week=\d{4}-\d{2}-\d{2}/);
  await page.key('PageUp', 'PageUp', 33);
  await page.wait('document.querySelector(".cal-day").dataset.day === ' + JSON.stringify(first));

  // 3. Earlier / Later / This week buttons.
  await press('[data-go="next"]');
  await page.wait('document.querySelector(".cal-day").dataset.day !== ' + JSON.stringify(first));
  await press('[data-go="now"]');
  await page.wait('document.querySelector(".cal-day").dataset.day === ' + JSON.stringify(first));
  assert.equal(await js('document.querySelector("[data-go=now]").getAttribute("aria-current")'), 'date');

  // 4. A day with a plan (the plan starts tomorrow and runs ten days): Enter opens it; the heading takes the focus; the plan has ONE main button and says what Make costs.
  await page.go('#/calendar?week=' + iso(3), READY);
  // A news slot gets its topic a day before, so it has no Make button yet: on some weekdays it is the first planned day of the week.
  const planned = await js('[...document.querySelectorAll(".cal-day")].find((b) => b.textContent.includes("In the plan") && !b.textContent.includes("news slot"))?.dataset.day ?? ""');
  assert.ok(planned, 'a day with a plan and its topic is in this week');
  await js(`document.querySelector('[data-day="${planned}"]').focus()`);
  await page.key('Enter', 'Enter', 13);
  await page.wait('document.getElementById("cal-day-h") !== null');
  assert.equal(await js('document.activeElement.id'), 'cal-day-h');
  assert.equal(await js('document.querySelector(`[data-day="' + planned + '"]`).getAttribute("aria-expanded")'), 'true');
  assert.equal(await js('document.querySelectorAll(".cal-item .btn.k").length'), 1);
  assert.match(await js('document.querySelector(".cal-item").textContent'), /Settings shows which one is on/);
  await page.guards(1280);
  await shot(page, 'calendar-day-edit-1280');

  // 5. Edit: an empty title is refused in words and nothing is sent; a good title is saved with one write; the form closes.
  const before = page.writes().length;
  await press('[data-act="edit"]');
  assert.equal(await js('document.activeElement.id'), 'f-title');
  await js('document.getElementById("f-title").value = ""');
  await press('.cal-form button[type="submit"]');
  assert.match(await js('document.getElementById("f-title-err").textContent'), /Write a title/);
  assert.equal(await js('document.activeElement.id'), 'f-title');
  assert.equal(page.writes().length, before);
  await js('document.getElementById("f-title").value = "My own title"');
  await press('.cal-form button[type="submit"]');
  await page.wait('document.querySelector(".cal-form") === null');
  const saved = page.writes().slice(before);
  assert.equal(saved.length, 1);
  assert.match(saved[0][1], /\/api\/calendar\/slot_/);
  assert.equal(JSON.parse(saved[0][2]).title, 'My own title');
  assert.match(await js('document.querySelector(".cal-item").textContent'), /My own title/);

  // 6. A free day with a ready video: Schedule a video opens Post with that day filled in, and says it came from the Calendar. Nothing is written.
  await page.go('#/calendar?week=' + iso(28), READY); // four weeks on: nothing planned, every day free
  const free = await js('[...document.querySelectorAll(".cal-day")].find((b) => b.textContent.includes("Free"))?.dataset.day ?? ""');
  assert.ok(free, 'a free day is in this week');
  await js(`document.querySelector('[data-day="${free}"]').click()`);
  await page.wait('document.querySelector("a[href*=\\"from=calendar\\"]") !== null');
  const writesBefore = page.writes().length;
  await js('document.querySelector("a[href*=\\"from=calendar\\"]").click()');
  await page.wait('document.querySelector("#pick-date") !== null');
  assert.equal(await js('document.getElementById("pick-date").value'), free);
  assert.match(await js('document.querySelector(".from-home").textContent'), /the free day you pressed on the Calendar/);
  assert.equal(page.writes().length, writesBefore, 'opening Post posts nothing');

  // 7. Fill empty days: the list first (no write), the cost line, Cancel (no write); then confirm: one write with the days to leave alone.
  await page.go('#/calendar', READY);
  const w0 = page.writes().length;
  await press('[data-act="fill"]');
  await page.wait('document.querySelector(".cal-panel .cal-days") !== null || document.querySelector(".cal-panel") !== null');
  assert.match(await js('document.querySelector(".cal-panel").textContent'), /does not call an AI service and costs nothing/);
  assert.equal(await js('document.activeElement.id'), 'cal-change-h');
  assert.equal(page.writes().length, w0, 'showing the list writes nothing');
  const shown = await js('document.querySelectorAll(".cal-days li").length');
  await press('[data-act="cancel-change"]');
  assert.equal(await js('document.querySelector(".cal-panel")'), null);
  assert.equal(page.writes().length, w0, 'Cancel writes nothing');
  await press('[data-act="again"]');
  await page.wait('document.querySelector(".cal-days") !== null');
  assert.match(await js('document.querySelector(".cal-days").textContent'), /replaces/, 'Plan again names the plans it replaces');
  await press('[data-act="cancel-change"]');
  await press('[data-act="fill"]');
  await page.wait('document.querySelector("[data-act=confirm-change]") !== null');
  await shot(page, 'calendar-plan-list-1280');
  await press('[data-act="confirm-change"]');
  await page.wait('document.querySelector(".cal-panel .say")?.textContent.startsWith("Planned")');
  await shot(page, 'calendar-planned-1280');
  const sent = page.writes().slice(w0);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1], /\/api\/calendar\/generate$/);
  const body = JSON.parse(sent[0][2]);
  assert.equal(body.overwrite, false);
  assert.equal(body.days, 30);
  assert.ok(Array.isArray(body.skipDates));
  assert.equal(shown > 0, true);

  // 8. Home leads here with the label under the bar, and the bar leads back; never anything published.
  await page.go('#/home', 'document.querySelector(".labels a[href=\\"#/calendar\\"]") !== null');
  await press('.labels a[href="#/calendar"]');
  await page.wait(READY);
  await press('.top .home-link');
  await page.wait('location.hash === "#/home"');
  assert.equal(page.writes().filter(([, url]) => /publish|approve|cancel/.test(url)).length, 0);
  assert.ok(ready);
});
