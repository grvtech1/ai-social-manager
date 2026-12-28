// His heard words, spelled right, in a real browser (?ui=3): the walk through what he should listen to with the keyboard alone at his window
// (1280 x 580), one word put back, one changed in every place, saved, and the Script page and the captions say the same. The same lists on a wide
// screen and with a finger on a phone. Made-up words and a made-up film only.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-words-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { openDatabase } from '../src/db/database.js';
import { learnWords } from '../src/content/word-fixes.js';
import { createRecording } from '../src/content/recording-start.js';
import { settingsFor } from './helpers.js';
import { HERE, addFile, hearJob, offlineModel } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';
import { LINES, TITLE } from './words-walk-fixture.js';
import { startKit, skip as noBrowser, click, count, sleep, textOf, type } from './v5-ui3-browser-kit.mjs';

const WORDS = take('t', LINES).words;
const TWO = take('t', ['phir unhon nahi bataya ki paise lagenge', ...LINES.slice(4)]).words;
const LENGTH = Math.ceil(WORDS.at(-1).end + 1);
const film = (file) => ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0xB7A88F:s=540x960:r=30:d=${LENGTH}`, '-f', 'lavfi', '-i', `sine=frequency=180:sample_rate=48000:d=${LENGTH}`,
  '-vf', 'drawbox=x=0:y=720:w=540:h=240:color=0x8A6B49:t=fill,drawbox=x=184:y=540:w=172:h=184:color=0xA5553A:t=fill', '-af', 'volume=0.05', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '15',
  '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', String(LENGTH), '-movflags', '+faststart', file]);

async function prepare(db) {
  const settings = settingsFor(db, HERE);
  offlineModel();
  const made = path.join(paths.data, 'film.mp4');
  await film(made);
  const video = async (words = WORDS) => {
    const v = { db, settings, contentId: createRecording(db, settings, { title: TITLE, language: 'hinglish', firstEdit: 'all' }).contentId };
    fs.copyFileSync(made, path.join(paths.uploads, `${addFile(v, 'shop.mp4', { takeLook: { seconds: LENGTH } })}.mp4`));
    await hearJob(v, { 'shop.mp4': words }, { measure: async () => ({ seconds: 0, stretches: [] }), hearAgain: async () => null });
    return v.contentId;
  };
  return { window: await video(), wide: await video(), phone: await video(), two: await video(TWO) };
}

test('his heard words, spelled right', { skip: noBrowser || (!locateFfmpeg() && 'no ffmpeg'), timeout: 420_000 }, async (t) => {
  const { seed, page } = await startKit(t, { prepare });
  const js = page.evalJs;
  const flat = async (selector) => (await textOf(page, selector)).replace(/\s+/g, ' ').trim();
  const at = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await sleep(400);
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  };
  const enter = () => page.key('Enter', 'Enter', 13);
  const tab = (back = false) => page.key('Tab', 'Tab', 9, back);
  const saved = () => page.wait('!document.querySelector("#e-top")?.innerText.includes("Saving")');
  const step = (n) => page.wait(`document.querySelector("#e-wd-title")?.textContent.startsWith(${JSON.stringify(`Word ${n} of`)}) && document.activeElement?.id === "e-wd-text"`);
  const chosen = () => js('(() => { const f = document.querySelector("#e-wd-text"); return f.value.slice(f.selectionStart, f.selectionEnd); })()');
  const editor = (id) => js(`fetch("/api/content/${id}/editor").then((r) => r.json()).then((r) => r.data)`);
  const open = async (id) => { await page.go(`#/edit/${id}`, 'document.querySelector("#e-words .wd-line") && document.querySelector(".tx .ln")'); await saved(); };
  const guarded = async (width) => { await page.guards(width); };

  await t.test('his window, the keyboard alone: five words checked, one put back, one changed in every place, saved everywhere', async () => {
    const id = seed.window;
    await at(1280, 580);
    await open(id);
    assert.equal(await flat('#e-words'), '1 word corrected 8 words to check');
    const top = await js('document.querySelector(".tx .ln .w").getBoundingClientRect().top');
    assert.ok(top <= 300, `his first words stay high in the window: ${top}`);
    assert.equal(await count(page, '.tx .w.ask'), 8, 'dots under the words in doubt');
    await shot('window-1-line');
    await click(page, '[data-cs="open:captions"]');
    await page.wait('document.querySelector("#e-cs h2")?.getBoundingClientRect().height > 0');
    await sleep(600);
    assert.ok(Math.abs(await js('document.querySelector(".tx .ln .w").getBoundingClientRect().top + scrollY') - top) <= 1, 'beside a panel his words stay where they are');
    await shot('window-1-panel');
    await click(page, '[data-cs="open:captions"]');
    await page.wait('document.querySelector("#e-words .wd-line").getBoundingClientRect().height > 0');
    await js('scrollTo(0, 0)');

    await js('document.querySelector("[data-words=fixed]").focus()');
    await enter();
    await page.wait('document.querySelector(".wd-list")');
    assert.match(await flat('.wd-list'), /krta is now ?→ karta Hear it Put back/);
    await shot('window-2-corrected');
    for (let i = 0; i < 3; i += 1) await tab();
    assert.equal(await js('document.activeElement.dataset.words'), 'back:0');
    await enter();
    await page.wait('!document.querySelector(".wd-list")');
    await saved();
    assert.match((await editor(id)).captionLines.lines.find((l) => /krta/.test(l.text)).text, /ye krta hai/);

    assert.equal(await js('document.activeElement.dataset.words'), 'walk', 'the focus goes on to what is left');
    await enter();
    await step(1);
    assert.equal(await chosen(), 'nimbora', 'the word is chosen in its sentence');
    await page.wait('document.querySelector("#e-video").currentTime > 0.4');
    await shot('window-3-walk');
    await type(page, 'Nimbura');
    assert.equal(await flat('[data-words=next]'), 'Save, next word');
    await enter();
    await step(2);
    assert.match(await flat('.wd-more'), /nimbora is Nimbura now\. ?Change it in 3 more places Leave them/);
    await shot('window-4-more');
    for (let i = 0; i < 2; i += 1) await tab(true);
    assert.equal(await js('document.activeElement.dataset.words'), 'more');
    await enter();
    await page.wait('!document.querySelector(".wd-more")');
    await step(2);
    assert.equal(await chosen(), 'nahi');
    await shot('window-5-turns');
    const was = await js('document.querySelector("#e-video").currentTime');
    await sleep(1200);
    await tab(); // plays it again: the focus stays
    assert.equal(await js('document.activeElement.id'), 'e-wd-text');
    await page.wait(`document.querySelector("#e-video").currentTime < ${was} + 1.4 && !document.querySelector("#e-video").paused`);
    await page.key('ArrowDown', 'ArrowDown', 40);
    assert.match(await js('document.querySelector("#e-wd-text").value'), /^raju ne dost ko/);
    await enter();
    await step(3);
    assert.equal(await chosen(), 'zentari');
    await enter(); // it is right
    await step(4);
    assert.equal(await chosen(), 'velkari');
    await type(page, 'Velkary');
    await enter();
    await step(5);
    assert.equal(await chosen(), 'morkand');
    await enter();
    await page.wait('document.querySelector("#e-wd-done")');
    assert.equal(await flat('#e-words'), 'Your words are checked.');
    assert.equal(await count(page, '.tx .w.ask'), 0);
    await saved();
    await shot('window-6-checked');
    await guarded(1280);

    const texts = (await editor(id)).captionLines.lines.map((l) => l.text).join(' ');
    assert.equal(texts.match(/Nimbura/g).length, 4, 'one word, right in every place');
    assert.doesNotMatch(texts, /nimbora|velkari/);
    await page.go('#/videos', 'document.querySelector(".edit-page") === null');
    await page.go(`#/edit/${id}`, 'document.querySelector(".tx .ln")');
    assert.equal(await flat('#e-words'), '', 'nothing to ask: no line');
    await shot('window-0-nothing-to-ask');
    await js('document.querySelector("#e-next").focus()');
    await enter();
    await page.wait('location.hash.startsWith("#/review/")');
    // The Script page sends a recording to Edit: the words shown there are the script. The saved script itself says the same.
    await page.go(`#/script/${id}`, '/starts from your recording/.test(document.querySelector("#view").innerText)');
    const saves = (await editor(id)).project.package;
    const script = saves.scenes.map((s) => s.narration).join(' ');
    assert.equal(script.match(/Nimbura/g).length, 4);
    assert.doesNotMatch(script, /nimbora|velkari/i, 'the script says the same');
    assert.match(script, /raju ne dost/i);

    await page.go(`#/edit/${id}`, 'document.querySelector(".tx .ln")');
    const after = await editor(id);
    assert.deepEqual([after.captionLines.lines.filter((l) => l.mark !== undefined).length, after.heardWords.changed.length, after.heardWords.checks.length], [0, 0, 0], 'nothing is left to say, and nothing is asked again');
    assert.match(await flat('.tx'), /Nimbura app/);
    await page.go('#/settings/brand', 'document.querySelector("#word-fixes .checks li")');
    assert.match(await flat('#word-fixes'), /velkari is written Velkary Remove nimbora is written Nimbura Remove/);
    await js('document.querySelector("#word-fixes").scrollIntoView({ block: "center" })');
    assert.equal(await js('document.querySelector("#word-fixes > .acc-msg").offsetHeight'), 0, 'no empty box under the list');
    await shot('window-7-settings');
    await js('document.querySelector("#word-fixes [data-wordfix]").focus()');
    await enter();
    await page.wait('document.querySelectorAll("#word-fixes .checks li").length === 1');
    assert.match(await flat('#word-fixes'), /Removed\. The app writes velkari as it hears it again\./);
    await guarded(1280);
  });

  await t.test('a wide screen: Esc leaves the walk, one Undo takes back a change in several places', async () => {
    const id = seed.wide;
    await at(1440, 900);
    await open(id);
    await shot('wide-1-line');
    await click(page, '[data-words=fixed]');
    await page.wait('document.querySelector(".wd-list")');
    await shot('wide-2-corrected');
    await click(page, '[data-words=close]');
    await click(page, '[data-words=walk]');
    await step(1);
    await shot('wide-3-walk');
    await page.key('Escape', 'Escape', 27);
    await page.wait('!document.querySelector("#e-wd-text")');
    assert.equal(await js('document.activeElement.dataset.words'), 'walk');
    await click(page, '.tx .ln [data-goline]');
    await page.wait('document.querySelector("#e-cap-text")');
    await js('(() => { const f = document.querySelector("#e-cap-text"); f.focus(); const at = f.value.indexOf("nimbora"); f.setSelectionRange(at, at + 7); })()');
    await type(page, 'Nimbura');
    await enter();
    await page.wait('document.querySelector(".estrip [data-words=more]")');
    await shot('wide-4-more');
    await click(page, '[data-words=more]');
    await page.wait('[...document.querySelectorAll(".tx .w")].filter((w) => w.textContent.startsWith("Nimbura")).length === 4');
    assert.equal(await count(page, '.capslip'), 0, 'a word spelled right needs no slip');
    await saved();
    await shot('wide-5-changed');
    await click(page, '[data-travel=undo]');
    await page.wait('[...document.querySelectorAll(".tx .w")].filter((w) => w.textContent.startsWith("Nimbura")).length === 1');
    await guarded(1440);
  });

  await t.test('a phone: the same with a finger', async () => {
    const id = seed.phone;
    await at(390, 844);
    await open(id);
    await shot('phone-1-line');
    const [row, tools, way] = await js('["#e-words .wd-line", ".edoc .tools", "#e-takes"].map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => [r.top, r.bottom, r.left, r.right])');
    assert.ok(row[0] >= tools[0] && row[1] <= tools[1] + 1 && row[2] >= way[3], `in the row of the way to his takes, beside it: ${row}; ${tools}; ${way}`);
    await click(page, '[data-words=fixed]');
    await page.wait('document.querySelector(".wd-list")');
    await shot('phone-2-corrected');
    await click(page, '[data-words=walk]');
    await step(1);
    await shot('phone-3-walk');
    const small = await js('[...document.querySelectorAll("#e-words button")].filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent)');
    assert.deepEqual(small, [], 'a finger needs 44 px');
    await click(page, '[data-words=next]');
    await page.wait('document.querySelector("#e-words [data-words^=offer]")');
    await shot('phone-4-turns');
    await click(page, '[data-words="offer:0"]');
    await step(3);
    await guarded(390);
  });

  await t.test('a word with two readings is asked with both, and Settings says what the app asks about', async () => {
    await at(1280, 580);
    await open(seed.two);
    await click(page, '[data-words=walk]');
    await step(1);
    assert.equal(await count(page, '#e-words [data-words^=offer]'), 2);
    const offers = await flat('#e-words');
    assert.ok(/unhone\b/.test(offers) && offers.includes('unhone nahi'), offers);
    await shot('window-8-two-readings');
    await guarded(1280);

    const db = openDatabase(paths.db);
    try {
      for (const [heard, right] of [['zentari', 'Zentary'], ['zentari', 'Zentura'], ['Rita', 'Ritu']]) learnWords(db, seed.two, { pairs: [{ heard, right }] });
    } finally { db.close(); }
    await page.go('#/settings/brand', 'document.querySelectorAll("#word-fixes .checks li").length >= 3');
    const list = await flat('#word-fixes');
    assert.match(list, /zentari is written Zentary\. You wrote it in two ways, so the app asks you\./);
    assert.match(list, /rita is written Ritu\. It may be another name, so the app asks you\./);
    await js('document.querySelector("#word-fixes").scrollIntoView({ block: "center" })');
    await shot('window-9-settings-two-ways');
    await guarded(1280);
  });
});
