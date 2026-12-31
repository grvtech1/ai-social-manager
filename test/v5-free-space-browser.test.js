// Free space in a real browser on a throw-away server with made-up posted videos whose film files are real (sparse) files in that
// server's throw-away media folder. The walk: Settings, the list, the question (in view, a double press does not answer it), "Keep
// them", "Delete them", the files that went and stayed, then the same video in Check, Post, My videos and Results, at his window
// (1280 x 580), 1440 x 900 and a phone. Screenshots are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { answer, click, count, focused, skip, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';
import { seedPostedFilms } from './free-space-browser-seed.mjs';

const SIZES = [[1280, 580], [1440, 900], [390, 844]];
const LINE = 'The video file was deleted from this computer on';

test('Settings, Old files and disk room: the videos already posted, deleted by his press', { skip, timeout: 420_000 }, async (t) => {
  const { page, server, db } = await startKit(t, { prepare: (record) => { seedPostedFilms(record); return {}; } });
  const { evalJs: js, wait, send } = page;
  const films = db('SELECT c.id, c.title, r.video_path, r.cover_path, r.dir FROM content_items c JOIN renders r ON r.version_id = c.current_version_id WHERE c.title LIKE \'Made-up reel%\' ORDER BY c.title');
  assert.equal(films.length, 7, 'the seven made-up videos are there');
  const film = (letter) => films.find((f) => f.title.startsWith(`Made-up reel ${letter}`));
  const has = (letter, name = 'final.mp4') => fs.existsSync(path.join(film(letter).dir, name));
  const postCount = db('SELECT COUNT(*) AS n FROM posts')[0].n;
  assert.ok(server.base);

  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const shoot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    await sleep(300);
    fs.mkdirSync(dir, { recursive: true });
    const image = await send('Page.captureScreenshot', { format: 'png' }); // the window only: what he sees
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const centre = (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' })`);
  const press = async (selector) => { await centre(selector); await answer(page, selector); };
  /** Wholly inside the window, and nothing lies over its middle. */
  const inView = (selector) => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return 'not there'; const r = e.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return 'outside ' + [r.top, r.bottom, innerHeight].map(Math.round).join(' ');
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e === hit || e.contains(hit) ? 'ok' : 'covered by ' + hit?.className; })()`);
  const openList = async () => {
    await page.go('#/home', 'document.querySelector("#view h1, #view h2")');
    await page.go('#/settings/operations?field=cleanup', 'document.querySelector("#ops-card-cleanup .films-line")?.checkVisibility()');
    await press('[data-fid="films-open"]');
    await wait('document.querySelector(".films-panel")');
  };
  const askInView = async (width) => {
    await sleep(400);
    for (const selector of ['.films-ask', '[data-ops="cancel"][data-part="cleanup"]', '[data-ops="confirm"][data-part="cleanup"]']) assert.equal(await inView(selector), 'ok', `${width}: ${selector}`);
    assert.match(await focused(page), /data-ops=cancel/, `${width}: "Keep them" has the focus`);
  };

  await t.test('1280 x 580: the list, nothing ticked; a double press asks and does not answer; Keep them; then Delete them', async () => {
    await size(1280, 580);
    await page.go('#/settings/operations?field=cleanup', 'document.querySelector("#ops-card-cleanup .films-line")?.checkVisibility()');
    assert.match(await textOf(page, '.films-line'), /^Videos you already posted take .+ on this computer\./);
    await centre('.films-line');
    await shoot('line-1280');
    await openList();
    assert.equal(await count(page, '.films-row'), 5, 'the one posted three days ago and the one held for review are not offered');
    assert.equal(await count(page, '.films-row input:checked'), 0);
    assert.match(await textOf(page, '.films-foot'), /Nothing is ticked/);
    assert.deepEqual(await js('[...document.querySelectorAll(".films-what > label")].map((e) => e.textContent.slice(0, 14))'), ['A', 'B', 'C', 'D', 'E'].map((l) => `Made-up reel ${l}`), 'oldest first');
    await js('document.querySelector(".films-rows").scrollIntoView({ block: "start" })');
    assert.equal(await inView('[data-fid="films-delete"]'), 'ok', 'the foot stays in sight');
    await shoot('list-1280');
    await press(`#film-${film('A').id}`);
    await press(`#film-${film('B').id}`);
    assert.match(await textOf(page, '.films-foot'), /^2 videos, /);

    await sleep(600);
    const at = await js('(() => { const r = document.querySelector("[data-fid=\'films-delete\']").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
    for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount });
    await wait('document.querySelector(".films-ask")');
    assert.match(await textOf(page, '.films-ask'), /^Delete 4 video files \(.+\) from this computer\?/);
    await askInView(1280);
    assert.deepEqual(page.writes(), [], 'a double press asked; it did not answer');
    await shoot('ask-1280');
    await answer(page, '[data-ops="cancel"][data-part="cleanup"]');
    await wait('!document.querySelector(".films-ask")');
    assert.match(await focused(page), /films-delete/);
    assert.match(await textOf(page, '.films-foot'), /^2 videos, /, 'the ticks stay');
    assert.deepEqual(page.writes(), []);
    assert.ok(has('A') && has('B'));

    await press('[data-fid="films-delete"]');
    await answer(page, '[data-ops="confirm"][data-part="cleanup"]');
    await wait('/Freed/.test(document.querySelector(".films")?.textContent ?? "")');
    assert.match(await textOf(page, '.films-foot'), /Freed .+\. 4 video files deleted\./);
    assert.equal(await count(page, '.films-row'), 3);
    for (const letter of ['A', 'B']) {
      assert.equal(has(letter), false, `${letter}: the film went`);
      assert.equal(has(letter, 'final_fb.mp4'), false, `${letter}: its copy too`);
      assert.ok(has(letter, 'cover.png') && has(letter, 'captions.srt'), `${letter}: cover and captions stay`);
    }
    assert.ok(['C', 'D', 'E', 'F', 'G'].every((l) => has(l)));
    assert.equal(db('SELECT COUNT(*) AS n FROM posts')[0].n, postCount);
    await sleep(300);
    await shoot('after-1280');
    await page.guards(1280);
  });

  await t.test('1440 x 900: only the Facebook copies', async () => {
    await size(1440, 900);
    await openList();
    await js('document.querySelector(".films").scrollIntoView({ block: "start" })');
    await shoot('list-1440');
    assert.match(await textOf(page, '.films-copies'), /^Only the copies made for Facebook: .+\. The app can make them again\./);
    await press('[data-fid="films-copies"]');
    assert.match(await textOf(page, '.films-ask'), /^Delete 2 Facebook copies /);
    await askInView(1440);
    await shoot('ask-copies-1440');
    await answer(page, '[data-ops="confirm"][data-part="cleanup"]');
    await wait('/Freed/.test(document.querySelector(".films")?.textContent ?? "")');
    assert.ok(has('C') && has('D') && !has('C', 'final_fb.mp4') && !has('D', 'final_fb.mp4'));
    await shoot('after-copies-1440');
    await page.guards(1440);
  });

  await t.test('a phone: tick all posted more than 30 days ago', async () => {
    await size(390, 844);
    await openList();
    await js('document.querySelector(".films").scrollIntoView({ block: "start" })');
    await shoot('list-390');
    await press('[data-fid="films-old"]');
    assert.equal(await count(page, '.films-row input:checked'), 1);
    await press('[data-fid="films-delete"]');
    assert.match(await textOf(page, '.films-ask'), /^Delete 1 video file /);
    await askInView(390);
    await shoot('ask-390');
    await answer(page, '[data-ops="confirm"][data-part="cleanup"]');
    await wait('/Freed/.test(document.querySelector(".films")?.textContent ?? "")');
    assert.ok(!has('C') && has('D') && has('E'));
    await shoot('after-390');
    await page.guards(390);
  });

  await t.test('the same video afterwards: Check, Post, My videos and Results', async () => {
    const id = film('A').id;
    for (const [width, height] of SIZES) {
      await size(width, height);
      for (const [name, hash] of [['check', `#/review/${id}`], ['post', `#/post/${id}`]]) {
        await page.go('#/home', 'document.querySelector("#view h1, #view h2")');
        await page.go(hash, 'document.querySelector("#view .film-gone")');
        await wait('document.querySelector("#view .film-gone-cover")?.naturalWidth > 0');
        const said = await textOf(page, '#view');
        assert.ok(said.includes(LINE), `${name} ${width}: the line`);
        assert.doesNotMatch(said, /missing|could not be found|No video file yet/i, `${name} ${width}: no false alarm`);
        assert.doesNotMatch(said, /Export the files/, `${name} ${width}: not asked to export a file that is gone`);
        assert.equal(await count(page, '#view video'), 0, `${name} ${width}: no player`);
        await centre('#view .film-gone-box');
        await shoot(`${name}-${width}`);
        await page.guards(width);
      }
      await page.go('#/videos?tab=posted', 'document.querySelector("#view .vc .film-gone")');
      await centre('#view .vc .film-gone');
      await shoot(`videos-${width}`);
      assert.equal(await js('[...document.querySelectorAll("#view .vc .film-gone")].filter((p) => p.getBoundingClientRect().width < p.closest(".vc").getBoundingClientRect().width * 0.85).length'), 0, `videos ${width}: the line has the width of its row`);
      await page.guards(width);
      await page.go('#/results', 'document.querySelector("#view h1, #view h2")');
      await sleep(600);
      await shoot(`results-${width}`);
      if (await count(page, `#view a[href="#/post/${id}"]`)) {
        await press(`#view a[href="#/post/${id}"]`);
        await wait('document.querySelector("#view .film-gone")');
      }
    }
  });
});
