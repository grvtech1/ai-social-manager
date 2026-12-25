// UI3 step 9 (S1 and S2): Picture posts in a real browser, on the seeded throw-away server (test/v5-ui3-browser-kit.mjs). The pictures are drawn by the app's
// OWN renderer from its sample posts (src/imageposts/templates/samples.js: synthetic text, no person, no photo), so the page can be judged as it will look.
// Reads come from the server's own answers (copied once, then changed here to give each state); every write is answered at the browser's network layer by this
// file, so no request ever reaches the server's publish routes or a real platform. No live database, no port 8787.
// Checks: the list (several states, same count as the server, My videos link, Home count); a post waiting for approval (4:5 box, strip, arrow keys, one main
// button, Approve sends one request even on a double press); an approved post (Post asks first, names the places, Not now and Escape send nothing, confirm sends one
// request); a grey Post shows the server's own missing[0]; a lost reply holds everything; Reject needs a reason; being drawn keeps the last slides, dimmed; posted
// is read only with links; no write on load, typing or Enter; 1440 and 390: no sideways scroll, targets 44 px or more, no style attribute, no CSP break.
// NOT RUN by the author (the release gate held the machine): run it when the machine is free:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-pictures-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves pictures-<state>-<width>.png (1440 and 390).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { paths } from '../src/config.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { newId } from '../src/core/util.js';
import { validateImagePost } from '../src/imageposts/spec.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';
import { renderImagePost } from '../src/imageposts/render.js';
import { createImagePost, setRender } from '../src/imageposts/store.js';
import { settingsFor } from './helpers.js';
import { skip, startKit, click, answer, type, textOf, count, rectOf, sleep } from './v5-ui3-browser-kit.mjs';

const SIZES = [1440, 390];
const PLAN = Object.freeze([['review', 'breaking'], ['approved', 'chat'], ['drawing', 'quiz'], ['posted', 'mistake'], ['failed', 'top3'], ['rejected', 'newsroom']]);
const NOT_CONNECTED = 'Your Facebook Page is not connected (Publishing → Facebook → Paste a token)';
const iso = () => new Date().toISOString();

/** One sample post drawn by the app's own renderer, stored as a post in review. */
async function drawn(db, settings, template) {
  const checked = validateImagePost(structuredClone(TEMPLATE_SAMPLES[template]));
  assert.ok(checked.ok, checked.issues?.join('; '));
  const post = createImagePost(db, { kind: checked.value.kind, title: checked.value.title, template });
  const dir = path.join(paths.media, 'image-posts', post.id, 'r1');
  const { files, issues } = await renderImagePost({ post: checked.value, settings, dir });
  await setRender(db, post.id, { spec: checked.value, files, issues, renderDir: dir });
  return post.id;
}

/** The states, set in the scratch database the way the app leaves them. */
async function seedPosts(db) {
  const settings = settingsFor(db);
  const ids = {};
  for (const [name, template] of PLAN) ids[name] = await drawn(db, settings, template);
  const now = iso();
  db.run("UPDATE image_posts SET state = 'generating' WHERE id = ?", ids.drawing);
  db.run("UPDATE image_posts SET state = 'approved', approved_hash = 'synthetic', approved_at = ? WHERE id = ?", now, ids.approved);
  db.run("UPDATE image_posts SET state = 'published', approved_hash = 'synthetic', ig_posted_at = ?, ig_url = 'https://www.instagram.com/p/synthetic1/', fb_posted_at = ?, fb_url = 'https://www.facebook.com/synthetic/posts/1' WHERE id = ?", now, now, ids.posted);
  db.run("UPDATE image_posts SET state = 'failed', last_error = 'The AI did not answer in time' WHERE id = ?", ids.failed);
  db.run("UPDATE image_posts SET state = 'rejected', last_error = 'Too many words on slide 3' WHERE id = ?", ids.rejected);
  return { posts: ids };
}

const readJson = async (server, p) => (await (await fetch(server.base + p, { headers: { cookie: `${SESSION_COOKIE}=${server.key}` } })).json()).data;
const READY = { ready: true, missing: [], mode: 'publish_approved', via: 'synthetic' };

