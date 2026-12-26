// "Change the slides" in a real browser, on the seeded throw-away server (test/v5-ui3-browser-kit.mjs) with the app's own sample posts, drawn by its own
// renderer. Every write is answered at the browser's network layer (test/v5-pictures-browser-fake.mjs) after the server's own check of the post, so nothing is
// drawn by the server and nothing leaves the laptop. No live database, no port 8787.
// Checks: opening sends nothing; a slide moves with the buttons, by drag (the mouse at 1440, a held finger at 390) and with the keyboard; one save per quiet
// moment, against the version the last answer gave; every print keeps its picture and says "Drawing"; a taped print says the app's rule; copy, take out, Undo,
// Redo, Done; text that is not saved goes out first; an approved post asks first; another line for the cover is one request with the version he saw.
// Run one at a time when the machine is free:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-pictures-arrange-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves arrange-<state>-<width>.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateImagePost } from '../src/imageposts/spec.js';
import { slidesForPost } from '../src/imageposts/slides.js';
import { seedPosts, readJson, fakeServer, okJson, refuse, windowShot } from './v5-pictures-browser-fake.mjs';
import { skip, startKit, click, answer, type, textOf, count, rectOf, focused, sleep } from './v5-ui3-browser-kit.mjs';

const SIZES = [1440, 390];
const LINES = ['The *second* made up line for this cover', 'A third line, a little longer, to see how it looks on the paper'];
const words = ({ id, ...slide }) => JSON.stringify(slide);

