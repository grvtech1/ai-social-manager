// Cutting at his pace in a real browser, at his window (1280 x 580): six sentences and three words with the mouse and with the keys alone, every refusal
// where he pressed, the question before something of his goes along, the caption field beside an open panel, and a marker line that asks for its web page.
// The server, the cuts and the picture of the page are the real ones on a throw-away folder; the recording and the page are drawn here, no site is opened.
// What is measured is where things stand and what the mouse hits. Pictures only with ASM_SHOTS_DIR.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-edit-cut-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { newId, nowIso } from '../src/core/util.js';
import { openDatabase } from '../src/db/database.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { capturePage } from '../src/media/page-capture.js';
import { wordsOf } from './editor-ai-pass-helpers.js';
import { presenterTake } from './over-words-media.js';
import { click, errorJson, focused, intercept, okJson, skip as noBrowser, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: a job that a save causes stays queued

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SIZES = { window: [1280, 580], desk: [1440, 900], phone: [390, 844] };
const TALK = ['Every spring I plan my small garden on one page.', 'This page shows each bed and what grows in it.', 'The list on my wall says what to sow this week.', 'Then I only wait and the first leaves come up.',
  'Peas go in first because they like it cold.', 'Carrots want loose soil and a lot of patience.', 'I water early so the leaves are dry by noon.', 'A small notebook keeps the date of every bed.',
  'When the beans climb I put in taller poles.', 'By June the whole fence is green.', 'In the end it needs ten minutes a day.', 'And then I start the page for autumn.'];
const WORDS = wordsOf(TALK.map((s) => [s, 0.5]));
const firstWord = (k) => TALK.slice(0, k).join(' ').split(' ').filter(Boolean).length;
const lastWord = (k) => firstWord(k + 1) - 1;

const ADDRESS = 'https://garden.example/seeds';
const MARKED = 'keeps water out until the warm rain';
const ARTICLE = `<!doctype html><meta charset="utf-8"><title>How seeds wait</title><body style="margin:0;background:#fbf9f2;color:#111;font:22px/1.5 Georgia,serif">
<div style="width:760px;margin:0 auto;padding:40px 0"><h1>How seeds wait</h1><p>A seed coat ${MARKED} of spring arrives. Then the first root goes down and the green shoot follows it.</p>
${'<p>Gardeners in this made-up town write the date of every bed in a small notebook, and read it again next year.</p>'.repeat(9)}</div>`;

/** Seven videos of the same made-up recording (each part of the test has its own), and the picture of a made-up page for the last of them. */
async function prepare(db) {
  const seconds = Math.ceil(WORDS.at(-1).end + 1);
  const take = await presenterTake(path.join(paths.media, 'garden-talk.mp4'), seconds);
  const video = (title) => {
    const { contentId } = createRecording(db, getSettings(db), { title, language: 'en' });
    const meta = { takeLook: { seconds }, transcript: { source: 'made up', method: 'asr', clock: 'file', words: WORDS.map((w) => ({ ...w })) } };
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
      newId('ast'), take, contentId, nowIso(), JSON.stringify(meta));
    startRecordingEdit(db, contentId);
    return contentId;
  };
  const ids = { mouse: video('My garden on one page'), keys: video('Ten minutes a day'), wide: video('Carrots want loose soil'), refused: video('What to sow this week'), asked: video('The first leaves'), caption: video('Peas like it cold'), marker: video('The page for autumn') };
  const source = path.join(paths.data, 'made-up-article.html');
  fs.writeFileSync(source, ARTICLE);
  const page = 'ast_seedpage';
  const file = path.join(paths.uploads, 'pages', `${page}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const shot = await capturePage({ url: pathToFileURL(source).href, out: file, height: 1100, verifyUrl: async () => {}, allowFile: true });
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, privacy_checked, content_id, created_at, meta_json) VALUES (?, 'page_still', ?, 'garden.example (2026-12-03).png', 'web_capture', 'quoted', 0, ?, ?, ?)",
    page, file, ids.marker, nowIso(), JSON.stringify({ ...shot.meta, url: ADDRESS, finalUrl: ADDRESS }));
  return { ids, page };
}

test('cutting at his pace', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs, wait, key } = page;
  const { ids } = seed;
  const q = JSON.stringify;
  let size = SIZES.window;
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await sleep(350); // after a jump the page is painted in parts
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(dir, `${name}-${size[0]}.png`), Buffer.from(image.data, 'base64'));
  };
  const open = async (id, now = SIZES.window) => {
    // the server has his last change before the page has its answer: until then the browser would ask before it leaves, and wait for ever
    await page.wait("window.dispatchEvent(new Event('beforeunload', { cancelable: true }))");
    size = now;
    const [width, height] = now;
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await page.go(`#/edit/${id}`, `document.querySelector('.tx .w') !== null && document.querySelector('#e-video')?.readyState >= 1`);
    await still();
  };
  /** Nothing has moved for a third of a second. */
  const still = async () => {
    const where = () => evalJs(`JSON.stringify([scrollY, document.documentElement.scrollHeight, ...['.fxp', '.estrip', '.capline', '.tx .ln:last-child'].map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [r.top, r.height] : 0; })])`);
    let was = await where();
    for (let same = 0, i = 0; same < 6 && i < 200; i += 1) { await sleep(55); const now = await where(); same = now === was ? same + 1 : 0; was = now; }
  };
  /** Its box, and whether the mouse would hit it (or a part of it) in its middle and near its lower edge: what lies under a bar is not seen. */
  const box = (selector) => evalJs(`(() => { const e = document.querySelector(${q(selector)}); const r = e?.getBoundingClientRect(); if (!r?.width) return null; const on = (y) => { const hit = document.elementFromPoint(r.left + r.width / 2, y); return Boolean(hit) && (e.contains(hit) || hit.contains(e)); }; return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), seen: on(r.top + r.height / 2) && on(r.bottom - 3) }; })()`);
  const inside = async (selector, what = selector) => {
    const b = await box(selector);
    assert.ok(b && b.top >= 0 && b.bottom <= size[1] && b.left >= 0 && b.right <= size[0] && b.seen, `${what} stands inside the window of ${size.join(' x ')}: ${q(b)}`);
    return b;
  };
  const flat = async (selector) => (await textOf(page, selector)).replace(/\s+/g, ' ').trim();
  const w = (i) => `.tx [data-w="${i}"]`;
  const bar = '.estrip .esel';
  const black = '.estrip [data-sel="apply"]';

  // ---- what the server holds ----
  const plan = (id) => { const db = openDatabase(paths.db); try { return getEditorDraft(db, id).project.package.takePlan; } finally { db.close(); } };
  const out = (id) => plan(id).lines.map((l, k) => (l.status === 'kept' ? null : k)).filter((k) => k !== null);
  const cutWords = (id) => (plan(id).wordCuts ?? []).flatMap((c) => c.ranges.map((r) => [r.firstWord, r.lastWord]));
  const until = async (what, fn) => { for (let i = 0; i < 150; i += 1) { if (fn()) return; await sleep(100); } assert.fail(`never: ${what}`); };
  const holds = (id, lines, ranges, what) => until(what, () => q([out(id), cutWords(id)]) === q([lines, ranges]));

  // ---- his hand: every press is counted, and nothing is scrolled for him ----
  let presses = 0;
  const mouse = (kind, at, more = {}) => page.send('Input.dispatchMouseEvent', { type: kind, x: at.x, y: at.y, button: 'left', buttons: kind === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more });
  const middle = async (i) => { const b = await inside(w(i), `the word he points at (${WORDS[i].text})`); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; };
  const drag = async (a, b) => {
    const [from, to] = [await middle(a), await middle(b)];
    presses += 1;
    await mouse('mousePressed', from);
    for (let n = 1; n <= 10; n += 1) await mouse('mouseMoved', { x: from.x + (to.x - from.x) * n / 10, y: from.y + (to.y - from.y) * n / 10 });
    await mouse('mouseReleased', to);
    await still();
  };
  const press = async (selector) => { await inside(selector); presses += 1; await click(page, selector); await still(); };
  const tap = async (name, code, more = {}) => { presses += 1; await key(name, name, code, more.shift === true); await sleep(80); };
  /** One key that he holds down: it repeats `times` times and counts as the one press it is. */
  const hold = async (name, code, times) => {
    presses += 1;
    const event = { key: name, code: name, windowsVirtualKeyCode: code, modifiers: 8 };
    for (let n = 0; n < times; n += 1) { await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', autoRepeat: n > 0, ...event }); await sleep(60); }
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    await still();
  };
  /** The sentence `k` as the first thing under the bars at the top, as after a turn of the wheel. */
  const wheelTo = async (k) => { await evalJs(`(() => { const top = Math.max(...[...document.querySelectorAll('#top, .etop, .ehead')].filter((e) => ['sticky', 'fixed'].includes(getComputedStyle(e).position)).map((e) => e.getBoundingClientRect().bottom), 0); scrollBy(0, document.querySelector('.ln[data-line="${k}"]').getBoundingClientRect().top - top - 24); })()`); await still(); };

  await t.test('with the mouse: six sentences and three words in four presses, one Undo for each cut', async (t) => {
    await open(ids.mouse);
    await wheelTo(1);
    presses = 0;
    await drag(firstWord(1), lastWord(6));
    assert.equal(await flat(black), 'Cut 6 sentences');
    await inside(bar, 'the bar over the chosen words');
    await inside(w(firstWord(1)), 'the first word he chose');
    await shot('1-six-chosen');
    const before = (await box('.ln[data-line="0"]')).top;
    await press(black);
    await holds(ids.mouse, [1, 2, 3, 4, 5, 6], [], 'six sentences are out, among them the only sentence of two points');
    await still();
    await shot('2-six-out');
    const moved = (await box('.ln[data-line="0"]')).top - before;
    assert.ok(Math.abs(moved) <= 9, `the text stands where it stood, to a quarter of a line: it moved ${moved} px`);
    await wheelTo(7);
    await drag(firstWord(8), firstWord(8) + 2);
    assert.equal(await flat(black), 'Cut 3 words');
    await press(black);
    await holds(ids.mouse, [1, 2, 3, 4, 5, 6], [[firstWord(8), firstWord(8) + 2]], 'three words are out');
    t.diagnostic(`with the mouse: ${presses} presses`);
    assert.equal(presses, 4);
    await inside(w(firstWord(8) + 3), 'the word after the cut');
    await shot('3-three-words-out');
    await click(page, '#e-undo');
    await holds(ids.mouse, [1, 2, 3, 4, 5, 6], [], 'one Undo: the three words');
    await click(page, '#e-undo');
    await holds(ids.mouse, [], [], 'one Undo: all six sentences');
    await page.guards(size[0]);
  });

  await t.test('with the keys alone: six sentences and three words, held or tapped, and he always sees where he is', async (t) => {
    await open(ids.keys);
    presses = 0;
    await tap('ArrowDown', 40);
    for (let i = 0; i < 6 && !(await evalJs(`document.querySelector('.ln[data-line="1"]').classList.contains('focus')`)); i += 1) await tap('ArrowDown', 40);
    const there = presses;
    await hold('ArrowDown', 40, 6);
    await inside(w(lastWord(6)), 'the last word he chose');
    await inside(bar);
    assert.equal(await flat(black), 'Cut 6 sentences');
    await hold('ArrowRight', 39, 3);
    assert.equal(await flat(black), 'Cut 6 sentences and 3 words');
    await inside(w(firstWord(7) + 2), 'the last word he chose');
    await inside(bar);
    await shot('4-keys-chosen');
    await tap('Delete', 46);
    await holds(ids.keys, [1, 2, 3, 4, 5, 6], [[firstWord(7), firstWord(7) + 2]], 'all of it is out with one press');
    t.diagnostic(`with the keys: ${presses} presses, ${there} of them to come to the sentence`);
    assert.ok(presses < 10, `${presses} presses`);
    await still();
    assert.match(await focused(page), /data-w=/, 'the next word has the focus, so he can go on');
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
    await holds(ids.keys, [], [], 'one Undo brings all of it back');
    // the same with every key tapped once for each step: from the last words of a sentence over the next six
    await still();
    await evalJs(`document.querySelector('${w(lastWord(0) - 2)}').focus()`);
    presses = 0;
    await tap('ArrowRight', 39, { shift: true });
    for (let n = 0; n < 7; n += 1) { await tap('ArrowDown', 40, { shift: true }); await still(); await inside(w(lastWord(n)), 'the last word he chose'); await inside(bar); }
    assert.equal(await flat(black), 'Cut 6 sentences and 3 words');
    await tap('Backspace', 8);
    await holds(ids.keys, [1, 2, 3, 4, 5, 6], [[lastWord(0) - 2, lastWord(0)]], 'tapped');
    t.diagnostic(`with the keys tapped: ${presses} presses`);
    assert.ok(presses < 10, `${presses} presses`);
    await page.guards(size[0]);
  });

  await t.test('at 1440 and on a phone the bar and a refusal stand in the window too', async () => {
    for (const now of [SIZES.desk, SIZES.phone]) {
      await open(ids.wide, now);
      await evalJs(`document.querySelector('${w(firstWord(1))}').focus()`);
      await hold('ArrowDown', 40, 3);
      assert.equal(await flat(black), 'Cut 3 sentences');
      await inside(bar);
      await inside(black);
      await inside(w(lastWord(3)), 'the last word he chose');
      await shot('1-chosen');
      await key('Escape', 'Escape', 27);
      await evalJs(`document.querySelector('${w(0)}').focus()`);
      await hold('ArrowDown', 40, 12);
      assert.equal(await flat(black), 'Cut 12 sentences');
      await key('Delete', 'Delete', 46);
      await wait(`document.querySelector('.estrip .esaid') !== null`);
      await still();
      await inside('.estrip .esaid', 'why it could not be done');
      await shot('5-last-sentence');
      assert.deepEqual(out(ids.wide), []);
      await page.guards(now[0]);
    }
  });

  await t.test('on a phone the player with "Play what changed" in it does not lie over the reason why a cut was not saved', async (t) => {
    await open(ids.wide, SIZES.phone);
    const cut = async (k) => { await evalJs(`document.querySelector('${w(firstWord(k))}').focus()`); await hold('ArrowDown', 40, 1); await press(black); };
    await cut(1);
    await wait(`document.querySelector('[data-part="changed"]') !== null`);
    const broken = await intercept(page, '*/api/content/*/editor*', (r) => (r.method === 'GET' ? null : errorJson(500, 'internal', 'The disk is full.')));
    await cut(5);
    await wait(`document.querySelector('.estrip .esaid') !== null`);
    await still();
    await shot('10-not-saved-changed');
    for (const by of [0, 60, 120]) { // as it stands, and with his text moved on under the player
      await evalJs(`scrollBy(0, ${by})`);
      await still();
      const [player, strip] = [await box('#e-preview'), await box('.estrip .esaid')];
      t.diagnostic(q({ by, player: [player.top, player.bottom], strip: [strip.top, strip.bottom] }));
      if (by) await shot(`10-not-saved-changed-${by}`);
      assert.ok(strip.top >= player.bottom, `the player ends at ${player.bottom}, the reason starts at ${strip.top}`);
    }
    await broken.off();
    await press('.estrip [data-retry]');
    await until('sent again', () => out(ids.wide).length === 2);
  });

  await t.test('what cannot be done is said where he pressed, inside the window', async (t) => {
    const says = '.estrip .esaid';
    const refusal = async (text, name) => {
      await wait(`document.querySelector(${q(says)}) !== null`);
      await still();
      assert.ok((await flat(says)).startsWith(text), `${await flat(says)} | ${text}`);
      t.diagnostic(`${name}: ${q(await inside(says, name))}`);
      await shot(name);
    };
    await open(ids.refused);
    // every sentence at once: a press on the first word, and Shift with a press on the last one
    await click(page, w(0));
    await holds(ids.refused, [], [[0, 0]], 'the first word');
    const end = lastWord(11);
    await evalJs(`document.querySelector('${w(end)}').scrollIntoView({ block: 'center' })`);
    await still();
    const at = await middle(end);
    for (const kind of ['mousePressed', 'mouseReleased']) await mouse(kind, at, { modifiers: 8 });
    await refusal('Your video needs at least one sentence.', '5-last-sentence');
    assert.deepEqual([out(ids.refused), cutWords(ids.refused)], [[], [[0, 0]]], 'nothing is half cut');
    await click(page, '#e-undo');
    await holds(ids.refused, [], [], 'the first word is back');
    // the app does not save it: the words are back, the reason stands under them, and Retry sends the same cut
    const broken = await intercept(page, '*/api/content/*/editor*', (r) => (r.method === 'GET' ? null : errorJson(500, 'internal', 'The disk is full.')));
    await wheelTo(1);
    await drag(firstWord(1), lastWord(4));
    await press(black);
    await refusal('Could not save that change: The disk is full.', '6-not-saved');
    await inside('.estrip [data-retry]');
    assert.equal(await evalJs(`document.querySelectorAll('.ln.dropped').length`), 0, 'the page shows them again');
    assert.deepEqual(out(ids.refused), [], 'nothing is half cut');
    await broken.off();
    await press('.estrip [data-retry]');
    await holds(ids.refused, [1, 2, 3, 4], [], 'sent again');
    // a word that is out already
    await evalJs(`document.querySelector('${w(firstWord(2))}').focus()`);
    await key('Delete', 'Delete', 46);
    await refusal('This is out of your video already.', '7-out-already');
    await page.guards(size[0]);
  });

  await t.test('a caption he wrote goes along only when he says so: one question, in the window, answered with a key', async () => {
    await open(ids.asked);
    await click(page, '.ln[data-line="2"] [data-goline]');
    await wait(`document.querySelector('#e-cap-text') !== null`);
    await evalJs(`(() => { const e = document.querySelector('#e-cap-text'); e.focus(); e.select(); })()`);
    await type(page, 'What to sow this week');
    await click(page, '#e-cap-save');
    await wait(`document.querySelector('.etop .saved')?.textContent.includes('Saved in your draft')`);
    await key('Escape', 'Escape', 27);
    await wait(`document.querySelector('#e-cap-text') === null`);
    await still();
    await wheelTo(1);
    await drag(firstWord(1), lastWord(3));
    await press(black);
    assert.match(await flat('.estrip .confirm'), /^This also takes out the caption you wrote: "What to sow this week"\. Cut 3 sentences Keep it$/);
    await inside('.estrip .confirm');
    await shot('8-question');
    assert.deepEqual(out(ids.asked), [], 'nothing goes before he answers');
    assert.match(await focused(page), /data-offer=drop/);
    await sleep(600); // a person reads it first
    await key('Enter', 'Enter', 13);
    await holds(ids.asked, [1, 2, 3], [], 'he said yes');
    await page.guards(size[0]);
  });

  await t.test('the caption field is wide enough to write in, with a panel open and without', async (t) => {
    const LONG = 'Peas go in first because they like it cold, and I put them where the wind cannot reach them before the end of a long and very wet spring, ';
    for (const now of Object.values(SIZES)) {
      for (const panel of now === SIZES.phone ? [false] : [false, true]) { // on a phone a panel stands over his text
        await open(ids.caption, now);
        if (panel) { await evalJs(`document.querySelector('[data-cs="open:captions"]').click()`); await wait(`document.querySelector('.cs-panel') !== null`); await still(); }
        const name = `9-caption${panel ? '-panel' : ''}`;
        await click(page, '.ln[data-line="4"] [data-goline]');
        await wait(`document.querySelector('#e-cap-text') !== null`);
        await still();
        const field = await box('#e-cap-text');
        const rows = async () => evalJs(`(() => { const e = document.querySelector('#e-cap-text'); const s = getComputedStyle(e); return Math.round((e.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)) / parseFloat(s.lineHeight) * 10) / 10; })()`);
        t.diagnostic(`${now.join(' x ')}${panel ? ', a panel open' : ''}: ${q(field)}, ${await rows()} lines`);
        assert.ok(field.w >= 260, `${name} at ${now[0]}: ${field.w} px wide`);
        assert.ok(Math.abs(await rows() - 2) <= 0.2, `${name} at ${now[0]}: ${await rows()} lines high`);
        await shot(name);
        await evalJs(`(() => { const e = document.querySelector('#e-cap-text'); e.focus(); e.select(); })()`);
        await type(page, LONG.repeat(3).slice(0, 390));
        await still();
        assert.ok(Math.abs(await rows() - 4) <= 0.2, `${name} at ${now[0]}: grows to four lines, not ${await rows()}`);
        await inside('#e-cap-text');
        await inside('#e-cap-save');
        await shot(`${name}-long`);
        await page.guards(now[0]);
        await evalJs(`(() => { const e = document.querySelector('#e-cap-text'); e.focus(); e.select(); })()`);
        await type(page, TALK[4]); // as it was: nothing waits to be saved
      }
    }
  });

  await t.test('a marker line without a page asks for it in the panel; the picture of the page is taken and the line stands at once', async () => {
    const answers = [errorJson(422, 'capture_login', 'This page asks for a login.'), okJson({ asset: { id: seed.page }, page: {} })];
    const capture = await intercept(page, '*/pages/capture', () => answers.shift());
    const effects = () => { const db = openDatabase(paths.db); try { return (getEditorDraft(db, ids.marker).project.package.editSettings?.effects ?? []).map((e) => e.effect); } finally { db.close(); } };
    const ask = async () => {
      await evalJs(`document.querySelector('${w(firstWord(1) + 2)}').focus()`);
      for (let n = 0; n < 4; n += 1) await key('ArrowRight', 'ArrowRight', 39, true);
      await click(page, '[data-sel="fx"]');
      await wait(`document.querySelector('.fxp [data-fx-lib="marker"]') !== null`, 60_000);
      await click(page, '.fxp [data-fx-lib="marker"]');
      await wait(`document.activeElement?.dataset?.fxPage === 'url'`);
      await still();
      assert.match(await flat('.fxp'), /It draws on a web page\. Which page\?/);
      assert.doesNotMatch(await flat('.fxp'), /\bMake\b/);
    };
    for (const now of [SIZES.phone, SIZES.desk, SIZES.window]) {
      await open(ids.marker, now);
      await ask();
      await inside('.fxp [data-fx-page="url"]', 'the field for the link');
      await shot('10-marker-asks');
      await page.guards(now[0]);
    }
    const fill = async (name, value) => { await evalJs(`(() => { const e = document.querySelector('.fxp [data-fx-page="${name}"]'); e.focus(); e.select(); })()`); await type(page, value); };
    await fill('url', ADDRESS);
    await fill('words', MARKED);
    await click(page, '.fxp [data-fx-do="getpage"]');
    await wait(`document.querySelector('.fxp').innerText.includes('This page opens only after a login')`);
    await still();
    await inside('.fxp-web .fxp-note', 'why the page was not taken');
    await shot('11-marker-login');
    assert.deepEqual(effects(), []);
    await click(page, '.fxp [data-fx-do="getpage"]');
    await until('the close-up and the line on it', () => q(effects()) === q(['page', 'marker']));
    await wait(`document.querySelector('.fxp [data-fx-do="play"]') !== null`);
    await sleep(1500); // the page comes up in the player
    await shot('12-marker-stands');
    await capture.off();
    await click(page, '#e-undo');
    await until('one Undo for one press', () => effects().length === 0);
    await page.guards(size[0]);
  });
});
