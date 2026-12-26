// UI3 step 9 (S4): changing the text of a picture post, in a real browser, on the seeded throw-away server (test/v5-ui3-browser-kit.mjs).
// Reads come from copies of the server's own answers; every write is answered at the browser's network layer by this file (test/v5-pictures-browser-fake.mjs),
// so nothing reaches the publish routes or a real platform. The fake mirrors the server's save rules: the version he saw (expectedHash), the approval lock,
// 202 when the slides changed (a redraw is queued) and 200 when only the caption changed. No live database, no port 8787. Synthetic text only.
// Checks: quiet by default; one save per pause with the version he saw; Saving, Drawing the new pictures, Saved in words; the old pictures stay dimmed;
// a caption-only change does not redraw; a Hinglish line in Devanagari and Latin survives a reload, undo twice and redo once; an approved post is locked until
// he agrees; a second tab's change keeps his text and lets him choose; the two-tab Approve; a held answer after leaving paints nothing; the leave question;
// the box he types in is not covered at 390 with the keyboard open. Screenshots only with ASM_SHOTS_DIR.
// Run one at a time when the machine is free:
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-pictures-edit-browser.test.js
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { seedPosts, readJson, fakeServer, okJson, refuse } from './v5-pictures-browser-fake.mjs';
import { skip, startKit, click, answer, type, textOf, count, rectOf, sleep } from './v5-ui3-browser-kit.mjs';

const SIZES = [1440, 390];
const LATIN = 'AI se kaam karo, time bachao';
const DEVA = ' \u0906\u091c \u0915\u093e \u0938\u092c\u0915';
const CHANGED = 'This post changed since you opened it';

