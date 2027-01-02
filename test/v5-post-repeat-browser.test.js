// 2 Jan: YouTube did not get a repaired film, because its YouTube title was the one of the film it replaces. The Post screen told him to press Try
// again, and every try was stopped again. In a real browser, in his window (1280 x 580), at 1440 and on a phone (390): the row of such a post has
// one button that leads on, and a video he has not planned yet asks under Where first. Made-up videos; no worker, so nothing is ever sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import { openDatabase } from '../src/db/database.js';
import { PLAN as W } from '../public/v5/strings/en.post-plan.js';
import { answer, click, focused, skip, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';
import { seedPostVideo } from './v5-post-seed.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: what he sends stays queued

const SIZES = [[1440, 900], [390, 844], [1280, 580]]; // his window last: it stays open for the presses
const OLD = 'https://www.youtube.com/shorts/OLDvideo001';
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString();

/** Another video of his went out on YouTube yesterday, with this title. */
function onYoutube(db, title) {
  const [contentId, versionId, postId, at] = [newId('cnt'), newId('ver'), newId('post'), yesterday()];
  db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES (?, 'The first try', 'published', ?, ?)", contentId, at, at);
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)', versionId, contentId, JSON.stringify({ platforms: { youtube: { title } } }), newId('h'), 'test', at);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_url, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', ?, 'apr_x', 'published', 'api', ?, ?, ?, ?)", postId, contentId, versionId, OLD, at, at, at);
  return postId;
}

