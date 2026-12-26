// Making a picture post in the new look, in a real browser, on the seeded throw-away server (test/v5-ui3-browser-kit.mjs). The stories are made up; the looks'
// covers are drawn by the app's own renderer. Every write is answered at the browser's network layer (test/v5-pictures-browser-fake.mjs), so no AI is asked,
// nothing is drawn by the server and nothing leaves the laptop. No live database, no port 8787.
// Checks: the one button on the list; opening sends nothing and loads no cover; one press on a story and Make it send ONE request also when he presses twice;
// the new post says it is being written, then shows its pictures; his own words with their reasons; a refusal keeps what he typed; a lost reply is never sent
// twice; a story that is gone leaves the page; a failed post is drawn again without the AI, or written again as a new post after he was told what happens to
// the old one; the keyboard alone; 1440 and 390 px: no sideways scroll, targets, no style attribute, no CSP break.
// Run one at a time when the machine is free:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-pictures-make-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves make-<state>-<width>.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import { enqueue } from '../src/jobs/queue.js';
import { createImagePost } from '../src/imageposts/store.js';
import { seedPosts, readJson, fakeServer, okJson, refuse, windowShot } from './v5-pictures-browser-fake.mjs';
import { skip, startKit, click, answer, type, textOf, count, focused, sleep } from './v5-ui3-browser-kit.mjs';

const SIZES = [1440, 390];
const PREVIEW = /^\/api\/image-posts\/templates\/[a-z0-9]+\/preview$/;
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const story = (n, title, publisher, hours, trending = false) => ({ topicId: `top_made${n}`, title, trending, score: 95 - n, publisher, publishedAt: hoursAgo(hours) });
const NEWS = Object.freeze([
  story(1, 'Free chat app can now read a 40 page contract and mark the risky lines', 'Example Daily', 3, true),
  story(2, 'Photo app removes strangers from holiday pictures in one tap', 'The Sample Post', 5),
  story(3, 'A small town school lets an AI check homework, and parents disagree', 'Example Daily', 9),
  story(4, 'New voice tool copies a tone from ten seconds of sound', 'Made Up Wire', 14, true),
  story(5, 'Search page now shows where each answer comes from', 'The Sample Post', 20),
  story(6, 'Office suite adds a helper that writes the first draft of an email', 'Example Daily', 26),
  story(7, 'Phone maker promises five years of AI updates', 'Made Up Wire', 31),
]);

/** The posts of the other browser tests, plus one the app is still writing: made the way the route makes it (the server of this test has no worker). */
async function prepare(db) {
  const seeded = await seedPosts(db);
  const fresh = createImagePost(db, { kind: 'news', title: NEWS[0].title, origin: 'manual', template: 'breaking' });
  enqueue(db, { type: 'imagepost.make', payload: { postId: fresh.id, rewrite: true, instructions: null }, idempotencyKey: `imagepost-make:${fresh.id}`, allowRepeat: true, maxAttempts: 1 });
  return { posts: { ...seeded.posts, fresh: fresh.id } };
}