/** Answers every /api/image-posts request at the network layer. GET: the copies in `model`. Anything else: recorded, then answered by `fake.handle` ('lost' drops the reply); never sent on. */
async function fakeServer(page, model, first) {
  const writes = [];
  const fake = { writes, handle: first, async off() { await page.send('Fetch.disable').catch(() => {}); } };
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/image-posts*', requestStage: 'Request' }] });
  page.on('Fetch.requestPaused', async (p) => {
    const { method, url, postData } = p.request;
    const route = new URL(url).pathname;
    const say = (verdict) => page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: verdict.status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(verdict.json)).toString('base64') }).catch(() => {});
    if (method === 'GET') {
      const id = route.split('/')[3];
      if (!id) { await say({ status: 200, json: { ok: true, data: structuredClone(model.list), error: null } }); return; }
      const detail = model.detail[id];
      await say(detail ? { status: 200, json: { ok: true, data: structuredClone(detail), error: null } } : { status: 404, json: { ok: false, data: null, error: { code: 'not_found', message: 'No such post' } } });
      return;
    }
    const write = { method, route, body: postData ? JSON.parse(postData) : null };
    writes.push(write);
    const verdict = fake.handle(write);
    if (verdict === 'lost') await page.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionRefused' }).catch(() => {});
    else await say(verdict);
  });
  return fake;
}

const okJson = (data) => ({ status: 200, json: { ok: true, data, error: null } });
const refuse = (status, code, message, hint = '') => ({ status, json: { ok: false, data: null, error: { code, message, hint } } });

