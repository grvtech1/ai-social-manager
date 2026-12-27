// Post, "Before it goes out", in a real browser on the seeded throw-away server (test/v5-ui3-browser-kit.mjs, job worker off, offline):
// open and change the slip with real clicks and keys at 1440 and 390 px, the question before an approved video loses its OK, the saved
// package in the database, leaving with changes, a stale tab, a posted video and a video whose AI labels must stay on. Synthetic data only.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-post-details-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves slip-<state>-<width>.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, startKit, click, answer, focused, intercept, errorJson, textOf, type } from './v5-ui3-browser-kit.mjs';
import { seedPostVideo } from './v5-post-seed.mjs';
import { addVersion, currentVersion } from '../src/content/store.js';
import { openDatabase } from '../src/db/database.js';
import { paths } from '../src/config.js';
import { WAIT_MS } from '../public/v5/core/press-guard.js';

const READY = 'document.querySelector("#p-bg-body .bg-head") !== null';
const TOGGLE = '#p-before [data-bg="toggle"]';
const SAVE = '#p-before [data-bg="save"]';
const q = JSON.stringify;
const rest = () => new Promise((r) => setTimeout(r, WAIT_MS + 100));
/** Into the field with the caret after its last letter: a click puts it wherever the pointer lands. */
const atEnd = (page, selector) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.setSelectionRange(e.value.length, e.value.length); })()`);

/** Two approved videos (one per width), one that is posted, and one with an AI presenter whose labels are on. */
async function prepare(db) {
  const wide = await seedPostVideo(db);
  const phone = await seedPostVideo(db);
  const posted = await seedPostVideo(db);
  db.run("UPDATE content_items SET state = 'published' WHERE id = ?", posted);
  const presenter = await seedPostVideo(db);
  const pkg = currentVersion(db, presenter).package;
  addVersion(db, presenter, {
    ...pkg,
    disclosures: { ...pkg.disclosures, syntheticPresenter: true, syntheticVoice: true, sponsorship: 'Northwind Tools' },
    platforms: {
      youtube: { ...pkg.platforms.youtube, containsSyntheticMedia: true, tags: ['ai agents', 'what is an ai agent', 'automation for small shops', 'ai', 'tools', 'productivity', 'how to', 'gemini'] },
      instagram: { ...pkg.platforms.instagram, isAiGenerated: true },
    },
  }, { createdBy: 'test' });
  return { wide, phone, posted, presenter };
}

/** Only what the window shows (the shooter of the kit takes the whole page): what he sees before any scrolling. */
async function firstScreen(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const image = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(image.data, 'base64'));
}

/** Every button, switch and field of the slip is at least the app's control size, and no text is under 12 px. */
async function sizes(page, width) {
  const small = await page.evalJs(`[...document.querySelectorAll('#p-before :is(button, input, select)')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < ${width < 600 ? 44 : 40} - 0.5).map((e) => e.outerHTML.slice(0, 90) + ' ' + e.getBoundingClientRect().height)`);
  assert.deepEqual(small, [], 'control sizes');
  const tiny = await page.evalJs(`[...document.querySelectorAll('#p-before *')].filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.outerHTML.slice(0, 90))`);
  assert.deepEqual(tiny, [], 'text sizes');
}

test('Post: the Before it goes out slip in a real browser', { skip, timeout: 420_000 }, async (t) => {
  const { seed, page, shot, db } = await startKit(t, { prepare });
  const open = async (id, width) => { await page.size(width); await page.go(`#/post/${id}`, READY); };
  const slip = () => textOf(page, '#p-before');
  const show = async () => { await page.evalJs('document.querySelector("#p-before").scrollIntoView({ block: "start" })'); };
  const latest = (id) => JSON.parse(db('SELECT package_json FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', id)[0].package_json);

  for (const [width, id] of [[1440, seed.wide], [390, seed.phone]]) {
    await t.test(`${width}: closed it is one look; open, each thing is changed where it is read`, async () => {
      await open(id, width);
      await page.guards(width);
      assert.match(await slip(), /Before it goes out[\s\S]*YouTube: \d+ tags?, not marked as altered\.[\s\S]*Instagram: marked[\s\S]*No paid partnership\./); // Facebook is not connected: the video does not go there, so it is not named
      assert.equal(await page.evalJs('document.querySelector("#bg-more") === null'), true);
      await firstScreen(page, `slip-first-screen-${width}`);
      await show();
      await shot(`slip-closed-${width}`);

      // A change waiting in the slip holds the post button, and says why beside it; Undo gives it back.
      await click(page, TOGGLE);
      await click(page, '#p-before [data-bg="yt"]');
      assert.equal(await page.evalJs('document.querySelector("#post-go").disabled'), true);
      assert.match(await textOf(page, '#p-go'), /Save or undo your changes in "Before it goes out" first\./);
      await rest();
      await click(page, '#p-before [data-bg="undo"]');
      assert.equal(await page.evalJs('document.querySelector("#post-go").disabled'), false);
      await click(page, TOGGLE);
      await rest();

      // Scheduled first, the everyday press: the question below then has waiting posts to name.
      await click(page, '#post-go');
      await page.wait('document.querySelector("#post-done")?.textContent.startsWith("Scheduled")');
      await rest();
      await click(page, TOGGLE);
      await page.wait('document.querySelector("#bg-more") !== null');
      assert.equal(await focused(page), 'button[data-bg=toggle]');
      await sizes(page, width);
      await page.guards(width);
      await shot(`slip-open-${width}`);
    });

    await t.test(`${width}: tags by keyboard and by paste-like typing, a double refused, the switches and the partner`, async () => {
      const before = latest(id).platforms.youtube.tags;
      await click(page, '#bg-tag');
      await type(page, 'laptop tips');
      await page.key('Enter', 'Enter', 13);
      assert.equal(await page.evalJs('document.querySelector("#bg-tag").value'), '');
      assert.match(await textOf(page, '#bg-tag-list'), /laptop tips/);
      await type(page, 'Laptop Tips,');
      assert.match(await textOf(page, '#bg-tag-say'), /"Laptop Tips" is already there\./);
      await type(page, 'keyboard shortcuts for windows,');
      await page.key('Backspace', 'Backspace', 8);
      assert.doesNotMatch(await textOf(page, '#bg-tag-list'), /keyboard shortcuts/);
      assert.equal(await focused(page), 'input#bg-tag[data-field=tagText]');
      await click(page, '#p-before [data-bg="untag"][data-i="0"]');
      await rest();
      await click(page, '#p-before [data-bg="yt"]');
      await rest();
      await click(page, '#p-before [data-bg="paid"]');
      assert.equal(await focused(page), 'input#bg-partner[data-field=partner]');
      await type(page, 'Northwind Tools');
      assert.match(await textOf(page, '#bg-paid-see'), /The line is not in the captions yet\. Saving adds it\./);
      assert.match(await slip(), /Changes are not saved yet\./);
      assert.equal(latest(id).platforms.youtube.tags.length, before.length, 'nothing is saved while he types');
      await sizes(page, width);
      await page.guards(width);
      await shot(`slip-changed-${width}`);
    });

    await t.test(`${width}: an approved video is asked first; yes saves once and the database has exactly his changes`, async () => {
      const old = latest(id);
      await rest();
      await click(page, SAVE);
      await page.wait('document.querySelector("#p-before .confirm") !== null');
      assert.match(await slip(), /Saving this needs a new OK[\s\S]*Your OK is taken back[\s\S]*The waiting posts are cancelled: Instagram and YouTube\./);
      await page.evalJs('document.querySelector("#p-before .confirm").scrollIntoView({ block: "center" })');
      await shot(`slip-ask-${width}`);
      await page.key('Escape', 'Escape', 27);
      await page.wait('document.querySelector("#p-before .confirm") === null');
      assert.equal(latest(id).platforms.youtube.containsSyntheticMedia, false);
      await rest();
      await click(page, SAVE);
      await answer(page, '#p-before [data-bg="confirm"]');
      await page.wait('document.querySelector("#p-bg-say")?.textContent.startsWith("Saved.")');
      const now = latest(id);
      assert.equal(now.platforms.youtube.containsSyntheticMedia, true);
      assert.equal(now.platforms.youtube.tags.at(-1), 'laptop tips');
      assert.equal(now.disclosures.sponsorship, 'Northwind Tools');
      assert.match(now.platforms.instagram.caption, /Paid partnership: Northwind Tools/);
      assert.match(now.platforms.youtube.description, /Paid partnership: Northwind Tools/);
      assert.equal(now.cover.text, old.cover.text);
      assert.deepEqual(db("SELECT state FROM posts WHERE content_id = ? GROUP BY state", id).map((r) => r.state), ['cancelled']);
      assert.equal(db("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND revoked_at IS NULL", id)[0].n, 0);
      assert.match(await slip(), /YouTube: \d+ tags?, marked as altered\.[\s\S]*Paid partnership with Northwind Tools: switch on the paid label yourself\./);
      await page.guards(width);
      await show();
      await shot(`slip-saved-${width}`);
    });

    await t.test(`${width}: leaving with changes asks; keep editing stays, leave loses them`, async () => {
      await open(id, width);
      await click(page, TOGGLE);
      await atEnd(page, '#bg-cover');
      await type(page, ' today');
      await rest();
      await click(page, '.ptop .back');
      await page.wait('document.querySelector("#p-before .confirm") !== null');
      assert.match(await slip(), /Leave without saving\?/);
      await shot(`slip-leave-${width}`);
      await answer(page, '#p-before [data-bg="leave-cancel"]');
      assert.equal(await page.evalJs('location.hash'), `#/post/${id}`);
      assert.match(await page.evalJs('document.querySelector("#bg-cover").value'), / today$/);
      await rest();
      await click(page, '.ptop .back');
      await answer(page, '#p-before [data-bg="leave-go"]');
      await page.wait('location.hash === "#/videos"');
      assert.doesNotMatch(latest(id).cover.text, / today$/);
    });
  }

  await t.test('a stale tab: the message, Reload, the typed words are still there, and a newer value is a choice', async () => {
    await open(seed.wide, 1440);
    await click(page, TOGGLE);
    await atEnd(page, '#bg-ctaText');
    await type(page, ' today');
    const net = await intercept(page, '*/package', () => errorJson(409, 'version_stale', 'This video changed since you opened it.'));
    await rest();
    await click(page, SAVE);
    await page.wait('document.querySelector("#p-before [data-bg=reload]") !== null');
    assert.match(await slip(), /This video changed since you opened it\. Reload to see the latest version\./);
    await page.evalJs('document.querySelector("#p-before .bg-foot").scrollIntoView({ block: "center" })');
    await shot('slip-stale-1440');
    await net.off();
    const other = openDatabase(paths.db); // someone else changes the same line meanwhile
    try {
      const pkg = currentVersion(other, seed.wide).package;
      addVersion(other, seed.wide, { ...pkg, cta: { ...pkg.cta, text: 'Follow for the next one' } }, { createdBy: 'test' });
    } finally { other.close(); }
    await rest();
    await click(page, '#p-before [data-bg="reload"]');
    await page.wait(`document.querySelector("#p-before .bg-other") !== null && document.querySelector("#bg-ctaText")?.value.endsWith(" today")`);
    assert.match(await slip(), /Last line\s+Saved now: "Follow for the next one"\s+Yours: ".* today"/);
    assert.equal(await page.evalJs(`document.querySelector(${q(SAVE)}).disabled`), true);
    await sizes(page, 1440);
    await page.evalJs('document.querySelector("#p-before .bg-other").scrollIntoView({ block: "center" })');
    await shot('slip-choice-1440');
    await page.size(390);
    await page.guards(390);
    await sizes(page, 390);
    assert.match(await textOf(page, '.pplan'), /Where[\s\S]*When[\s\S]*Cover[\s\S]*Caption/, 'the four rows keep their words on a phone');
    await rest(); // painted before the picture
    await page.evalJs('document.querySelector("#p-before .bg-other").scrollIntoView({ block: "center" })');
    await shot('slip-choice-390');
    await rest();
    await click(page, '#p-before [data-bg="keep-mine"]');
    assert.equal(await page.evalJs('document.querySelector("#p-before .bg-other") === null'), true);
    assert.equal(await page.evalJs(`document.querySelector(${q(SAVE)}).disabled`), false);
    await rest();
    await click(page, '#p-before [data-bg="undo"]'); // a page left with changes would ask the browser before the next one opens
  });

  await t.test('keyboard only: the toggle opens with Enter, a switch turns with Space', async () => {
    await open(seed.wide, 1280);
    await page.evalJs(`document.querySelector(${q(TOGGLE)}).focus()`);
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.querySelector("#bg-more") !== null');
    assert.equal(await page.evalJs(`document.querySelector(${q(TOGGLE)}).getAttribute("aria-expanded")`), 'true');
    await page.key('Tab', 'Tab', 9);
    assert.equal(await focused(page), 'button[data-bg=yt]');
    const was = await page.evalJs('document.activeElement.getAttribute("aria-checked")');
    await page.key(' ', 'Space', 32);
    await page.wait(`document.activeElement?.getAttribute("aria-checked") !== ${q(was)}`);
    await page.guards(1280);
    await show();
    await shot('slip-open-1280');
    await rest();
    await click(page, '#p-before [data-bg="undo"]'); // nothing left unsaved for the next page to be asked about
  });

  for (const width of [1440, 390]) {
    await t.test(`${width}: a posted video is read only and says why`, async () => {
      await open(seed.posted, width);
      await click(page, TOGGLE);
      assert.match(await slip(), /This video is already posted, so these can no longer change it\./);
      assert.equal(await page.evalJs('document.querySelectorAll("#p-before :is(input, select, [role=switch], [data-bg=save], [data-bg=untag])").length'), 0);
      await page.guards(width);
      await show();
      await shot(`slip-posted-${width}`);
    });

    await t.test(`${width}: an AI presenter's labels stay on, many tags wrap, a partner without the line is said`, async () => {
      await open(seed.presenter, width);
      await click(page, TOGGLE);
      assert.equal(await page.evalJs('document.querySelectorAll("#p-before [data-bg=yt], #p-before [data-bg=meta]").length'), 0);
      assert.match(await slip(), /On, and it stays on: this video has an AI voice and an AI presenter\./);
      assert.match(await slip(), /The caption does not say it is a paid partnership yet\./);
      await sizes(page, width);
      await page.guards(width);
      await show();
      await shot(`slip-forced-${width}`);
    });
  }
});
