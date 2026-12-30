// Rows 1.2 and 1.5 in a real browser at 1440 and 390 px: Ctrl K from a screen, the list of at most 8 lines, Up and Down, Enter,
// Escape, the keys, a video picked with the mouse, the line that opens it in the older look, and the marked place in the bar.
// Synthetic data only; the picture posts and files are answered in the browser. Screenshots are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { click, count, intercept, okJson, skip, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const WIDTHS = [1440, 390];
const posts = [{ id: 'ip_demo1', title: 'Voice tips in five pictures', state: 'draft', slides: 5 }];
const files = { groups: [{ kind: 'music', count: 1, items: [{ id: 'ast_demo1', name: 'Demo voice bed.mp3' }] }], counts: {}, total: 1 };

const box = '#search';
const lines = '.find-line';
const value = (page) => page.evalJs('document.querySelector("#search").value');
const expanded = (page) => page.evalJs('document.querySelector("#search").getAttribute("aria-expanded")');
const active = (page) => page.evalJs('document.querySelector("#search").getAttribute("aria-activedescendant")');
const place = (page) => page.evalJs('document.querySelector(".nav a[aria-current=page]")?.getAttribute("href") ?? ""');
const press = {
  down: (page) => page.key('ArrowDown', 'ArrowDown', 40),
  enter: (page) => page.key('Enter', 'Enter', 13),
  escape: (page) => page.key('Escape', 'Escape', 27),
};
async function ctrlK(page) {
  for (const t of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type: t, key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 });
}
/** Ctrl K, then the words; waits until everything that is read has arrived. */
async function ask(page, words) {
  await ctrlK(page);
  await page.evalJs('document.querySelector("#search").select()');
  await type(page, words);
  await page.wait('document.querySelector("#search").getAttribute("aria-expanded") === "true"');
  await sleep(700); // files are asked after a short pause, and the count is said after the typing stops
}