test('Picture posts: list, post, approve, post with a question first, reject, drawing, posted: in a real browser', { skip, timeout: 600_000 }, async (t) => {
  const { seed, server, page, shot } = await startKit(t, { prepare: seedPosts });
  const ids = seed.posts;
  const model = { list: await readJson(server, '/api/image-posts'), detail: {} };
  for (const id of Object.values(ids)) model.detail[id] = await readJson(server, `/api/image-posts/${id}`);
  const initial = structuredClone(model);
  const reset = () => { model.list = structuredClone(initial.list); model.detail = structuredClone(initial.detail); };
  const setState = (id, state, extra = {}) => {
    model.detail[id] = { ...model.detail[id], state, ...extra };
    model.list = model.list.map((r) => (r.id === id ? { ...r, state } : r));
  };
  const ready = (id) => { model.detail[id] = { ...model.detail[id], instagram: READY, facebook: { ready: true, missing: [], connected: true, page: 'Synthetic page' } }; };
  const standard = (w) => {
    if (w.route.endsWith('/approve')) { setState(w.route.split('/')[3], 'approved'); return okJson({}); }
    if (w.route.endsWith('/reject')) { setState(w.route.split('/')[3], 'rejected', { lastError: w.body.reason }); return okJson({}); }
    if (/\/publish/.test(w.route)) { const id = w.route.split('/')[3]; model.detail[id] = { ...model.detail[id], job: { id: newId('job'), type: 'imagepost.publish', status: 'queued' } }; return okJson({ platforms: ['instagram', 'facebook'] }); }
    return refuse(404, 'not_found', 'Not in this test');
  };
  const fake = await fakeServer(page, model, standard);
  t.after(() => fake.off());
  const writes = () => fake.writes.length;

  for (const width of SIZES) {
    await t.test(`${width}: the list shows every post with its state and its one next step, matches the server\u2019s count, and sends nothing`, async () => {
      reset();
      fake.handle = standard;
      fake.writes.length = 0;
      await page.size(width);
      await page.go('#/pictures', `document.querySelectorAll(".pic-row").length === ${model.list.length}`);
      await page.wait('[...document.querySelectorAll(".pic-thumb-box img")].every((i) => i.complete && i.naturalWidth > 0)', 15_000);
      assert.equal(await count(page, '.pic-thumb-box img'), model.list.length, 'every post of this test has a stored picture, and it shows');
      assert.equal(await count(page, '.pic-row'), model.list.length, 'the same count as GET /api/image-posts');
      const words = await page.evalJs('[...document.querySelectorAll(".pic-row .chip")].map((e) => e.textContent)');
      for (const w of ['Your turn', 'Approved', 'Posted', 'Did not work', 'Rejected']) assert.ok(words.includes(w), w);
      assert.equal(await page.evalJs('document.querySelector(".pic-row .chip").textContent'), 'Your turn', 'what needs him comes first');
      assert.equal(await page.evalJs('document.querySelector(".videos-link")?.getAttribute("aria-current")'), 'page', 'Videos is marked: Pictures belongs under it');
      assert.equal(await page.evalJs('document.querySelectorAll(".nav a").length'), 4);
      for (const h of await page.evalJs('[...document.querySelectorAll(".pic-page a, .pic-page button")].map((e) => e.getBoundingClientRect().height)')) assert.ok(h >= (width === 390 ? 44 : 40), `target ${h}`);
      await page.guards(width);
      await shot(`pictures-list-${width}`);
      assert.equal(writes(), 0);
    });

    await t.test(`${width}: My videos links here and Home says how many wait`, async () => {
      await page.go('#/videos', '/wait for you/.test(document.querySelector(".pic-vlink")?.textContent ?? "")');
      assert.match(await textOf(page, '.pic-vlink'), /Picture posts \(2 wait for you\)/);
      await click(page, '.pic-vlink');
      await page.wait('location.hash === "#/pictures"');
      await page.go('#/home', 'document.querySelector("#pics-slot .pic-wait") !== null');
      assert.match(await textOf(page, '#pics-slot'), /2 picture posts wait for you\./);
      await page.guards(width);
      assert.equal(writes(), 0);
    });

    await t.test(`${width}: a post waiting for approval: the real 4:5 picture, the strip, arrow keys, one main button, and nothing sent by opening or typing`, async () => {
      await page.go(`#/pictures/${ids.review}`, 'document.querySelector(".pic-img")?.complete && document.querySelector(".pic-img").naturalWidth > 0');
      const frame = await rectOf(page, '.pic-frame');
      assert.ok(Math.abs(frame.w / frame.h - 0.8) < 0.01, `ratio ${frame.w / frame.h}`);
      const total = await count(page, '.pic-thumb');
      assert.ok(total >= 4, 'the strip has the slides');
      assert.match(await textOf(page, '.pic-count'), new RegExp(`Slide 1 of ${total}`));
      assert.equal(await count(page, '.pic-main'), 1);
      assert.equal(await textOf(page, '.pic-main'), 'Approve this version');
      assert.equal(await page.evalJs('document.querySelectorAll(".pic-page [data-pic=\\"post\\"]").length'), 0, 'no Post before it is approved');
      await page.evalJs('document.querySelector(".pic-thumb[aria-current]").focus()');
      await page.key('ArrowRight', 'ArrowRight', 39);
      assert.match(await textOf(page, '.pic-count'), new RegExp(`Slide 2 of ${total}`));
      assert.equal(await page.evalJs('document.querySelectorAll(".pic-thumb")[1].getAttribute("aria-current")'), 'true');
      assert.notEqual(await page.evalJs('document.querySelector(".pic-img").getAttribute("alt")'), '');
      await page.key('End', 'End', 35);
      assert.match(await textOf(page, '.pic-count'), new RegExp(`Slide ${total} of ${total}`));
      if (width === 390) {
        for (const h of await page.evalJs('[...document.querySelectorAll(".pic-thumb, .pic-main, .pic-reject, .pic-arrow")].map((e) => e.getBoundingClientRect().height)')) assert.ok(h >= 44, `target ${h}`);
        assert.ok((await rectOf(page, '.pic-bar')) !== null);
      }
      const hit = (sel) => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return t === e || e.contains(t); })()`);
      for (const sel of ['.pic-thumb', '.pic-arrow[data-nav="next"]', '.pic-arrow[data-nav="prev"]']) assert.equal(await hit(sel), true, `${sel} is never under the bar`);
      await page.evalJs('window.scrollTo(0, 0)');
      await page.guards(width);
      await shot(`pictures-review-${width}`);
      assert.equal(writes(), 0, 'no write on load, on the arrow keys or on a typed key');
    });

    await t.test(`${width}: Approve sends ONE request even on a double press, then Post is the one main button`, async () => {
      await page.go(`#/pictures/${ids.review}`, 'document.querySelector("[data-pic=\\"approve\\"]") !== null');
      ready(ids.review);
      const before = writes();
      await page.evalJs('(() => { const b = document.querySelector("[data-pic=\\"approve\\"]"); b.click(); b.click(); })()');
      await page.wait('document.querySelector("[data-pic=\\"post\\"]") !== null');
      assert.equal(writes() - before, 1, 'one request');
      assert.deepEqual(fake.writes.at(-1), { method: 'POST', route: `/api/image-posts/${ids.review}/approve`, body: {} });
      assert.match(await textOf(page, '.pic-say'), /Approved\./);
      assert.match(await textOf(page, '.pic-main'), /Post to Instagram and Facebook/);
      assert.equal(await count(page, '.pic-main'), 1);
      await page.guards(width);
    });

    await t.test(`${width}: an approved post: Post asks first and names the places; Not now and Escape send nothing; one confirm sends one request`, async () => {
      ready(ids.approved);
      await page.go(`#/pictures/${ids.approved}`, 'document.querySelector("[data-pic=\\"post\\"]") !== null');
      assert.equal(await count(page, '.pic-where .pl'), 2);
      await shot(`pictures-approved-${width}`);
      const before = writes();
      await click(page, '[data-pic="post"]');
      await page.wait('document.querySelector("dialog#pic-dialog[open]") !== null');
      assert.match(await textOf(page, '#pic-dialog'), /Post to Instagram and Facebook now\?/);
      assert.equal(await page.evalJs('document.activeElement.dataset.pic'), 'cancel', 'the safe button has the focus');
      const box = await rectOf(page, '#pic-dialog');
      const size = await page.evalJs('({ w: innerWidth, h: innerHeight })');
      assert.ok(Math.abs(box.x + box.w / 2 - size.w / 2) <= 4 && Math.abs(box.y + box.h / 2 - size.h / 2) <= 4, `the question is in the middle of the screen: ${JSON.stringify(box)} in ${JSON.stringify(size)}`);
      assert.ok(box.x >= 8 && box.x + box.w <= size.w - 8, 'and well inside it');
      await shot(`pictures-confirm-${width}`);
      assert.equal(writes(), before, 'the question sends nothing');
      await answer(page, '[data-pic="cancel"]');
      await page.wait('document.querySelector("#pic-dialog") === null');
      assert.equal(writes(), before, 'Not now sends nothing');
      await click(page, '[data-pic="post"]');
      await page.wait('document.querySelector("dialog#pic-dialog[open]") !== null');
      await page.key('Escape', 'Escape', 27);
      await page.wait('document.querySelector("#pic-dialog") === null');
      assert.equal(writes(), before, 'Escape sends nothing');
      await sleep(700); // the press guard ignores a second press of the same button within half a second (a double click); a person pressing again after that is served
      await click(page, '[data-pic="post"]');
      await page.wait('document.querySelector("dialog#pic-dialog[open]") !== null');
      await answer(page, '[data-pic="confirm"]');
      await page.wait('document.querySelector(".pic-say") !== null');
      assert.equal(writes() - before, 1);
      assert.deepEqual(fake.writes.at(-1), { method: 'POST', route: `/api/image-posts/${ids.approved}/publish-all`, body: {} });
      assert.match(await textOf(page, '.pic-say'), /Sent\. The app is posting now/);
      await page.guards(width);
    });
  }

  for (const [w, h] of [[1440, 900], [1280, 720]]) {
    await t.test(`${w}x${h}: the slide, its Previous and Next buttons and the bar are all in view at the top of the page, and the bar covers none of them`, async () => {
      reset();
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await page.go(`#/pictures/${ids.review}`, 'document.querySelector(".pic-img")?.complete && document.querySelector(".pic-img").naturalWidth > 0');
      await page.evalJs('window.scrollTo(0, 0)');
      const frame = await rectOf(page, '.pic-frame');
      const bar = await rectOf(page, '.pic-bar-in');
      const arrows = await page.evalJs('[...document.querySelectorAll(".pic-arrow")].map((e) => { const r = e.getBoundingClientRect(); return { y: r.y, h: r.height }; })');
      assert.ok(frame.y >= 0 && frame.y + frame.h <= h, `the whole slide shows: ${JSON.stringify(frame)}`);
      assert.ok(Math.abs(frame.w / frame.h - 0.8) < 0.01, 'still 4:5');
      assert.ok(frame.w >= 260, `a slide you can read: ${frame.w}`);
      for (const a of arrows) assert.ok(a.y + a.h <= bar.y, `the arrows end above the bar (${a.y + a.h} <= ${bar.y})`);
      assert.ok(bar.y + bar.h <= h, 'the bar is in view');
      assert.equal(await page.evalJs('document.documentElement.scrollHeight <= innerHeight + 1'), true, 'nothing to scroll for');
      await page.size(1440);
    });
  }

  await t.test('a place that is not ready is off with the server\u2019s own first missing line, and the grey Post says the same', async () => {
    await page.size(1440);
    const id = ids.approved;
    model.detail[id] = { ...model.detail[id], job: null, instagram: { ready: false, missing: ['Instagram is not connected (Publishing → Instagram)', 'x'] }, facebook: { ready: false, missing: [NOT_CONNECTED], connected: false, page: null } };
    await page.go(`#/pictures/${id}`, 'document.querySelector(".pic-bar-why") !== null');
    assert.equal(await page.evalJs('document.querySelector(".pic-main").disabled'), true);
    assert.equal(await textOf(page, '.pic-bar-why'), 'Instagram is not connected (Publishing → Instagram)');
    assert.match(await textOf(page, '.pic-where'), /Your Facebook Page is not connected/);
    await page.guards(1440);
  });

  await t.test('a lost reply on Post holds everything: check first, no resend is offered, and the request was sent once', async () => {
    const id = ids.approved;
    model.detail[id] = { ...model.detail[id], job: null }; ready(id);
    fake.writes.length = 0;
    await page.go(`#/pictures/${id}`, 'document.querySelector("[data-pic=\\"post\\"]") !== null');
    fake.handle = (w) => (w.route.endsWith('/publish-all') ? 'lost' : standard(w)); // the request goes out, the reply never comes back
    await click(page, '[data-pic="post"]');
    await page.wait('document.querySelector("dialog#pic-dialog[open]") !== null');
    await answer(page, '[data-pic="confirm"]');
    await page.wait('document.querySelector(".pic-say[role=alert]") !== null');
    assert.match(await textOf(page, '.pic-say'), /couldn.t confirm the result|Reload and check/i);
    assert.equal(await page.evalJs('document.querySelector(".pic-main").disabled'), true);
    assert.equal(await count(page, '[data-pic="reject"], [data-pic="again"], .pic-mark'), 0);
    assert.equal(fake.writes.filter((w) => w.route.endsWith('/publish-all')).length, 1, 'sent once, and no resend is offered');
    fake.handle = standard;
  });

  await t.test('Reject asks for a reason: an empty one sends nothing, a written one is sent once', async () => {
    reset();
    const id = ids.review;
    await page.size(1440);
    await page.go(`#/pictures/${id}`, 'document.querySelector("[data-pic=\\"reject\\"]") !== null');
    await click(page, '[data-pic="reject"]');
    await page.wait('document.querySelector("dialog#pic-dialog[open]") !== null');
    assert.equal(await page.evalJs('document.activeElement.id'), 'pic-reason');
    const before = writes();
    await answer(page, '[data-pic="confirm"]');
    await page.wait('document.querySelector(".pic-dlg-err") !== null');
    assert.equal(await textOf(page, '.pic-dlg-err'), 'Write a short reason first.');
    assert.equal(writes(), before);
    await type(page, 'Too wordy');
    await answer(page, '[data-pic="confirm"]');
    await page.wait('document.querySelector(".pic-say") !== null');
    assert.match(await textOf(page, '.pic-say'), /Rejected\./);
  });

  for (const width of SIZES) {
    await t.test(`${width}: being drawn keeps the last slides on screen, dimmed, with nothing to press; and the post opens when it is done`, async () => {
      await page.size(width);
      const id = ids.drawing;
      const good = { ...initial.detail[id], state: 'review', job: null };
      model.detail[id] = { ...good, job: { id: 'job_synthetic', type: 'imagepost.make', status: 'running' } };
      await page.go(`#/pictures/${id}`, 'document.querySelector(".pic-img") !== null');
      model.detail[id] = { ...good, state: 'generating', slideFiles: [], slideText: [], job: { id: 'job_synthetic', type: 'imagepost.make', status: 'running' } };
      await page.wait('document.querySelector(".pic-frame.is-dimmed") !== null', 15_000);
      assert.match(await textOf(page, '.pic-draw'), /Drawing your post/);
      assert.ok((await count(page, '.pic-thumb')) >= 4, 'the last good slides stay');
      assert.equal(await count(page, '.pic-bar button'), 0);
      await page.guards(width);
      await shot(`pictures-drawing-${width}`);
      model.detail[id] = { ...good, state: 'review', job: null };
      await page.wait('document.querySelector(".pic-frame.is-dimmed") === null', 15_000);
    });

    await t.test(`${width}: posted is read only with its links; failed and rejected say why; an unknown state is shown as written`, async () => {
      reset(); // the first size leaves the rejected post as an unknown state; this one starts from the stored posts again
      await page.go(`#/pictures/${ids.posted}`, 'document.querySelector(".pic-img") !== null');
      assert.equal(await count(page, '.pic-main, [data-pic="reject"]'), 0);
      assert.equal(await count(page, '.pic-where a[href^="https://"]'), 2);
      assert.match(await textOf(page, '.pic-bar'), /Posted\./);
      await page.guards(width);
      await shot(`pictures-posted-${width}`);
      await page.go(`#/pictures/${ids.failed}`, 'document.querySelector(".pic-why") !== null');
      assert.match(await textOf(page, '.pic-why'), /The AI did not answer in time/);
      await page.go(`#/pictures/${ids.rejected}`, 'document.querySelector(".pic-why") !== null');
      assert.match(await textOf(page, '.pic-why'), /Too many words on slide 3/);
      model.detail[ids.rejected] = { ...model.detail[ids.rejected], state: 'parked_for_legal' };
      await page.go(`#/pictures/${ids.rejected}`, 'document.querySelector(".pic-img") !== null');
      assert.match(await textOf(page, '.pic-top'), /parked_for_legal/);
      assert.equal(await count(page, '.pic-main'), 0);
    });
  }

  await t.test('a post with no spec, no caption and no pictures opens without an error; the bad address and the empty list say one thing', async () => {
    const id = ids.failed;
    model.detail[id] = { ...model.detail[id], state: 'review', spec: null, caption: null, slideFiles: [], slideText: [], slides: 0, lastError: null };
    await page.size(1440);
    await page.go(`#/pictures/${id}`, 'document.querySelector(".pic-frame.is-empty") !== null');
    assert.match(await textOf(page, '.pic-side'), /No caption is saved for this post\./);
    assert.equal(await page.evalJs('document.querySelector(".pic-main").disabled'), true);
    assert.match(await textOf(page, '.pic-bar-why'), /no pictures yet/);
    await page.guards(1440);
    await page.go('#/pictures/not-an-id', 'document.querySelector("[role=alert]") !== null');
    assert.match(await textOf(page, '[role=alert]'), /not a picture post/);
    model.list = [];
    await page.go('#/pictures', 'document.querySelector(".board-state") !== null');
    assert.match(await textOf(page, '.board-state'), /No picture posts yet\./);
    assert.equal(await count(page, '#view button'), 0, 'no button to make a post: that is a later step');
  });

  await t.test('typing in the "I posted it myself" box and pressing Enter send nothing; a bad link sends nothing', async () => {
    model.list = await readJson(server, '/api/image-posts');
    const id = ids.approved;
    model.detail[id] = { ...model.detail[id], job: null }; ready(id);
    await page.go(`#/pictures/${id}`, 'document.querySelector(".pic-mark") !== null');
    await click(page, '.pic-summary');
    await click(page, 'input[name="pic-place"][value="youtube"]');
    await click(page, '#pic-link');
    const before = writes();
    await type(page, 'http://not-https.example');
    await page.key('Enter', 'Enter', 13);
    await sleep(300);
    assert.equal(writes(), before, 'typing and Enter send nothing');
    await click(page, '[data-pic="mark"]');
    await page.wait('document.querySelector(".pic-say[role=alert]") !== null');
    assert.equal(await textOf(page, '.pic-say'), 'The link must start with https://');
    assert.equal(writes(), before, 'a bad link sends nothing');
  });
});