test('Picture posts, change the slides: move, drag, copy, take out, undo, another line for the cover: in a real browser', { skip, timeout: 800_000 }, async (t) => {
  const { seed, server, page, shot: snap } = await startKit(t, { prepare: seedPosts });
  const ids = seed.posts;
  const seen = windowShot(page);
  /** A screenshot waits for the pictures that are in view. `save` = seen: only the window, as he sees it. */
  const shot = async (name, save = snap) => { await page.wait('[...document.images].every((i) => { const r = i.getBoundingClientRect(); return r.bottom < 0 || r.top > innerHeight || i.complete; })', 10_000); await save(name); };
  const first = { list: await readJson(server, '/api/image-posts'), detail: {} };
  for (const id of Object.values(ids)) first.detail[id] = await readJson(server, `/api/image-posts/${id}`);
  first.detail[ids.review].spec.hookOptions = LINES;
  const model = structuredClone(first);
  let n = 0;

  /** The app's side of a save: its own check of the post, a new version, and the pictures gone until they are drawn. */
  const redrawn = (id, spec) => {
    const checked = validateImagePost(structuredClone(spec));
    if (!checked.ok) return refuse(422, 'validation_error', checked.issues.join('; '));
    n += 1;
    model.detail[id] = { ...model.detail[id], state: 'generating', specHash: `v${n}`, spec, caption: spec.caption, slideFiles: [], job: { id: `job_${n}`, type: 'imagepost.make', status: 'running' } };
    return okJson({ post: { id }, specHash: `v${n}`, job: { id: `job_${n}` } });
  };
  const takes = (w) => {
    const [, , , id, what] = w.route.split('/');
    const had = model.detail[id];
    if (w.body?.expectedHash !== had.specHash) return refuse(409, 'conflict', 'This post changed since you opened it');
    if (what === 'document') return redrawn(id, { ...had.spec, slides: w.body.slides, caption: w.body.caption, hashtags: w.body.hashtags });
    if (what === 'hook') { const [cover, ...rest] = had.spec.slides; return redrawn(id, { ...had.spec, slides: [{ ...cover, hook: w.body.hook }, ...rest], hookOptions: [cover.hook, ...had.spec.hookOptions.filter((h) => h !== w.body.hook)] }); }
    return refuse(404, 'not_found', 'Not in this test');
  };
  /** The drawing is done: every slide has its picture again (the one it was drawn as at first), in the order the post has now. */
  const finish = (id) => {
    const was = first.detail[id];
    const files = new Map(slidesForPost(was.spec).map((s, i) => [`${s.type}:${words({ ...s, ctaBar: undefined })}`, was.slideFiles[i]]));
    const now = model.detail[id];
    model.detail[id] = { ...now, state: 'review', job: null, slideFiles: slidesForPost(now.spec).map((s, i) => ({ ...(files.get(`${s.type}:${words({ ...s, ctaBar: undefined })}`) ?? was.slideFiles[0]), n: i + 1, type: s.type })) };
  };
  const fake = await fakeServer(page, model, takes);
  t.after(() => fake.off());
  const reset = () => { model.list = structuredClone(first.list); model.detail = structuredClone(first.detail); fake.writes.length = 0; fake.handle = takes; };
  const saves = () => fake.writes.filter((w) => w.route.endsWith('/document'));
  const order = (slides) => slides.map((s) => first.detail[ids.review].spec.slides.findIndex((x) => words(x) === words(s)) + 1);
  const prints = () => page.evalJs('[...document.querySelectorAll("[data-pr]")].map((e) => ({ src: e.querySelector("img")?.getAttribute("src") ?? null, draw: !!e.querySelector(".pic-pr-draw"), picked: e.getAttribute("aria-selected") === "true", name: e.getAttribute("aria-label") }))');
  const said = () => textOf(page, '#pic-arr-say');
  const saved = async (times) => { await page.wait('!/Not saved|Saving/.test(document.querySelector("#pic-status")?.innerText ?? "Saving")', 8000); assert.equal(saves().length, times); };
  const openPost = async (width, id) => { await page.size(width); await page.go(`#/pictures/${id}`, '!!document.querySelector(\'.pic-img\') && document.querySelector(\'.pic-img\').complete'); };
  const openDesk = async (width, id = ids.review) => { await openPost(width, id); await click(page, '[data-edit="slides"]'); await page.wait('document.querySelectorAll("[data-pr]").length > 3'); };
  const total = first.detail[ids.review].spec.slides.length;
  const srcs = first.detail[ids.review].slideFiles.map((f) => f.jpg);

  const mouse = (kind, x, y) => page.send('Input.dispatchMouseEvent', { type: kind, x, y, button: 'left', buttons: kind === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const touch = (kind, points) => page.send('Input.dispatchTouchEvent', { type: kind, touchPoints: points });
  const middle = async (i) => { const r = await rectOf(page, `[data-pr="${i}"] .pic-pr-print`); return { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w }; };
  /** Drags print `from` over print `to` the way a person does: with the mouse, or with a finger that holds first. `end` = false leaves it in the hand. */
  const drag = async (from, to, { finger = false, end = true } = {}) => {
    const a = await middle(from);
    const b = await middle(to);
    const goal = b.x + (to > from ? a.w * 0.2 : -a.w * 0.2);
    if (finger) { await touch('touchStart', [{ x: a.x, y: a.y }]); await sleep(420); } else await mouse('mousePressed', a.x, a.y);
    for (let i = 1; i <= 8; i += 1) {
      const x = a.x + ((goal - a.x) * i) / 8;
      if (finger) await touch('touchMove', [{ x, y: a.y + 3 }]); else await mouse('mouseMoved', x, a.y + 3);
      await sleep(25);
    }
    if (!end) return;
    if (finger) await touch('touchEnd', []); else await mouse('mouseReleased', goal, a.y + 3);
  };

  for (const width of SIZES) {
    const phone = width === 390;
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: phone });

    await t.test(`${width}: opening lays the slides out in order with the one he looked at picked, and sends nothing`, async () => {
      reset();
      await openPost(width, ids.review);
      await shot(`arrange-before-${width}`);
      await click(page, '[data-nav="next"]');
      await click(page, '[data-edit="slides"]');
      await page.wait(`document.querySelectorAll("[data-pr]").length === ${total}`);
      const row = await prints();
      assert.deepEqual(row.map((p) => p.src), [...srcs, null], 'the look draws its last slide as a bar on the one before it');
      assert.equal(row.findIndex((p) => p.picked), 1, 'the slide he was looking at');
      assert.match(row[0].name, /It stays in this place\.$/);
      assert.match(await focused(page), /data-pr=1/);
      assert.equal(await count(page, '.pic-post'), 0);
      assert.equal(await count(page, '#pic-bar .btn.k'), 1, 'Done is the one main button');
      assert.equal(await textOf(page, '#pic-bar .btn.k'), 'Done');
      assert.equal(await count(page, '#pic-arr [data-pic="rewrite"]'), 1, 'write it again stands with the slides');
      assert.ok(await page.evalJs('(() => { const r = document.querySelector("#pic-row-prints").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight / 2; })()'), 'the row is in view');
      const least = phone ? 44 : 40;
      assert.deepEqual(await page.evalJs(`[...document.querySelectorAll('#pic-arr button, #pic-bar button')].filter((e) => e.getBoundingClientRect().height < ${least}).map((e) => e.textContent)`), []);
      await shot(`arrange-open-${width}`);
      await page.guards(width);
      assert.equal(fake.writes.length, 0);
    });

    await t.test(`${width}: two presses on Earlier are one save; the prints keep their pictures in the new order and say "Drawing" until the new ones are there`, async () => {
      reset();
      await openDesk(width);
      await click(page, '[data-pr="3"]');
      await click(page, '[data-arr="earlier"]');
      await click(page, '[data-arr="earlier"]');
      assert.equal(await said(), 'Slide 3 is now slide 2.');
      assert.equal(await page.evalJs('document.activeElement.dataset.arr'), 'earlier', 'the button keeps the focus');
      const moved = [srcs[0], srcs[3], srcs[1], srcs[2], ...srcs.slice(4), null];
      assert.deepEqual((await prints()).map((p) => p.src), moved);
      await page.wait('document.querySelectorAll(".pic-pr-draw").length > 0', 8000);
      assert.equal(saves().length, 1);
      assert.deepEqual(order(saves()[0].body.slides), [1, 4, 2, 3, ...Array.from({ length: total - 4 }, (_, i) => i + 5)]);
      assert.equal(saves()[0].body.expectedHash, first.detail[ids.review].specHash);
      const drawing = await prints();
      assert.deepEqual(drawing.map((p) => p.src), moved, 'nothing jumps while it is drawn');
      assert.ok(drawing.slice(0, -1).every((p) => p.draw));
      assert.match(await textOf(page, '#pic-status'), /Drawing/);
      await shot(`arrange-drawing-${width}`);
      // he goes on while it is drawn: the next save is made against the version the last answer gave
      await click(page, '[data-arr="later"]');
      await page.wait(`(() => { const e = document.querySelector('#pic-status'); return e && /Drawing/.test(e.innerText); })()`, 8000);
      await sleep(1600);
      assert.deepEqual(saves().map((w) => w.body.expectedHash), [first.detail[ids.review].specHash, `v${n - 1}`]);
      finish(ids.review);
      await page.wait('document.querySelectorAll(".pic-pr-draw").length === 0 && [...document.querySelectorAll(".pic-pr img")].every((i) => i.complete && i.naturalWidth > 0)', 10_000);
      await page.guards(width);
    });

    await t.test(`${width}: a slide is dragged to another place (${phone ? 'a finger that holds first' : 'the mouse'}); a taped one says the app's rule and nothing is sent`, async () => {
      reset();
      await openDesk(width);
      const lay = await page.evalJs('scrollY');
      await drag(2, 1, { finger: phone, end: false });
      assert.equal(await count(page, '.pic-pr.is-up'), 1);
      assert.equal(await said(), 'Let go of slide 3 where it should lie.');
      assert.match(await page.evalJs('document.querySelector("[data-pr=\'1\']").style.translate'), /^[1-9]/, 'the slide that lay there makes room');
      assert.equal(await page.evalJs('document.querySelector("[data-pr=\'3\']").style.translate'), '');
      await sleep(260);
      await shot(`arrange-drag-${width}`, seen);
      if (phone) await touch('touchEnd', []); else { const m = await middle(1); await mouse('mouseReleased', m.x - m.w * 0.2, m.y + 3); }
      await page.wait('document.querySelector("#pic-arr-say").innerText === "Slide 3 is now slide 2."');
      assert.equal(await count(page, '.pic-pr.is-up, .is-dragging, #view [style]'), 0, 'nothing of the drag is left');
      assert.equal((await prints()).findIndex((p) => p.picked), 1, 'the dragged one is picked');
      await saved(1);
      assert.deepEqual(order(saves()[0].body.slides).slice(0, 3), [1, 3, 2]);
      assert.equal(await page.evalJs('scrollY'), lay, 'the page stays where it was: only the row moved');

      const at = (await prints()).map((p) => p.src);
      await drag(0, 2, { finger: phone });
      assert.equal(await said(), 'The first slide stays first.');
      await sleep(phone ? 100 : 1500);
      assert.deepEqual((await prints()).map((p) => p.src), at);
      if (!phone) { // dropped before the first slide: the rule is said while it is over the place, and it goes back
        await page.evalJs('document.querySelector("#pic-row-prints").scrollLeft = 0');
        const a = await middle(1); const b = await middle(0);
        await mouse('mousePressed', a.x, a.y);
        for (let i = 1; i <= 6; i += 1) { await mouse('mouseMoved', a.x + ((b.x - a.w - a.x) * i) / 6, a.y); await sleep(20); }
        assert.equal(await said(), 'The first slide stays first.');
        await page.key('Escape', 'Escape', 27);
        assert.equal(await count(page, '.pic-pr.is-up'), 0, 'Escape puts it back');
        await mouse('mouseReleased', b.x, a.y);
      }
      assert.equal(saves().length, 1);
      await page.guards(width);
    });

    await t.test(`${width}: copy, take out, Undo, Redo, Done; the post then shows the slide he had in his hand`, async () => {
      reset();
      await openDesk(width);
      await click(page, '[data-pr="1"]');
      await click(page, '[data-arr="copy"]');
      assert.equal(await said(), 'Slide 2 is copied. The copy is slide 3.');
      assert.equal(await count(page, '[data-pr]'), total + 1);
      await saved(1);
      assert.equal('id' in saves()[0].body.slides[2], false);
      await click(page, '[data-arr="out"]');
      assert.equal(await said(), 'Slide 3 is out. Undo puts it back.');
      assert.equal(await count(page, '[data-pr]'), total);
      await click(page, '[data-edit="undo"]');
      await page.wait(`document.querySelectorAll("[data-pr]").length === ${total + 1}`);
      await click(page, '[data-edit="redo"]');
      await page.wait(`document.querySelectorAll("[data-pr]").length === ${total}`);
      await click(page, '[data-pr="0"]');
      await click(page, '[data-arr="out"]');
      assert.equal(await said(), 'The first and the last slide stay in the post.');
      await click(page, '[data-pr="2"]');
      await click(page, '[data-arr="earlier"]');
      await click(page, '[data-edit="done"]');
      await page.wait('!!document.querySelector(".pic-post") && !document.querySelector("#pic-arr")');
      assert.match(await focused(page), /data-edit=slides/, 'the focus is back on the button he opened it with');
      await page.wait('/Drawing/.test(document.querySelector("#pic-status").innerText)', 8000);
      const strip = await page.evalJs('[...document.querySelectorAll(".pic-thumb img")].map((i) => i.getAttribute("src"))');
      assert.deepEqual(strip.slice(0, 3), [srcs[0], srcs[2], srcs[1]], 'the post shows the new order too, while it is drawn');
      assert.match(await textOf(page, '.pic-count'), /2 of/);
      await click(page, '[data-edit="open"]');
      await page.wait('!!document.querySelector(".pic-fields .pic-field")');
      const box = await page.evalJs('[...document.querySelectorAll(".pic-fields .pic-field")].map((b) => b.value)');
      assert.ok(box.length > 0 && box.every((text) => JSON.stringify(first.detail[ids.review].spec.slides[2]).includes(JSON.stringify(text).slice(1, -1))), `the text panel is on the slide he sees: ${box[0]}`);
      await page.guards(width);
    });

    await t.test(`${width}: text that is not saved goes out before the slides open; an approved post asks first`, async () => {
      reset();
      await openPost(width, ids.review);
      await click(page, '[data-edit="open"]');
      await click(page, '.pic-fields .pic-field');
      await type(page, 'Typed ');
      let release;
      fake.handle = (w) => new Promise((res) => { release = () => res(takes(w)); });
      await click(page, '[data-edit="done"]');
      await page.wait('!!document.querySelector(\'[data-edit="slides"]\')');
      await click(page, '[data-edit="slides"]');
      await page.wait('/Saving your text first/.test(document.querySelector("#pic-edit").innerText)');
      assert.equal(await count(page, '#pic-arr'), 0);
      fake.handle = takes;
      release();
      await page.wait(`document.querySelectorAll("[data-pr]").length === ${total}`);
      assert.equal(saves().length, 1);

      reset();
      const approved = ids.approved;
      await openPost(width, approved);
      await click(page, '[data-edit="unlock-slides"]');
      await page.wait('document.querySelector("#pic-edit-dialog")?.open === true');
      await answer(page, '[data-edit="unlock-stay"]');
      await page.wait('!document.querySelector("#pic-edit-dialog")');
      assert.equal(await count(page, '#pic-arr'), 0);
      await click(page, '[data-edit="unlock-slides"]');
      await answer(page, '[data-edit="unlock-go"]');
      await page.wait('!!document.querySelector("#pic-arr")');
      assert.equal(fake.writes.length, 0, 'the answer alone sends nothing');
      await click(page, '[data-pr="2"]');
      await click(page, '[data-arr="earlier"]');
      await saved(1);
      assert.equal(saves()[0].body.takeBackApproval, true);
      await page.guards(width);
    });

    await t.test(`${width}: another line for the cover: one request with the version he saw, grey while the app draws, and the old line stays to go back to`, async () => {
      reset();
      await openDesk(width);
      assert.equal(await count(page, '.pic-ln'), 2);
      await page.wait('[...document.querySelectorAll(".pic-ln-print img")].every((i) => i.complete && i.naturalWidth > 0)');
      await shot(`arrange-lines-${width}`);
      await click(page, '[data-line="0"]');
      await page.evalJs('document.querySelector(\'[data-line="1"]\').click()');
      assert.match(await focused(page), /data-line=0/, 'the focus stays on the button he pressed');
      await page.wait('/The new line is on the cover/.test(document.querySelector(".pic-ln-say").innerText)', 8000);
      assert.deepEqual(fake.writes, [{ method: 'POST', route: `/api/image-posts/${ids.review}/hook`, body: { hook: LINES[0], expectedHash: first.detail[ids.review].specHash } }]);
      const old = first.detail[ids.review].spec.slides[0].hook.replace(/\*/g, '');
      assert.equal((await textOf(page, '#pic-ln-0')).replace(/\s+/g, ' ').trim(), old.replace(/\s+/g, ' ').trim());
      assert.equal(await page.evalJs('[...document.querySelectorAll("[data-line]")].every((b) => b.getAttribute("aria-disabled") === "true")'), true);
      assert.match(await focused(page), /data-line=0/);
      finish(ids.review);
      await page.wait('![...document.querySelectorAll("[data-line]")].some((b) => b.getAttribute("aria-disabled") === "true")', 10_000);
      await page.guards(width);
    });
  }

  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await t.test('1280x720: the row, its four buttons and Done are in view together, nothing scrolls sideways', async () => {
    reset();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await page.go(`#/pictures/${ids.review}`, '!!document.querySelector(\'[data-edit="slides"]\')');
    await click(page, '[data-edit="slides"]');
    await page.wait('document.querySelectorAll("[data-pr]").length > 3');
    const boxes = await page.evalJs(`(() => { const r = (q) => { const { top, bottom } = document.querySelector(q).getBoundingClientRect(); return { top, bottom }; }; return { row: r('#pic-row-prints'), tools: r('.pic-slipline'), bar: r('#pic-bar') }; })()`);
    assert.ok(boxes.row.top >= 0 && boxes.tools.bottom <= boxes.bar.top, JSON.stringify(boxes));
    await shot('arrange-open-1280');
    await page.guards(1280);
  });

  await t.test('1440: another tab moved the slides too: both orders are named, he picks one, and the focus stays on the desk', async () => {
    reset();
    await openDesk(1440);
    const was = first.detail[ids.review];
    model.detail[ids.review] = { ...structuredClone(was), specHash: 'other-tab', spec: { ...structuredClone(was.spec), slides: [0, 2, 1, ...was.spec.slides.keys()].filter((k, i, all) => all.indexOf(k) === i).map((k) => structuredClone(was.spec.slides[k])), caption: 'Words from the other tab' } };
    finish(ids.review);
    fake.handle = () => refuse(409, 'conflict', 'This post changed since you opened it', 'Reload the post');
    await click(page, '[data-pr="0"]');
    await click(page, '[data-pr="1"]');
    await click(page, '[data-arr="copy"]');
    await page.wait('!!document.querySelector("#pic-conflict")', 10_000);
    await shot('arrange-conflict-1440');
    fake.handle = takes;
    await click(page, '[data-edit="keep"]');
    await page.wait('!document.querySelector("#pic-conflict")');
    assert.match(await focused(page), /data-pr=/, 'the focus is on the slide in his hand');
    await saved(2);
    assert.equal(saves()[1].body.expectedHash, 'other-tab');
    assert.equal(saves()[1].body.slides.length, total + 1);
    await page.guards(1440);
  });

  await t.test('1440: the keyboard alone: the arrows pick, Earlier moves and keeps the focus, Ctrl+Z puts it back', async () => {
    reset();
    await openPost(1440, ids.review);
    await page.evalJs('document.querySelector(\'[data-edit="slides"]\').focus()');
    await page.key('Enter', 'Enter', 13);
    await page.wait('document.activeElement?.dataset?.pr === "0"');
    for (let i = 0; i < 2; i += 1) await page.key('ArrowRight', 'ArrowRight', 39);
    assert.match(await focused(page), /data-pr=2/);
    await page.key('Tab', 'Tab', 9);
    assert.match(await focused(page), /data-arr=earlier/);
    await page.key('Enter', 'Enter', 13);
    assert.equal(await said(), 'Slide 3 is now slide 2.');
    await page.key('Enter', 'Enter', 13);
    assert.equal(await said(), 'The first slide stays first.');
    assert.match(await focused(page), /data-arr=earlier/);
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 2 });
    await page.wait(`JSON.stringify([...document.querySelectorAll("[data-pr] img")].map((i) => i.getAttribute("src"))) === ${JSON.stringify(JSON.stringify(srcs))}`);
  });
});