test('Picture posts: changing the text, in a real browser', { skip, timeout: 900_000 }, async (t) => {
  const { seed, server, page, shot } = await startKit(t, { prepare: seedPosts });
  const ids = seed.posts;
  const model = { list: await readJson(server, '/api/image-posts'), detail: {} };
  for (const id of Object.values(ids)) model.detail[id] = await readJson(server, `/api/image-posts/${id}`);
  const initial = structuredClone(model);
  let hashes = 0;
  const reset = () => { model.list = structuredClone(initial.list); model.detail = structuredClone(initial.detail); hashes = 0; };
  const idOf = (w) => w.route.split('/')[3];
  const change = (id, patch) => { model.detail[id] = { ...model.detail[id], ...patch }; };
  const trimmed = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.map(trimmed) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimmed(x)])) : v);
  const finishDraw = (id) => change(id, { state: 'review', job: null, slideFiles: initial.detail[id].slideFiles, slideText: initial.detail[id].slideText });
  const drawJob = { id: 'job_synthetic', type: 'imagepost.make', status: 'running' };
  /** What the server does with a save of the whole text (src/web/api-imageposts.js PUT .../document). */
  const save = (w) => {
    const id = idOf(w), d = model.detail[id];
    if (w.body.expectedHash !== d.specHash) return refuse(409, 'conflict', CHANGED);
    if (d.state === 'approved' && !w.body.takeBackApproval) return refuse(409, 'conflict', 'This post is approved, saving takes the approval back');
    const slides = trimmed(w.body.slides); // the server trims every line and the caption
    const redraw = JSON.stringify(slides) !== JSON.stringify(d.spec.slides);
    const spec = { ...d.spec, slides, caption: w.body.caption.trim(), hashtags: w.body.hashtags };
    const specHash = `h${++hashes}`;
    const text = { caption: `${spec.caption}\n\n${spec.hashtags.join(' ')}` };
    // like the server: new slides empty the stored pictures and the post is 'generating' until the redraw is done
    change(id, { spec, specHash, ...text, ...(redraw ? { state: 'generating', slideFiles: [], slideText: [], job: drawJob } : { state: d.state === 'approved' ? 'review' : d.state, job: null }) });
    return { status: redraw ? 202 : 200, json: { ok: true, data: { post: { id }, specHash, job: redraw ? drawJob : null }, error: null } };
  };
  const standard = (w) => {
    if (w.route.endsWith('/document')) return save(w);
    if (w.route.endsWith('/approve')) { change(idOf(w), { state: 'approved' }); return okJson({}); }
    return refuse(404, 'not_found', 'Not in this test');
  };
  const fake = await fakeServer(page, model, standard);
  t.after(() => fake.off());
  await page.send('Page.enable');
  page.on('Page.javascriptDialogOpening', () => { page.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
  const puts = () => fake.writes.filter((w) => w.route.endsWith('/document'));
  const status = () => textOf(page, '#pic-status');
  const open = async (id, width) => {
    reset(); fake.handle = standard; fake.writes.length = 0;
    await page.size(width);
    await page.go(`#/pictures/${id}`, 'document.querySelector(".pic-img")?.complete && document.querySelector(".pic-img").naturalWidth > 0');
  };
  const openFields = async () => { await click(page, '[data-edit="open"]'); await page.wait('document.querySelector(".pic-fields .pic-field") !== null'); };
  const replaceIn = async (sel, text) => { await click(page, sel); await page.evalJs(`document.querySelector(${JSON.stringify(sel)}).select()`); await type(page, text); };
  /** A picture of what he sees on the screen (not the whole page, where the sticky bar would sit in the middle): scrolls `selector` into view first. Saved only with ASM_SHOTS_DIR. */
  const look = async (name, selector = null, block = 'start') => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    await page.evalJs(selector ? `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: '${block}' })` : 'window.scrollTo(0, 0)');
    await sleep(250);
    const image = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const firstField = '.pic-fields .pic-field';
  const ctrl = async (k, code, keyCode) => { for (const kind of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type: kind, key: k, code, windowsVirtualKeyCode: keyCode, modifiers: 2 }); };

  for (const width of SIZES) {
    await t.test(`${width}: the text is quiet until he asks; one save after a pause carries the version he saw; Saving, Drawing the new pictures and Saved are said in words; the old pictures stay dimmed`, async () => {
      const id = ids.review;
      await open(id, width);
      assert.equal(await count(page, '.pic-field'), 0, 'no box until he asks');
      assert.equal(await textOf(page, '[data-edit="open"]'), 'Change the text');
      await openFields();
      assert.equal(await count(page, '.pic-main, [data-pic="reject"]'), 0, 'while editing, the bar holds no Approve and no Reject');
      assert.deepEqual(await page.evalJs('[...document.querySelectorAll(".pic-bar button")].map((b) => b.dataset.edit)'), ['done']);
      assert.match(await textOf(page, '.pic-fields legend'), /^text on slide 1 of 5$/i);
      assert.equal(await count(page, '.pic-count'), 1, 'one slide total, in one place');
      assert.doesNotMatch(await textOf(page, '.pic-edit'), /Slide \d of \d/);
      assert.match(await textOf(page, '#pic-count'), /^\d[\d,]* of 2,200 characters, hashtags included/);
      assert.match(await textOf(page, '.pic-fields'), /Put \*stars\* round a word to mark it yellow\./);
      assert.deepEqual(await page.evalJs('[...document.querySelectorAll(".pic-fields .pic-field")].filter((e) => e.scrollHeight > e.clientHeight + 1).length'), 0, 'no line is cut off');
      assert.deepEqual(await page.evalJs('[...document.querySelectorAll(".pic-thumb img")].filter((i) => !(i.complete && i.naturalWidth > 0)).length'), 0, 'every small picture loads');
      for (const h of await page.evalJs('[...document.querySelectorAll(".pic-page button, .pic-page .pic-field")].map((e) => e.getBoundingClientRect().height)')) assert.ok(h >= (width === 390 ? 44 : 36), `target ${h}`);
      await shot(`pictures-edit-open-${width}`);
      await look(`editor-open-${width}`, '.pic-edit');
      assert.equal(fake.writes.length, 0, 'opening the box sends nothing');
      let release; const held = new Promise((r) => { release = r; });
      fake.handle = (w) => (w.route.endsWith('/document') ? held.then(() => save(w)) : standard(w));
      const seen = model.detail[id].specHash;
      await click(page, firstField);
      await page.evalJs(`document.querySelector(${JSON.stringify(firstField)}).select()`);
      for (const part of [LATIN.slice(0, 8), LATIN.slice(8, 16), LATIN.slice(16)]) { await type(page, part); await sleep(150); }
      assert.equal(puts().length, 0, 'typing sends nothing until he pauses');
      assert.match(await status(), /Not saved yet/);
      await page.wait('/^Saving/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
      await sleep(300);
      assert.equal(puts().length, 1, 'one save for the whole burst, never one per key');
      assert.equal(puts()[0].body.expectedHash, seen);
      assert.ok(JSON.stringify(puts()[0].body.slides[0]).includes(LATIN), 'the newest text');
      const bar = await page.evalJs('(() => { const r = document.querySelector(".pic-bar").getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; })()');
      assert.ok(bar.bottom <= bar.h + 1 && bar.top >= 0, `the editing bar is in view while it says Saving: ${JSON.stringify(bar)}`);
      await shot(`pictures-edit-saving-${width}`);
      await look(`editor-typing-saving-${width}`, '.pic-edit');
      await click(page, '[data-edit="done"]');
      await page.wait('document.querySelector(".pic-main") !== null');
      assert.equal(await page.evalJs('document.querySelector(".pic-main").disabled'), true, 'Approve is off while text is not saved');
      assert.equal(await textOf(page, '.pic-bar-why'), 'Your last change is not saved yet. Wait for Saved.');
      assert.equal(await count(page, '[data-edit="done"]'), 0, 'Approve and Reject are back after Done');
      release();
      await page.wait('/Drawing the new pictures/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
      assert.ok((await count(page, '.pic-frame.is-dimmed')) === 1 && (await count(page, '.pic-thumb')) >= 4, 'the old pictures stay, dimmed');
      await shot(`pictures-edit-drawing-${width}`);
      await look(`editor-drawing-${width}`);
      finishDraw(id);
      await page.wait('/^Saved\\./.test(document.querySelector("#pic-status")?.innerText ?? "") && document.querySelector(".pic-frame.is-dimmed") === null', 15_000);
      await look(`editor-saved-${width}`);
      await page.guards(width);
      assert.equal(puts().length, 1);
    });
  }

  await t.test('a caption-only change is saved without drawing again: the same pictures stay on the page', async () => {
    const id = ids.review;
    await open(id, 1440);
    await openFields();
    const picture = await page.evalJs('document.querySelector(".pic-img").getAttribute("src")');
    await replaceIn('#pic-f-caption', 'Caption only, no new pictures');
    await page.wait('/Saved\\./.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    assert.equal(puts().length, 1);
    assert.equal(puts()[0].body.caption, 'Caption only, no new pictures');
    assert.deepEqual(puts()[0].body.slides, initial.detail[id].spec.slides, 'the slides are sent as they were');
    assert.equal(await page.evalJs('document.querySelector(".pic-img").getAttribute("src")'), picture, 'the same picture');
    assert.equal(await count(page, '.pic-frame.is-dimmed'), 0, 'never dimmed: nothing was drawn again');
    assert.equal(model.detail[id].state, 'review');
    assert.doesNotMatch(await status(), /Drawing/);
    await page.guards(1440);
  });

  await t.test('a Hinglish line in Latin and Devanagari: pause, reload, undo twice, redo once; every undo is one normal save; the server ends with the right text', async () => {
    const id = ids.review;
    await open(id, 1440);
    await openFields();
    const original = JSON.stringify(model.detail[id].spec.slides[0]);
    await replaceIn(firstField, LATIN);
    await page.wait('/Saved\\.|Drawing/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    finishDraw(id);
    await sleep(1500); // a pause: it is one step of history
    await click(page, firstField);
    await page.key('End', 'End', 35);
    await type(page, DEVA);
    await page.wait('(document.querySelector("#pic-status")?.innerText ?? "").length > 0 && !/Not saved yet|Saving/.test(document.querySelector("#pic-status").innerText)', 8000);
    assert.equal(puts().length, 2);
    assert.ok(JSON.stringify(puts()[1].body.slides[0]).includes(DEVA.trim()), 'the Devanagari words reach the server');
    finishDraw(id);
    await sleep(800);
    await page.go(`#/pictures/${id}`, 'document.querySelector(".pic-img")?.complete');
    await openFields();
    assert.equal(await page.evalJs(`document.querySelector(${JSON.stringify(firstField)}).value`), LATIN + DEVA, 'after the reload the saved text shows');
    await click(page, '[data-edit="undo"]');
    await sleep(300);
    assert.match(await page.evalJs('document.activeElement?.dataset?.edit ?? "page start"'), /^(undo|redo)$/, 'the focus stays on Undo or Redo, never the page start');
    await page.wait('!/Saving|Not saved yet/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    await sleep(700);
    assert.equal(puts().length, 3, 'the first undo is one normal save');
    finishDraw(id);
    await page.wait('!document.querySelector("[data-edit=undo]").disabled', 8000);
    await click(page, '[data-edit="undo"]');
    await sleep(2500);
    assert.equal(puts().length, 4, 'the second undo is one normal save');
    assert.equal(JSON.stringify(model.detail[id].spec.slides[0]), original, 'two undos bring the first version back');
    finishDraw(id);
    await page.evalJs('document.activeElement && document.activeElement.blur()');
    await ctrl('y', 'KeyY', 89);
    await sleep(2500);
    assert.equal(puts().length, 5, 'Ctrl+Y outside a box is one redo, one save');
    assert.ok(JSON.stringify(model.detail[id].spec.slides[0]).includes(LATIN), 'the redone text is on the server');
    assert.ok(!JSON.stringify(model.detail[id].spec.slides[0]).includes(DEVA.trim()), 'and not the text that was undone twice');
    await page.guards(1440);
  });

  for (const width of SIZES) {
    await t.test(`${width}: a change from another tab keeps his text on screen, shows what changed, lets him choose, and never retries by itself`, async () => {
      const id = ids.review;
      await open(id, width);
      await openFields();
      const theirs = structuredClone(model.detail[id].spec);
      const field = await page.evalJs(`document.querySelector(${JSON.stringify(firstField)}).dataset.field`);
      change(id, { specHash: 'h-other-tab', spec: { ...theirs, caption: 'Changed in the other tab' } });
      await replaceIn(firstField, 'My own line');
      await page.wait('document.querySelector(".pic-conflict") !== null', 10_000);
      assert.equal(await page.evalJs(`document.querySelector(${JSON.stringify(firstField)}).value`), 'My own line', 'his text stays');
      assert.match(await textOf(page, '.pic-conflict'), /This post changed since you opened it/);
      assert.match(await textOf(page, '.pic-conflict'), /My own line/);
      assert.match(await textOf(page, '.pic-conflict'), /Changed in the other tab/);
      assert.match(await textOf(page, '.pic-conflict'), /Keep my version saves all the text and the order of the slides as you see them here\. That also replaces anything the other change touched/);
      assert.equal(await page.evalJs('document.activeElement.id'), 'pic-conflict', 'the changed post is brought into view with the focus');
      const cf = await rectOf(page, '.pic-conflict'), fl = await rectOf(page, firstField);
      assert.ok(cf.y < fl.y, 'the conflict box is above the fields');
      assert.equal(await count(page, '.pic-main'), 0, 'no Approve over his choice');
      const before = puts().length;
      await sleep(2500);
      assert.equal(puts().length, before, 'no blind retry');
      await shot(`pictures-edit-conflict-${width}`);
      await look(`editor-conflict-${width}`, '.pic-conflict');
      await click(page, '[data-edit="keep"]');
      await page.wait('document.querySelector(".pic-conflict") === null', 8000);
      await sleep(1500);
      assert.equal(await page.evalJs('document.activeElement?.classList?.contains("pic-field")'), true, 'after the choice the focus is on the first box, not the page start');
      assert.equal(puts().length, before + 1, 'Keep my version is one new save');
      assert.equal(puts().at(-1).body.expectedHash, 'h-other-tab', 'against the version the server holds now');
      assert.ok(JSON.stringify(puts().at(-1).body.slides[0]).includes('My own line'), field);
      await page.guards(width);
    });

    await t.test(`${width}: an approved post is locked; Change it asks first and sends nothing; only then the save carries takeBackApproval`, async () => {
      const id = ids.approved;
      await open(id, width);
      await page.wait('document.querySelector(".pic-lock") !== null');
      assert.equal(await count(page, '.pic-fields .pic-field'), 0, 'no box while it is locked');
      await look(`editor-approved-locked-${width}`);
      await click(page, '[data-edit="unlock"]');
      await page.wait('document.querySelector("dialog#pic-edit-dialog[open]") !== null');
      assert.match(await textOf(page, '#pic-edit-dialog'), /takes your approval back/);
      await shot(`pictures-edit-approved-question-${width}`);
      await look(`editor-approved-question-${width}`);
      assert.equal(fake.writes.length, 0, 'the question sends nothing');
      await answer(page, '[data-edit="unlock-stay"]');
      await page.wait('document.querySelector("#pic-edit-dialog") === null');
      assert.equal(fake.writes.length, 0, 'Leave it approved sends nothing');
      await sleep(700);
      await click(page, '[data-edit="unlock"]');
      await page.wait('document.querySelector("dialog#pic-edit-dialog[open]") !== null');
      await answer(page, '[data-edit="unlock-go"]');
      await page.wait('document.querySelector(".pic-fields .pic-field") !== null');
      assert.equal(fake.writes.length, 0, 'agreeing alone sends nothing');
      await replaceIn(firstField, 'Changed after taking approval back');
      await page.wait('/Saved\\.|Drawing/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
      assert.equal(puts().length, 1);
      assert.equal(puts()[0].body.takeBackApproval, true);
      await page.guards(width);
    });
  }

  await t.test('a posted post and a post with no text saved are read only, with the reason in words', async () => {
    await open(ids.posted, 1440);
    assert.equal(await count(page, '[data-edit="open"]'), 0);
    assert.match(await textOf(page, '.pic-page'), /so its text cannot change/);
    model.detail[ids.failed] = { ...initial.detail[ids.failed], state: 'review', spec: null };
    await page.go(`#/pictures/${ids.failed}`, 'document.querySelector(".pic-frame") !== null');
    assert.equal(await count(page, '[data-edit="open"]'), 0);
    assert.equal(fake.writes.length, 0);
  });

  await t.test('the two-tab Approve: the page loads the new version, says so, sends nothing more; coming back to the tab refreshes the page', async () => {
    const id = ids.review;
    await open(id, 1440);
    fake.handle = (w) => {
      if (!w.route.endsWith('/approve')) return standard(w);
      change(id, { specHash: 'h-other-tab', caption: 'Changed in the other tab' });
      return refuse(409, 'conflict', 'This post changed since you looked at it');
    };
    await click(page, '[data-pic="approve"]');
    await page.wait('/This post changed\\. Look at it again\\./.test(document.querySelector(".pic-say")?.innerText ?? "")', 8000);
    assert.equal(fake.writes.length, 1);
    assert.equal(fake.writes[0].body.expectedHash, initial.detail[id].specHash, 'the version he had looked at');
    await sleep(1500);
    assert.equal(fake.writes.length, 1, 'no retry by itself');
    assert.match(await textOf(page, '.pic-page'), /Changed in the other tab/, 'the new version is on the page');
    change(id, { caption: 'Changed once more' });
    await page.evalJs('document.dispatchEvent(new Event("visibilitychange"))');
    await page.wait('/Changed once more/.test(document.querySelector(".pic-page")?.innerText ?? "")', 8000);
    assert.equal(fake.writes.length, 1, 'refreshing reads only');
  });

  await t.test('an answer that arrives after he left the page paints nothing over the next page', async () => {
    const id = ids.review;
    await open(id, 1440);
    let release; const held = new Promise((r) => { release = r; });
    fake.handle = (w) => (w.route.endsWith('/approve') ? held.then(() => standard(w)) : standard(w));
    await click(page, '[data-pic="approve"]');
    await sleep(300);
    assert.equal(fake.writes.length, 1, 'the request is out and its answer is held');
    await page.evalJs('location.hash = "#/pictures"');
    await page.wait('document.querySelectorAll(".pic-row").length > 0');
    release();
    await sleep(1000);
    assert.ok((await count(page, '.pic-row')) > 0, 'the list is still the page');
    assert.equal(await count(page, '.pic-frame'), 0, 'the picture page did not paint over it');
    assert.equal(await count(page, 'dialog[open]'), 0);
    assert.doesNotMatch(await textOf(page, '#view'), /Approved\./);
  });

  await t.test('leaving with text that is not saved asks first; staying keeps it; a reload brings the typed text back', async () => {
    const id = ids.review;
    await open(id, 1440);
    await openFields();
    fake.handle = (w) => (w.route.endsWith('/document') ? refuse(422, 'invalid', 'The post is not valid: slides.0.hook: Too big: expected string to have <=80 characters') : standard(w));
    await replaceIn(firstField, 'Text the server will not take');
    await page.wait('/^Not saved\\./.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    assert.match(await status(), /Slide 1, Hook is too long/);
    assert.equal(await count(page, '[data-edit="retry"]'), 0, 'no Try again: the same text would be refused again');
    await sleep(800);
    await page.evalJs('location.hash = "#/pictures"');
    await page.wait('document.querySelector("dialog#pic-edit-dialog[open]") !== null');
    assert.match(await textOf(page, '#pic-edit-dialog'), /Leave without saving/);
    await answer(page, '[data-edit="leave-stay"]');
    await page.wait('document.querySelector("#pic-edit-dialog") === null');
    assert.equal(await page.evalJs('location.hash'), `#/pictures/${id}`, 'still on the post');
    assert.equal(await page.evalJs(`document.querySelector(${JSON.stringify(firstField)}).value`), 'Text the server will not take');
    await page.send('Page.reload'); // a real reload: the browser's own leave prompt is accepted (a person pressing Reload)
    await page.wait('document.querySelector(".pic-img")?.complete');
    await page.wait(`document.querySelector(${JSON.stringify(firstField)}) !== null`);
    assert.equal(await page.evalJs(`document.querySelector(${JSON.stringify(firstField)}).value`), 'Text the server will not take', 'typed text survives a reload');
    assert.match(await textOf(page, '.pic-page'), /unsaved text from earlier was brought back/);
    await sleep(2200); // the brought-back text goes out by itself once, and the server refuses it again
    const sent = puts().length;
    await page.evalJs('location.hash = "#/pictures"');
    await page.wait('document.querySelector("dialog#pic-edit-dialog[open]") !== null');
    await answer(page, '[data-edit="leave-go"]');
    await page.wait('document.querySelectorAll(".pic-row").length > 0');
    await sleep(1500);
    assert.equal(puts().length, sent, 'Leave and lose it sends nothing');
  });

  await t.test('a save and the polls while the pictures are drawn never replace the box he types in; a Hindi word being composed is not cut; his trailing space stays', async () => {
    const id = ids.review;
    await open(id, 1440);
    await openFields();
    await click(page, '#pic-f-caption');
    await page.evalJs('window.__box = document.querySelector("#pic-f-caption"); window.__box.select()');
    await type(page, 'Caption that ends with a space ');
    await page.evalJs('window.__ok = () => ({ same: document.querySelector("#pic-f-caption") === window.__box, focus: document.activeElement === window.__box })');
    await page.wait('/Saved\\./.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    await sleep(500);
    assert.deepEqual(await page.evalJs('window.__ok()'), { same: true, focus: true }, 'after the save: the same box, still in use');
    assert.equal(await page.evalJs('window.__box.value'), 'Caption that ends with a space ', 'the server trimmed it; the box keeps his space');
    // a slide save starts a redraw: the page changes around the box (dimmed pictures, status), and the polls go on every 3 seconds
    await click(page, firstField);
    await page.evalJs('window.__line = document.querySelector(' + JSON.stringify(firstField) + '); window.__line.select()');
    await type(page, 'AI se kaam');
    await page.wait('document.querySelector(".pic-frame.is-dimmed") !== null', 10_000);
    const typedSoFar = await page.evalJs('window.__line.value');
    await page.send('Input.imeSetComposition', { text: '\u0928\u092e\u0938', selectionStart: 3, selectionEnd: 3 });
    await sleep(4500); // a poll passes, and the save of what was typed
    const during = await page.evalJs('({ same: document.querySelector(' + JSON.stringify(firstField) + ') === window.__line, focus: document.activeElement === window.__line, value: window.__line.value, caret: window.__line.selectionStart })');
    assert.equal(during.same, true, 'the very same box after a save and a poll');
    assert.equal(during.focus, true);
    assert.ok(during.value.includes('\u0928\u092e\u0938'), 'the composition is still in the box: ' + during.value);
    assert.equal(during.caret, during.value.length, 'caret unmoved');
    assert.ok(typedSoFar.startsWith('AI se kaam'));
    await page.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    finishDraw(id);
    await sleep(3800);
    assert.equal(await page.evalJs('document.querySelector(' + JSON.stringify(firstField) + ') === window.__line'), true, 'and after the drawing is done');
    await page.guards(1440);
  });

  for (const width of SIZES) {
    await t.test(`${width}: a refused text is said in simple English with the place, at its own box, with the count; Approve says what to fix; fixing it saves by itself`, async () => {
      const id = ids.review;
      await open(id, width);
      await openFields();
      fake.handle = (w) => (w.route.endsWith('/document') ? refuse(422, 'invalid', 'The post is not valid: slides.0.hook: Too big: expected string to have <=80 characters') : standard(w));
      const long = 'AI ne police ko jhoothi murder tip bheji, aur company ko do mahine baad pata chala, bahut der se';
      await replaceIn('#pic-f-slide-0-hook', long.slice(0, 92));
      await page.wait('/^Not saved\\./.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
      assert.equal(await status(), 'Not saved. Slide 1, Hook is too long: 92 of 80 characters. Fix it and it saves by itself.');
      assert.equal(await textOf(page, '[data-note="slide-0-hook"]'), 'Too long: 92 of 80 characters');
      assert.equal(await count(page, '[data-edit="retry"]'), 0, 'no Try again: the same text would be refused again');
      const all = await textOf(page, '#view');
      assert.doesNotMatch(all, /Too big|expected string|slides\.0|<=80/);
      await look(`editor-refused-${width}`, '#pic-f-slide-0-hook', 'center');
      await click(page, '[data-edit="done"]');
      await page.wait('document.querySelector(".pic-main") !== null');
      await page.wait('/^Fix the text first/.test(document.querySelector(".pic-bar-why")?.innerText ?? "")', 8000);
      assert.equal(await textOf(page, '.pic-bar-why'), 'Fix the text first: Slide 1, Hook is too long: 92 of 80 characters.');
      await openFields();
      fake.handle = standard;
      await replaceIn('#pic-f-slide-0-hook', 'AI ne police ko jhoothi tip bheji');
      await page.wait('/Saved/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
      assert.equal(await count(page, '[data-note="slide-0-hook"] .bad'), 0, 'the note is gone');
      await page.guards(width);
    });
  }

  await t.test('with no pictures yet the text panel walks over the slides by itself and the last slide can be changed', async () => {
    const id = ids.review;
    await open(id, 1440);
    change(id, { slideFiles: [], slideText: [] });
    await page.go(`#/pictures/${id}`, 'document.querySelector(".pic-frame.is-empty") !== null');
    await openFields();
    assert.match(await textOf(page, '.pic-fields legend'), /^text on slide 1 of 5$/i);
    assert.equal(await page.evalJs('document.querySelector("[data-edit=text-prev]").disabled'), true);
    for (let i = 0; i < 4; i += 1) { await click(page, '[data-edit="text-next"]'); await sleep(600); }
    assert.match(await textOf(page, '.pic-fields legend'), /^text on slide 5 of 5$/i);
    assert.equal(await page.evalJs('document.querySelector("[data-edit=text-next]").disabled'), true);
    assert.equal(await page.evalJs('document.activeElement?.dataset?.edit ?? "page start"'), 'text-prev', 'the focus moved to the other button, not the page start');
    await replaceIn('.pic-fields .pic-field', 'Last slide changed');
    await page.wait('/Saved|Drawing/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    assert.ok(JSON.stringify(puts()[0].body.slides[4]).includes('Last slide changed'));
    finishDraw(id);
  });

  await t.test('text brought back after a reload opens on the slide it was typed on', async () => {
    const id = ids.review;
    await open(id, 1440);
    await click(page, '.pic-thumb[data-slide="1"]');
    await openFields();
    fake.handle = (w) => (w.route.endsWith('/document') ? refuse(422, 'invalid', 'The post is not valid: slides.1.quote: Too small: expected string to have >=1 characters') : standard(w));
    await replaceIn('.pic-fields .pic-field', 'Typed on the second slide');
    await page.wait('/^Not saved\\./.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    await sleep(800);
    await page.send('Page.reload');
    await page.wait('document.querySelector(".pic-fields .pic-field") !== null');
    await page.wait('document.querySelector(".pic-thumb[aria-current]") !== null');
    assert.equal(await page.evalJs('document.querySelector(".pic-thumb[aria-current]")?.dataset.slide'), '1', 'the page is on slide 2');
    assert.equal(await page.evalJs('document.querySelector(".pic-fields .pic-field").value'), 'Typed on the second slide');
    await sleep(1500); // the brought-back text goes out by itself and is refused again
    await page.evalJs('location.hash = "#/pictures"');
    await page.wait('document.querySelector("dialog#pic-edit-dialog[open]") !== null');
    await answer(page, '[data-edit="leave-go"]');
    await page.wait('document.querySelectorAll(".pic-row").length > 0');
  });

  await t.test('a change from another tab, with nothing of his own unsaved, shows in the box he has the focus in (same box, caret kept); his next key saves on top of it', async () => {
    const id = ids.review;
    await open(id, 1440);
    await openFields();
    const sel = JSON.stringify(firstField);
    await click(page, firstField);
    await page.evalJs(`window.__b = document.querySelector(${sel}); window.__b.setSelectionRange(2, 2)`);
    const name = await page.evalJs('window.__b.dataset.field');
    const key = name.replace(/^slide-0-/, '');
    const before = await page.evalJs('window.__b.value');
    const slides = structuredClone(model.detail[id].spec.slides);
    slides[0][key] = `${before} (tab 2)`;
    change(id, { specHash: 'h-other-tab', spec: { ...model.detail[id].spec, slides } });
    await page.evalJs('document.dispatchEvent(new Event("visibilitychange"))'); // back on this tab: the page reads the post again
    await page.wait('window.__b.value.endsWith("(tab 2)")', 10_000);
    const now = await page.evalJs(`({ same: document.querySelector(${sel}) === window.__b, focus: document.activeElement === window.__b, caret: window.__b.selectionStart })`);
    assert.deepEqual(now, { same: true, focus: true, caret: 2 }, 'the same box, still in use, the caret where it was');
    assert.equal(await count(page, '.pic-conflict'), 0, 'nothing of his was unsaved: no question');
    await type(page, 'X');
    await page.wait('/Saved|Drawing/.test(document.querySelector("#pic-status")?.innerText ?? "")', 8000);
    const sent = puts().at(-1).body;
    assert.equal(sent.expectedHash, 'h-other-tab');
    assert.equal(sent.slides[0][key], `${before.slice(0, 2)}X${before.slice(2)} (tab 2)`, 'the other tab\'s change is kept');
  });

  await t.test('390 with the keyboard open: the box he types in is in view and not under the bottom bar', async () => {
    const id = ids.review;
    await open(id, 390);
    await openFields();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 420, deviceScaleFactor: 1, mobile: true });
    for (const sel of [firstField, '#pic-f-caption']) {
      await page.evalJs(`window.scrollTo(0, 0); document.querySelector(${JSON.stringify(sel)}).focus()`); // the browser brings a box that gets the focus into view
      await sleep(300);
      const box = await rectOf(page, sel);
      const bar = await page.evalJs('(() => { const r = document.querySelector(".pic-bar").getBoundingClientRect(); return { y: r.y }; })()');
      assert.ok(box.y >= 0 && box.y + box.h <= 420, `${sel} is in view: ${JSON.stringify(box)}`);
      assert.ok(box.y + box.h <= bar.y, `${sel} is not under the bar (${JSON.stringify({ box, bar })})`);
    }
    await page.size(390);
    await page.guards(390);
  });
});
