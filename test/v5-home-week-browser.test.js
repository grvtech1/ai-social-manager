// App v5 Home in a real browser: the week is on the first screen at 1440x900 without scrolling, a free day takes its date to Post, "Needs you"
// says the number of the Videos tab, and an empty Home has one place to start: the new video box in the card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locateBrowser } from '../src/media/cdp.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import { openBrowser } from './v5-cdp-page.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const HOME = 'document.querySelector(".hnow h1") !== null && document.querySelectorAll(".dy").length === 7';

async function video(db, title, ok) {
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'], postTimes: { youtube: '17:15' } } });
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  if (ok) await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item.id;
}

test('Home: one start when empty, the week on the first screen, a free day goes to Post with its date', { skip, timeout: 300_000 }, async (t) => {
  ensureDataDirs();
  const db = openDatabase(`${paths.data}/app.db`);
  t.after(() => { try { db.close(); } catch { /* closed below */ } });
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const server = await startW32Server(t);
  const page = await openBrowser(t, server);
  const js = page.evalJs;

  // 1. Empty: the box is under the card's words, and no other button starts a video. It keeps the words he types when the page is drawn again.
  await page.size(1440);
  await page.go('#/home', HOME);
  await page.wait('document.querySelector("#now-slot + #prompt-slot #topic") !== null');
  assert.equal(await js('document.querySelectorAll(".hnow button, .day #topic").length'), 0);
  assert.equal(await js('document.querySelectorAll("h1").length'), 1);
  for (const width of [660, 390, 320, 1440]) { await page.size(width); await page.guards(width); }
  await js('document.getElementById("topic").focus(); document.getElementById("topic").value = "Half a topic"');

  // 2. The first video appears: the box goes to the first row of the page with his words and his focus. Nothing else needs him, so there is no
  // pile beside the card: every width still fits, and on a phone the week's heading starts at the left (it once kept the room of the big print).
  const comeBack = () => js('window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange"))');
  for (const p of ['youtube', 'instagram']) saveAccount(db, p, { status: 'connected', scopes: [] });
  const ready = await video(db, 'Ready to post', true);
  await comeBack();
  // release 11: the date and the brief's link are one column, and the topic box stands right after it
  await page.wait('document.querySelector("#dcol + #prompt-slot") !== null && document.querySelector(".hnow > .hf") !== null', 60_000);
  assert.deepEqual(await js('[document.activeElement.id, document.getElementById("topic").value]'), ['topic', 'Half a topic']);
  assert.equal(await js('document.querySelector("#pile-slot").childElementCount'), 0);
  for (const width of [1181, 1000, 660, 390, 320, 1440]) {
    await page.size(width);
    await page.guards(width);
    if (width < 640) assert.equal(await js('getComputedStyle(document.querySelector(".wk .sec")).paddingLeft'), '0px', `the week's heading at ${width} px`);
  }

  // More videos: the pile, the lists.
  for (const n of [1, 2, 3, 4]) await video(db, `To check ${n}`, false);
  for (const n of [1, 2, 3]) createContentItem(db, { title: `Script ${n}`, series: 'ai-in-30', pillar: 'tutorial', state: 'scripted' });
  db.close();
  await comeBack();

  // 3. The first screen: the main button, the new video box and the whole week.
  await page.go('#/home', `${HOME} && document.querySelector("#after-slot .queue") !== null`);
  await js('document.fonts.ready.then(() => true)');
  const boxes = await js(`['.labels', '.day', '#prompt', '.hm .choose-make', '#comments-slot', '.hnow', '.hnow > .hf', '.hnow .nb', '#pile-slot', '#side-slot', '.week'].map((s) => { const e = document.querySelector(s); if (!e) return s + ' -'; const r = e.getBoundingClientRect(); return s + ' ' + Math.round(r.top) + '..' + Math.round(r.bottom); }).join(' | ')`);
  console.log('BOXES ' + boxes);
  for (const sel of ['.hnow .btn.y', '#prompt button', '.week']) {
    const bottom = await js(`Math.round(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().bottom)`);
    assert.ok(bottom <= 900, `${sel} ends at ${bottom}`);
  }

  // 4. The number of "Needs you" is the number of the tab its link opens.
  const said = Number((await js('document.querySelector("[data-focus=\\"all:needs\\"]").textContent')).match(/\d+/)[0]);
  assert.equal(said, 4);
  await js('document.querySelector("[data-focus=\\"all:needs\\"]").click()');
  await page.wait('document.querySelector(".vtab[aria-pressed=true]")?.dataset.tab === "needs"');
  assert.equal(await js('Number(document.querySelector(".vtab[aria-pressed=true] .n").textContent)'), said);

  // 5. A free day, from the keyboard, at both sizes: Post is on "Pick a time" with that day and his usual time, and says which day.
  for (const width of [1440, 390]) {
    await page.size(width);
    await page.go('#/home', `${HOME} && document.querySelectorAll("a.slot").length > 1`);
    await page.guards(width);
    const day = await js('(() => { const a = [...document.querySelectorAll("a.slot")].at(-1); a.focus(); return new URLSearchParams(a.hash.split("?")[1]).get("day"); })()');
    assert.notEqual(await js('getComputedStyle(document.activeElement).outlineStyle'), 'none');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("#pick-date") !== null');
    assert.equal(await js('document.getElementById("pb-when").hidden'), true, 'the day is chosen: the decision is one line with Change');
    assert.match(await js('document.getElementById("ph-when").textContent'), /5:15 pm/);
    assert.match(await js('location.hash'), new RegExp(`^#/post/${ready}\\?day=${day}$`));
    assert.deepEqual(await js('[document.querySelector("[data-when=pick]").getAttribute("aria-pressed"), document.getElementById("pick-date").value, document.getElementById("pick-time").value]'), ['true', day, '17:15']);
    assert.match(await js('document.querySelector(".from-home").textContent'), new RegExp(`day, ${Number(day.slice(8))} \\w+ is filled in`));
    assert.match(await js('document.getElementById("post-line").textContent'), /^Goes to .*, 5:15 pm\.$/);
    assert.equal(await js('document.getElementById("post-go").disabled'), false);
    await page.guards(width);
  }
  assert.deepEqual(page.writes(), [], 'a press on a free day plans nothing by itself');
});