test('Picture posts: start one, a look, own words, lost reply, write it again, draw it again: in a real browser', { skip, timeout: 800_000 }, async (t) => {
  const { seed, server, page, shot: snap } = await startKit(t, { prepare });
  const seen = windowShot(page);
  /** A screenshot waits for the pictures that are in view. `save` = seen: only the window, as he sees it. */
  const shot = async (name, save = snap) => { await page.wait('[...document.images].every((i) => { const r = i.getBoundingClientRect(); return r.bottom < 0 || r.top > innerHeight || i.complete; })', 10_000); await save(name); };
  const ids = seed.posts;
  const options = { ...(await readJson(server, '/api/image-posts/options')), news: NEWS };
  const model = { list: await readJson(server, '/api/image-posts'), detail: { options } };
  for (const id of Object.values(ids)) model.detail[id] = await readJson(server, `/api/image-posts/${id}`);
  const first = structuredClone(model);
  const nothing = () => refuse(404, 'not_found', 'Not in this test');
  const fake = await fakeServer(page, model, nothing);
  fake.pass = (route) => PREVIEW.test(route);
  t.after(() => fake.off());

  const reset = () => { model.list = structuredClone(first.list).filter((r) => r.id !== ids.fresh); model.detail = structuredClone(first.detail); fake.writes.length = 0; fake.handle = nothing; page.calls.length = 0; };
  const covers = () => page.calls.filter(([, url]) => PREVIEW.test(new URL(url).pathname)).length;
  const forget = () => page.evalJs('localStorage.clear()').catch(() => {}); // his kept words belong to the test that typed them
  const open = (width) => page.size(width).then(forget).then(() => page.go('#/pictures/new', 'document.querySelectorAll(".pic-story").length === 4'));
  const enabled = (selector) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && !e.disabled; })()`;
  const drawn = (selector) => page.wait(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(selector)})]; return all.length > 0 && all.every((i) => i.complete && i.naturalWidth > 0); })()`, 90_000);
  const MAKE = '[data-new="make"]';
  const finished = () => { const { id, title } = model.detail[ids.fresh]; model.detail[ids.fresh] = { ...structuredClone(first.detail[ids.review]), id, title }; };

  for (const width of SIZES) {
    const least = width === 390 ? 44 : 40;

    await t.test(`${width}: the list has one button that starts a post; the page asks for the choices once, loads no cover and sends nothing`, async () => {
      reset();
      await page.size(width);
      await page.go('#/pictures', `document.querySelectorAll(".pic-row").length === ${model.list.length}`);
      assert.equal(await count(page, '.pic-newbtn'), 1);
      await shot(`make-list-${width}`);
      page.calls.length = 0;
      await click(page, '.pic-newbtn');
      await page.wait('location.hash === "#/pictures/new" && document.querySelectorAll(".pic-story").length === 4');
      assert.equal(covers(), 0, 'no cover is drawn before he asks for the looks');
      assert.equal(page.calls.filter(([, url]) => url.endsWith('/api/image-posts/options')).length, 1);
      assert.equal(await page.evalJs('document.querySelectorAll("input[name=pic-about]:checked").length'), 0, 'nothing is picked for him');
      assert.equal(await page.evalJs(`document.querySelector('${MAKE}').disabled`), true);
      assert.match(await textOf(page, '#pn-bar'), /Pick what the post is about first/);
      assert.equal(await count(page, '.btn.y, .btn.k'), 1, 'one main action');
      const small = await page.evalJs(`[...document.querySelectorAll('.pic-new a, .pic-new button, .pic-new summary, .pic-new label.pic-pick, .pic-new label.pic-radio, .pic-new input[type=text]')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < ${least}).map((e) => e.outerHTML.slice(0, 90))`);
      assert.deepEqual(small, [], 'every target is large enough');
      const bar = await page.evalJs('(() => { const r = document.querySelector("#pn-bar .pic-main").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()');
      assert.equal(bar, true, 'Make it is in view without scrolling');
      await shot(`make-new-${width}`);
      await page.guards(width);
      assert.equal(fake.writes.length, 0);
    });

    await t.test(`${width}: one press on a story, a look, then Make it: one request also for a double press; the new post says it is being written, then shows its pictures`, async () => {
      reset();
      await open(width);
      await click(page, '.pic-story-lead');
      await page.wait(enabled(MAKE));
      assert.match(await textOf(page, '#pn-bar'), /Free chat app can now read a 40 page contract/);
      await click(page, '[data-new="looks"]');
      await drawn('.pic-lk-print img');
      const shown = await page.evalJs('[...document.querySelectorAll("input[name=pic-look]")].map((e) => e.value)');
      assert.deepEqual(shown, ['auto', ...options.templates.filter((x) => x.kinds.includes('news')).map((x) => x.id)], 'only the looks that suit news');
      await click(page, '.pic-lk:has(input[value="breaking"])');
      await shot(`make-looks-${width}`);
      await page.guards(width);

      let release;
      fake.handle = () => new Promise((res) => { release = () => res(okJson({ post: { id: ids.fresh }, job: { id: 'job_made' } })); });
      await click(page, MAKE);
      await page.evalJs(`document.querySelector('${MAKE}').click()`); // the second press of a double press
      await page.wait(`document.querySelector('${MAKE}').disabled`);
      await sleep(300);
      assert.deepEqual(fake.writes, [{ method: 'POST', route: '/api/image-posts', body: { kind: 'news', topicId: 'top_made1', template: 'breaking' } }]);
      release();
      await page.wait(`location.hash === "#/pictures/${ids.fresh}" && !!document.querySelector(".pic-draw")`);
      assert.match(await textOf(page, '.pic-draw'), /Writing your post/);
      assert.equal(await count(page, '.pic-main'), 0, 'there is nothing for him to press yet');
      await shot(`make-writing-${width}`);
      await page.guards(width);
      finished();
      await page.wait('!document.querySelector(".pic-draw") && !!document.querySelector(".pic-img") && !!document.querySelector(\'[data-pic="approve"]\')', 15_000); // the page asks again by itself
      assert.equal(fake.writes.length, 1);
    });

    await t.test(`${width}: his own words: the reason for a grey button, a refusal keeps every word, a lost reply is never sent twice`, async () => {
      reset();
      await open(width);
      assert.equal(await page.evalJs('document.querySelector("#pn-own").getClientRects().length'), 0, 'its box comes when he picks it');
      await click(page, '.pic-src-own .pic-pick-head');
      await page.wait('document.activeElement?.id === "pn-own"');
      await type(page, 'ab');
      await page.wait('/at least 3 characters/.test(document.querySelector("#pn-bar").innerText)');
      await type(page, 'sent from the office by mistake');
      await page.wait(enabled(MAKE));
      assert.equal(await page.evalJs('document.querySelector("input[name=pic-about]:checked").value'), 'own');
      await click(page, 'input[name="pic-own-kind"][value="work"]');
      await click(page, '.pic-note-ai .pic-summary');
      await click(page, '#pn-note');
      await type(page, 'For people who write many emails.');
      await shot(`make-own-${width}`);
      await page.go('#/pictures', '!!document.querySelector(".pic-newbtn")');
      await page.go('#/pictures/new', 'document.querySelectorAll(".pic-story").length === 4');
      assert.deepEqual(await page.evalJs('[document.querySelector("#pn-own").value, document.querySelector("#pn-note").value, document.querySelector("input[name=pic-about]:checked").value, document.querySelector("input[name=pic-own-kind]:checked").value]'), ['absent from the office by mistake', 'For people who write many emails.', 'own', 'work'], 'he left the page and came back: his words are there');

      fake.handle = () => refuse(400, 'bad_request', 'The AI key is not set', 'Add it in Settings');
      await click(page, MAKE);
      await page.wait('!!document.querySelector("#pn-bar [role=alert]")');
      assert.match(await textOf(page, '#pn-bar [role=alert]'), /Not made: .*AI key/);
      assert.deepEqual(fake.writes[0].body, { kind: 'work', theme: 'absent from the office by mistake', template: 'auto', instructions: 'For people who write many emails.' });
      assert.equal(await page.evalJs('document.querySelector("#pn-own").value'), 'absent from the office by mistake');
      assert.equal(await page.evalJs('document.querySelector("#pn-note").value'), 'For people who write many emails.');

      fake.handle = () => 'lost';
      await answer(page, MAKE);
      await page.wait('/No clear reply/.test(document.querySelector("#pn-bar").innerText)');
      assert.equal(await page.evalJs(`document.querySelector('${MAKE}').disabled`), true, 'it may be making the post already');
      assert.equal(await page.evalJs('document.querySelector("#pn-bar .link").getAttribute("href")'), '#/pictures');
      await shot(`make-lost-${width}`);
      await page.guards(width);
      assert.equal(fake.writes.length, 2);
    });

    await t.test(`${width}: a story that is gone by now leaves the page, and the page says so`, async () => {
      reset();
      await open(width);
      await click(page, '.pic-story-lead');
      await page.wait(enabled(MAKE));
      fake.handle = () => { model.detail.options = { ...options, news: NEWS.slice(1) }; return refuse(409, 'conflict', 'This topic cannot be used for an image post (too old, already covered or not allowed)'); };
      await click(page, MAKE);
      await page.wait('/cannot be used any more/.test(document.querySelector("#pn-bar").innerText)');
      assert.doesNotMatch(await textOf(page, '.pic-src-news'), /40 page contract/);
      assert.equal(await page.evalJs('document.querySelectorAll("input[name=pic-about]:checked").length'), 0);
      await page.guards(width);
    });

    await t.test(`${width}: a failed post: its words are drawn again without the AI, or it is written again as a new post`, async () => {
      reset();
      const failed = ids.failed;
      const words = structuredClone(first.detail[failed].spec.slides);
      await page.size(width);
      await page.go(`#/pictures/${failed}`, '!!document.querySelector(".pic-main")');
      assert.equal(await textOf(page, '.pic-main'), 'Draw it again');
      await shot(`make-failed-${width}`, seen);
      fake.handle = () => { model.detail[failed] = { ...model.detail[failed], state: 'generating', lastError: null, job: { id: 'job_made', type: 'imagepost.make', status: 'queued' } }; return okJson({ post: model.detail[failed], job: { id: 'job_made' } }); };
      await click(page, '.pic-main');
      await page.wait('!!document.querySelector(".pic-draw")');
      assert.deepEqual(fake.writes, [{ method: 'PUT', route: `/api/image-posts/${failed}/slides`, body: { slides: words } }]);

      reset();
      await page.go(`#/pictures/${failed}`, '!!document.querySelector(\'[data-pic="rewrite"]\')');
      await click(page, '[data-pic="rewrite"]');
      await page.wait('document.querySelector("#pic-dialog")?.open === true');
      assert.match(await textOf(page, '#pic-db'), /set aside/i, 'what happens to this post is said before the press');
      await click(page, '#pic-again');
      await type(page, 'Shorter slides, please.');
      await shot(`make-again-${width}`, seen);
      await click(page, '#pic-dialog [data-pic="looks"]');
      await drawn('#pic-dialog .pic-lk-print img');
      assert.equal(await page.evalJs('document.querySelector("#pic-again").value'), 'Shorter slides, please.', 'the box he types in is not touched');
      await click(page, '#pic-dialog .pic-lk:has(input[value="chat"])');
      const yes = await page.evalJs('(() => { const e = document.querySelector(\'#pic-dialog [data-pic="confirm"]\'); const r = e.getBoundingClientRect(); return { seen: r.top >= 0 && r.bottom <= innerHeight, onTop: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e }; })()');
      assert.deepEqual(yes, { seen: true, onTop: true }, 'the two buttons stay in view while the looks scroll');
      await shot(`make-again-looks-${width}`, seen);
      await page.guards(width);
      fake.handle = () => { model.detail[failed] = { ...model.detail[failed], state: 'rejected', lastError: 'replaced by a new attempt' }; return okJson({ post: { id: ids.fresh }, job: { id: 'job_made' } }); };
      await answer(page, '#pic-dialog [data-pic="confirm"]');
      await page.wait(`location.hash === "#/pictures/${ids.fresh}" && !!document.querySelector(".pic-draw")`);
      assert.deepEqual(fake.writes, [{ method: 'POST', route: `/api/image-posts/${failed}/rewrite`, body: { instructions: 'Shorter slides, please.', template: 'chat' } }]);
      await page.go(`#/pictures/${failed}`, '!!document.querySelector(".pic-bar-line")');
      assert.equal(await count(page, '[data-pic="rewrite"]'), 0, 'a post that was set aside is not written again');
      await page.guards(width);
    });
  }

  await t.test('1440: the keyboard alone: pick a story, open the looks, make it', async () => {
    reset();
    await open(1440);
    await page.evalJs('document.querySelector(".pic-new .back").focus()');
    await page.key('Tab', 'Tab', 9);
    assert.match(await focused(page), /^input/, 'the first story is the next stop');
    await page.key(' ', 'Space', 32);
    await page.wait(enabled(MAKE));
    await page.key('ArrowDown', 'ArrowDown', 40);
    await page.wait('/removes strangers/.test(document.querySelector("#pn-bar").innerText)');
    await page.evalJs('document.querySelector(\'[data-new="looks"]\').focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.activeElement?.name === "pic-look"');
    assert.equal(await page.evalJs('document.activeElement.value'), 'auto', 'the look in force has the focus');
    fake.handle = () => okJson({ post: { id: ids.fresh }, job: { id: 'job_made' } });
    await page.evalJs(`document.querySelector('${MAKE}').focus()`);
    await page.key('Enter', 'Enter', 13);
    await page.wait(`location.hash === "#/pictures/${ids.fresh}"`);
    assert.deepEqual(fake.writes.map((w) => w.body), [{ kind: 'news', topicId: 'top_made2', template: 'auto' }]);
  });
});