/** The repaired film as it stood on 2 January: out on Instagram, stopped on YouTube, with the sentence of that day. */
async function stoppedFilm(db, title) {
  const id = await seedPostVideo(db, { youtubeTitle: title });
  const ok = db.get('SELECT id, version_id FROM approvals WHERE content_id = ?', id);
  const at = new Date(Date.now() - 600_000).toISOString();
  const add = (platform, state, url, error) => db.run('INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_url, published_at, scheduled_at, last_error, recovery_hint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId('post'), id, platform, ok.version_id, ok.id, state, 'publish', url, url && at, at, error, error && 'Keep the first one.', at, at);
  add('instagram', 'published', 'https://www.instagram.com/reel/abc123', null);
  add('youtube', 'failed', null, `This video is already on YouTube (${OLD} on ${yesterday().slice(0, 10)})`);
  db.run("UPDATE content_items SET state = 'published' WHERE id = ?", id);
  return id;
}

test('a repeat on YouTube: the Post screen says what is the same, and one button leads on', { skip, timeout: 300_000 }, async (t) => {
  const prepare = async (db) => ({ old: [onYoutube(db, 'The year in one minute'), onYoutube(db, 'Plan your week on one page')], film: await stoppedFilm(db, 'The year in one minute'), ready: await seedPostVideo(db, { youtubeTitle: 'Plan your week on one page' }), late: await seedPostVideo(db, { youtubeTitle: 'Three things for Monday' }) });
  const { seed, page, db } = await startKit(t, { prepare });
  const window = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const inView = (selector) => page.evalJs(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`);
  const posts = (id) => Object.fromEntries(db('SELECT platform, state, options_json FROM posts WHERE content_id = ?', id).map((p) => [p.platform, { state: p.state, options: JSON.parse(p.options_json) }]));
  /** Only with ASM_SHOTS_DIR: the window as he sees it. */
  const look = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `yt-repeat-${name}.png`), Buffer.from(image.data, 'base64'));
  };

  await t.test('stopped on YouTube: why, the old video to open, and "Send it as a new video" after a question', async () => {
    for (const size of SIZES) {
      await window(size);
      await page.go(`#/post/${seed.film}`, 'document.querySelector("[data-after=sendNew]") !== null');
      await page.guards(size[0]);
      if (size[0] === 390) await page.evalJs('document.querySelector("[data-after=sendNew]").scrollIntoView({ block: "center" })');
      assert.equal(await inView('[data-after=sendNew]'), true, `the button is in the window at ${size.join(' x ')}`);
      await look(`stopped-${size[0]}`);
    }
    const said = await textOf(page, '#p-states');
    assert.match(said, /A video with the same YouTube title, or the same file, went out on \d+ \w+, so the app did not send this one\./);
    assert.match(said, /send it as a new video and hide the old one in YouTube Studio/);
    assert.doesNotMatch(said, /Try again/, 'never the button that is stopped again');
    assert.match(await textOf(page, '#p-head'), /^YouTube did not post\. Posted on Instagram\./);
    assert.equal(await page.evalJs('document.querySelector("[data-after=sendNew] + a[target=_blank]").href'), OLD);
    assert.equal(await page.evalJs('document.querySelectorAll("#view .btn.k").length'), 1, 'one black button');

    await click(page, '[data-after=sendNew]');
    await page.wait('document.querySelector(".pa-step") !== null');
    assert.match(await textOf(page, '.pa-step'), /Send it to YouTube as a new video\?/);
    assert.equal(await focused(page), 'button[data-after=no]', 'the safe answer has the focus');
    assert.equal(await inView('[data-after=go]'), true);
    await look('question-1280');
    await window([390, 844]);
    await page.evalJs('document.querySelector(".pa-step").scrollIntoView({ block: "center" })');
    await page.guards(390);
    await look('question-390');
    await window([1280, 580]);
    assert.deepEqual(page.writes(), [], 'nothing was sent so far');
    await answer(page, '[data-after=go]');
    await page.wait('document.querySelector("#p-after-say").textContent === "Queued again on YouTube."');
    assert.deepEqual(posts(seed.film).youtube, { state: 'scheduled', options: { repeatOf: [seed.old[0]] } });
    await look('sent-1280');
  });

  await t.test('not planned yet: Where asks, the others can go without it, and his yes is sent with the plan', async () => {
    for (const size of SIZES) {
      await window(size);
      await page.go(`#/post/${seed.ready}`, 'document.querySelector("[data-repeat]") !== null && document.querySelector("#post-go") !== null');
      await page.guards(size[0]);
      assert.equal(await page.evalJs('document.querySelector("#pb-where").hidden'), false, 'Where stands open');
      await look(`where-${size[0]}`);
    }
    assert.match(await textOf(page, '#p-where, #p-plats'), /A video with this YouTube title went out on \d+ \w+\. Change the title under Caption, or send this one too\./);
    assert.match(await textOf(page, '#post-line'), /^Goes to Instagram (?!and)/, 'the sentence beside the button leaves YouTube out');
    const before = page.writes().length;
    await click(page, '[data-repeat]');
    assert.equal(await focused(page), 'button[data-pf=youtube]');
    assert.equal(await page.evalJs('document.querySelector("[data-pf=youtube]").getAttribute("aria-checked")'), 'true');
    assert.match(await textOf(page, '#post-line'), /^Goes to Instagram and YouTube /);
    assert.equal(page.writes().length, before, 'his yes alone sends nothing');
    await look('where-yes-1280');
    await click(page, '#post-go');
    await page.wait('document.querySelector("#post-done")?.textContent.startsWith("Scheduled for Instagram and YouTube")');
    assert.deepEqual(posts(seed.ready), { instagram: { state: 'scheduled', options: null }, youtube: { state: 'scheduled', options: { repeatOf: [seed.old[1]] } } });

    // His yes was for that press: after a cancel, with the page still open, Where asks again.
    const cancel = '[data-after=cancelPost][data-key=youtube]';
    await page.evalJs(`(() => { const more = document.querySelector('${cancel}').closest('details'); if (more) more.open = true; })()`);
    await click(page, cancel);
    await page.wait('document.querySelector(".pa-step [data-after=go]") !== null');
    await answer(page, '[data-after=go]');
    await page.wait('document.querySelector("[data-repeat]") !== null');
    assert.equal(posts(seed.ready).youtube.state, 'cancelled');
    assert.equal(await page.evalJs('document.querySelector("[data-pf=youtube]")?.getAttribute("aria-checked") === "true"'), false, 'YouTube is off until he says yes again');
  });

  await t.test('the other one went out while this page was open: nothing is planned, and Where asks now', async () => {
    await page.go(`#/post/${seed.late}`, 'document.querySelector("#post-go") !== null');
    assert.equal(await page.evalJs('document.querySelector("[data-repeat]")'), null);
    const own = openDatabase(paths.db);
    const old = onYoutube(own, 'Three things for Monday');
    own.close();
    await click(page, '#post-go');
    await page.wait('document.querySelector("[data-repeat]") !== null && document.querySelector("#post-go")?.disabled === false');
    assert.equal(await textOf(page, '#post-done'), `Could not post: ${W.ytWaits}.`);
    assert.equal(await page.evalJs('document.querySelector("#pb-where").hidden'), false);
    await page.wait('(() => { const r = document.querySelector("[data-repeat]").getBoundingClientRect(); return r.top >= 0 && r.bottom <= document.querySelector("#p-go").getBoundingClientRect().top; })()'); // in the window, clear of the bar
    assert.deepEqual(posts(seed.late), {}, 'Instagram was not planned on its own');
    await look('late-1280');
    await page.guards(1280);
    await click(page, '[data-repeat]');
    await sleep(600); // a second press right after the first one is dropped (write-guard.js)
    await click(page, '#post-go');
    await page.wait('document.querySelector("#post-done")?.textContent.startsWith("Scheduled for Instagram and YouTube")');
    assert.deepEqual(posts(seed.late).youtube, { state: 'scheduled', options: { repeatOf: [old] } });
  });
});