test('the frame: search, older look, marked place', { skip, timeout: 300_000 }, async (t) => {
  const { page, shot, db } = await startKit(t);
  const [video] = db("SELECT id, title FROM content_items WHERE state = 'review_required' ORDER BY title LIMIT 1");
  // One interceptor for the whole file: a second one on the same page would not be asked first, and its off() would end this one too.
  const answerFor = (url) => {
    if (/\/api\/image-posts$/.test(url)) return okJson(posts);
    if (url.includes('/api/files?q=zzqx')) return okJson({ groups: [], counts: {}, total: 0 }); // words that are nowhere
    return url.includes('/api/files?q=') ? okJson(files) : null;
  };
  const net = await intercept(page, '*/api/*', (req) => answerFor(req.url));

  for (const width of WIDTHS) {
    await t.test(`Ctrl K at ${width}: at most 8 lines of several kinds, and nothing moves until he picks`, async () => {
      await page.size(width);
      await page.go('#/results', 'document.querySelector("#view h1") !== null');
      await ask(page, 'voice');
      await page.wait(`document.querySelectorAll("${lines}").length > 1`);
      const n = await count(page, lines);
      assert.ok(n <= 8, `${n} lines`);
      const kinds = await page.evalJs('[...document.querySelectorAll(".find-kind")].map((e) => e.textContent)');
      for (const kind of ['Setting', 'Picture post', 'Your file']) assert.ok(kinds.includes(kind), `${kind} in ${kinds.join(', ')}`);
      assert.equal(await page.evalJs('location.hash'), '#/results', 'typing moves nothing');
      assert.equal(await active(page), 'find-o-0');
      await page.wait('/^[2-8] results$/.test(document.querySelector("#top [role=status]").textContent)'); // said once the typing stops
      await shot(`find-voice-${width}`);
      await press.down(page);
      assert.equal(await active(page), 'find-o-1');
      await press.escape(page);
      assert.equal(await expanded(page), 'false');
      assert.equal(await value(page), 'voice', 'the first Escape only closes the list');
      await press.escape(page);
      assert.equal(await value(page), '', 'the second empties the box');
      await page.guards(width);
    });

    await t.test(`Enter at ${width} opens the chosen line`, async () => {
      await page.size(width);
      await page.go('#/results', 'document.querySelector("#view h1") !== null');
      await ask(page, 'backup');
      await page.wait(`document.querySelectorAll("${lines}").length > 0`);
      await shot(`find-backup-${width}`);
      await press.enter(page);
      await page.wait('location.hash.startsWith("#/settings/")');
      assert.equal(await expanded(page), 'false');
      assert.equal(await value(page), '');
      await page.guards(width);
    });

    await t.test(`"keys" at ${width} shows the keys that work, and no line is chosen by itself`, async () => {
      await page.size(width);
      await page.go('#/home', 'document.querySelector("#view h1") !== null');
      await ask(page, 'keys');
      await page.wait('!document.querySelector("#find-keys").hidden');
      assert.ok((await textOf(page, '#find-keys')).includes('Ctrl K'));
      assert.equal(await active(page), null);
      assert.equal(await count(page, lines), 0, 'the keys stand alone');
      await shot(`find-keys-${width}`);
      await page.guards(width);
      await press.escape(page);
    });

    await t.test(`nothing found at ${width}: it says so`, async () => {
      await page.size(width);
      await page.go('#/results', 'document.querySelector("#view h1") !== null');
      await ask(page, 'zzqx');
      await page.wait('document.querySelector("#find-note").textContent.includes("Nothing called")');
      assert.equal(await count(page, lines), 0);
      await shot(`find-nothing-${width}`);
    });
  }
  await net.off();

  for (const width of WIDTHS) {
    await t.test(`a title at ${width}: press the video, the bar marks My videos, and the older look is offered at this video`, async () => {
      await page.size(width);
      await page.go('#/home', 'document.querySelector("#view h1") !== null');
      await ask(page, video.title);
      await page.wait(`[...document.querySelectorAll(".find-kind")].some((e) => e.textContent === "Video")`);
      const index = await page.evalJs('[...document.querySelectorAll(".find-line")].findIndex((e) => e.querySelector(".find-kind").textContent === "Video")');
      await click(page, `#find-o-${index}`);
      await page.wait(`location.hash.includes(${JSON.stringify(video.id)})`);
      await page.wait('document.querySelector(".older-at a") !== null');
      assert.equal(await page.evalJs('document.querySelector(".older-at a").getAttribute("href")'), `/?ui=2&to=video&id=${video.id}`);
      assert.equal(await place(page), '#/videos');
      await page.evalJs('document.querySelector(".older-at").scrollIntoView({ block: "end" })');
      await shot(`find-older-${width}`);
      await page.guards(width);
    });

    await t.test(`the marked place and the tab title at ${width} on the newer screens`, async () => {
      await page.size(width);
      for (const [hash, href] of [['#/files', '#/home'], [`#/takes/${video.id}`, '#/videos'], [`#/plan/${video.id}`, '#/videos'], ['#/riso', '#/videos'], ['#/pictures', '#/pictures'], ['#/learned', '#/results']]) {
        // The title follows once the screen has mounted; some screens draw their heading before that.
        await page.go(hash, 'document.querySelector("#view h1") !== null && document.title.includes(" · ")');
        assert.equal(await place(page), href, hash);
        assert.match(await page.evalJs('document.title'), / · AI PopUp$/, hash);
      }
      assert.equal(await count(page, box), 1);
    });
  }

  await t.test('the older look opens at the video he was at, and Search there finds the way back', async () => {
    await page.size(1440);
    await page.go(`#/review/${video.id}`, 'document.querySelector(".older-at a") !== null');
    await click(page, '.older-at a');
    await page.wait(`location.hash === "#/videos/${video.id}" && document.querySelector('[data-action="cmd"]') !== null`);
    await shot('find-older-look-1440');
    await click(page, '[data-action="cmd"]');
    await page.wait('document.querySelector(".pp-cmd-input") !== null');
    await type(page, 'new screens');
    await page.wait('document.querySelector(".pp-cmd-opt")?.textContent === "New screens"');
    await press.enter(page);
    await page.wait('document.querySelector("#search") !== null');
  });
});
