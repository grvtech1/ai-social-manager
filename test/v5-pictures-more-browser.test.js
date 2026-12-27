// The second half of picture posts in a real browser: share, a real photo, his own picture, a small-letters note, the AI label, the morning drafts, an
// imported design and one single picture. The seeded posts are drawn by the app's own renderer; every /api/image-posts request is answered by the test
// (the file upload and the settings go to the throw-away server). Synthetic samples only; the photo search and the clipboard never leave the page.
import assert from 'node:assert/strict';
import test from 'node:test';
import { click, count, focused, skip, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';
import { fakeServer, okJson, readJson, refuse, seedPosts, windowShot } from './v5-pictures-browser-fake.mjs';
import { MORE } from '../public/v5/strings/en.pictures-more.js';

const SIZES = [1440, 390];

test('Picture posts, second half, in a real browser', { skip, timeout: 900_000 }, async (t) => {
  const { seed, server, page } = await startKit(t, { prepare: seedPosts });
  const ids = seed.posts;
  const model = { list: await readJson(server, '/api/image-posts'), detail: { options: await readJson(server, '/api/image-posts/options') } };
  for (const id of Object.values(ids)) model.detail[id] = await readJson(server, `/api/image-posts/${id}`);
  const initial = structuredClone(model);
  const change = (id, patch) => { model.detail[id] = { ...model.detail[id], ...patch }; };
  const standard = () => refuse(404, 'not_found', 'Not in this test');
  const fake = await fakeServer(page, model, standard);
  t.after(() => fake.off());
  const shot = windowShot(page);

  const q = JSON.stringify;
  const ready = 'document.querySelector(".pic-img")?.complete && document.querySelector(".pic-img").naturalWidth > 0';
  const reset = () => { model.list = structuredClone(initial.list); model.detail = structuredClone(initial.detail); fake.handle = standard; fake.pass = () => false; fake.writes.length = 0; };
  const open = async (id, width, patch = {}) => {
    reset();
    change(id, patch);
    await page.size(width);
    await page.evalJs('localStorage.clear()').catch(() => {}); // a blank page has no storage
    await page.go(`#/pictures/${id}`, ready);
  };
  const openDesk = async () => { await click(page, '[data-edit="slides"]'); await page.wait('document.querySelector("[data-photo-open]") !== null'); };
  const press = (sel) => page.evalJs(`document.querySelector(${q(sel)}).click()`);
  const replaceIn = async (sel, text) => { await click(page, sel); await page.evalJs(`document.querySelector(${q(sel)}).select()`); await type(page, text); };
  /** Every word at least 12 px, every button, list and line box of this part a finger tall on a phone. */
  const readable = async (root, width) => {
    const small = await page.evalJs(`[...document.querySelectorAll(${q(root)} + ' *')].filter((e) => e.getClientRects().length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.className || e.tagName)`);
    assert.deepEqual(small, [], `no text under 12 px in ${root}`);
    if (width !== 390) return;
    const low = await page.evalJs(`[...document.querySelectorAll(${q(root)} + ' button, ' + ${q(root)} + ' select, ' + ${q(root)} + ' input.pic-in')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map((e) => (e.className || e.tagName) + ' ' + e.getBoundingClientRect().height)`);
    assert.deepEqual(low, [], `targets in ${root}`);
  };

  for (const width of SIZES) {
    await t.test(`${width}: share stands in the caption's heading line; the caption goes with its hashtags and each picture is saved`, async () => {
      await open(ids.review, width);
      assert.equal(await page.evalJs('(() => { const h = document.querySelector("#pic-cap-h").getBoundingClientRect(); const b = document.querySelector("[data-share=open]").getBoundingClientRect(); return b.top < h.bottom && b.bottom > h.top; })()'), true, 'not a line of its own');
      await readable('.pic-page', width);
      await shot(`more-review-${width}`);
      await page.evalJs('window.__copied = ""; window.__dl = []; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__dl.push(this.download); };');
      await click(page, '[data-share="open"]');
      await page.wait('document.querySelector(".pic-sh[open]") !== null');
      await readable('.pic-sh', width);
      await shot(`more-share-${width}`);
      await click(page, '[data-share="copy"]');
      await page.wait(`document.querySelector(".pic-sh").innerText.includes(${q(MORE.share.copied)})`);
      const copied = await page.evalJs('window.__copied');
      for (const tag of model.detail[ids.review].spec.hashtags) assert.ok(copied.includes(tag), `copied ${tag}`);
      const files = await count(page, '.pic-sh-files li');
      assert.ok(files > 1, 'one link per picture');
      await click(page, '[data-share="save"]');
      await page.wait(`window.__dl.length === ${files}`);
      await click(page, '[data-share="close"]');
      await page.wait('document.querySelector(".pic-sh[open]") === null');
      assert.equal(fake.writes.length, 0, 'nothing is sent');
      await page.guards(width);
    });

    await t.test(`${width}: he reads where the words go before the first search; one press is one search; a photo goes in as one request`, async () => {
      await open(ids.review, width);
      const thumb = await page.evalJs('document.querySelector(".pic-img").getAttribute("src")'); // the desk has no large picture
      await openDesk();
      await click(page, '[data-photo-open="real"]');
      await page.wait('document.querySelector(".pic-ph[open]") !== null');
      assert.ok((await textOf(page, '.pic-ph')).includes(MORE.photo.warn));
      assert.equal(fake.writes.length, 0, 'opening sends nothing');
      await replaceIn('#pic-ph-q', 'test bridge');
      assert.equal(fake.writes.length, 0, 'typing sends nothing');
      let release; const held = new Promise((r) => { release = r; });
      const rows = { results: [{ title: 'File:Synthetic bridge.jpg', credit: 'Synthetic Author, CC BY 4.0', license: 'CC BY 4.0', restrictions: '', thumb, page: 'https://commons.wikimedia.org/wiki/File:Synthetic_bridge.jpg' }] };
      fake.handle = (w) => (w.route.endsWith('/photos/search') ? held.then(() => okJson(rows)) : w.route.endsWith('/photos') ? okJson({}) : standard(w));
      await page.key('Enter', 'Enter', 13); // Enter in the box searches
      await press('[data-photo-search]');
      release();
      await page.wait('document.querySelector(".pic-ph-row img")?.naturalWidth > 0');
      assert.ok(await page.evalJs('(() => { const box = document.querySelector(".pic-ph").getBoundingClientRect(); const row = document.querySelector(".pic-ph-row").getBoundingClientRect(); return row.top >= box.top - 1 && row.top < box.bottom - 80; })()'), 'the first row of photos is in sight');
      assert.deepEqual(fake.writes.map((w) => [w.route.split('/').slice(4).join('/'), w.body]), [['photos/search', { q: 'test bridge' }]]);
      await readable('.pic-ph', width);
      await page.guards(width);
      await shot(`more-photo-search-${width}`);
      fake.writes.length = 0;
      await click(page, '[data-photo-use="slide"][data-row="0"]');
      await page.wait('document.querySelector(".pic-ph[open]") === null');
      assert.deepEqual(fake.writes.map((w) => [w.method, w.route.split('/').slice(4).join('/'), w.body]), [['POST', 'photos', { title: 'File:Synthetic bridge.jpg', use: 'slide', after: 0, heading: null, caption: null }]]);
      assert.ok((await textOf(page, '.pic-more')).includes(MORE.photo.addedPhoto));
      await page.guards(width);
    });

    await t.test(`${width}: his own picture goes in only after he ticks that he looked at it`, async () => {
      await open(ids.review, width);
      await openDesk();
      fake.handle = (w) => (w.route.endsWith('/shots') ? okJson({}) : standard(w));
      await click(page, '[data-photo-open="own"]');
      await page.wait('document.querySelector(".pic-ph #pic-ph-file") !== null');
      await page.evalJs(`(async () => {
        const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 900;
        const paint = canvas.getContext('2d'); paint.fillStyle = '#2a6f5b'; paint.fillRect(0, 0, 600, 900);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        const list = new DataTransfer(); list.items.add(new File([blob], 'synthetic-screen.png', { type: 'image/png' }));
        const input = document.querySelector('#pic-ph-file'); input.files = list.files; input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await page.wait('document.querySelector("[data-photo-preview]")?.naturalWidth > 0');
      await replaceIn('#pic-ph-heading', 'A synthetic heading');
      await click(page, '[data-photo-add]');
      await page.wait(`document.querySelector(".pic-ph").innerText.includes(${q(MORE.photo.needTick)})`);
      assert.equal(fake.writes.length, 0);
      await readable('.pic-ph', width);
      await shot(`more-own-${width}`);
      await click(page, '[data-tick="tick"]');
      await click(page, '[data-photo-add]');
      await page.wait('document.querySelector(".pic-ph[open]") === null');
      assert.equal(fake.writes.length, 1);
      const [w] = fake.writes;
      assert.equal(w.route.split('/')[4], 'shots');
      assert.equal(typeof w.body.assetId, 'string');
      assert.deepEqual([w.body.heading, w.body.after], ['A synthetic heading', 0]);
      await page.guards(width);
    });

    await t.test(`${width}: a small-letters note opens those words with the caret in them`, async () => {
      await open(ids.review, width, { renderIssues: ['slide 2: heading'] });
      await shot(`more-small-note-${width}`);
      await click(page, '[data-small="0"]');
      await page.wait('document.activeElement?.id?.startsWith("pic-f-slide-1-")');
      assert.match(await focused(page), /#pic-f-slide-1-/);
      assert.equal(fake.writes.length, 0);
      await page.guards(width);
    });

    await t.test(`${width}: the AI label is one tick, with the slides and under an approved post`, async () => {
      const id = ids.review;
      await open(id, width, { aiLabel: false });
      assert.equal(await count(page, '.pic-ai'), 0, 'not a line on the post he only reads');
      await openDesk();
      fake.handle = (w) => { if (!w.route.endsWith('/ai-label')) return standard(w); change(id, { aiLabel: w.body.on }); return okJson({}); };
      await click(page, '[data-ai]');
      await page.wait(`document.querySelector(".pic-ai").innerText.includes(${q(MORE.ai.saved)})`);
      assert.deepEqual(fake.writes.map((w) => [w.method, w.route.split('/')[4], w.body]), [['PUT', 'ai-label', { on: true }]]);
      assert.equal(await page.evalJs('document.querySelector("[data-ai]").checked'), true);
      await readable('.pic-ai', width);
      await shot(`more-ai-label-${width}`);
      await open(ids.approved, width, { aiLabel: true });
      assert.equal(await count(page, '.pic-ai'), 1);
      await page.guards(width);
    });

    await t.test(`${width}: the morning drafts are read when he opens the slip and written only on Save`, async () => {
      reset();
      fake.pass = (route) => route === '/api/image-posts/options';
      await page.size(width);
      await page.go('#/pictures', 'document.querySelector(".pic-daily summary") !== null');
      await click(page, '.pic-daily summary');
      await page.wait('document.querySelector("[data-daily-pick=perDay]") !== null');
      const n = width === 1440 ? 2 : 1;
      await click(page, `[data-daily-pick="perDay"][value="${n}"]`);
      assert.equal((await readJson(server, '/api/image-posts/options')).daily.perDay === n, false, 'a choice alone saves nothing');
      await readable('.pic-daily', width);
      await click(page, '[data-daily="save"]');
      await page.wait(`document.querySelector(".pic-daily").innerText.includes(${q(MORE.daily.saved)})`);
      assert.equal((await readJson(server, '/api/image-posts/options')).daily.perDay, n);
      await shot(`more-daily-${width}`);
      await page.guards(width);
    });

    await t.test(`${width}: an imported design says why it stays, and one press opens a copy he can change`, async () => {
      const id = ids.review;
      await open(id, width, { importStatus: 'saved_unchecked', importChecks: 'failed', generation: { import: { problems: ['Slide 2: the picture is missing or changed after it was saved.'] } } });
      assert.ok((await textOf(page, '.pic-ro')).includes(MORE.imported.why));
      assert.ok((await textOf(page, '#pic-edit')).includes('Slide 2: its saved picture is gone or changed.'), 'in plain words');
      await readable('.pic-page', width);
      await shot(`more-imported-${width}`);
      fake.handle = (w) => (w.route.endsWith('/copy-to-template') ? okJson({ post: { id: ids.approved }, job: null }) : standard(w));
      await click(page, '[data-imp="copy"]');
      await page.wait(`location.hash === ${q(`#/pictures/${ids.approved}`)}`);
      assert.equal(fake.writes.length, 1);
      await page.guards(width);
    });

    await t.test(`${width}: one picture from a slide, and a description that is saved before it can be approved`, async () => {
      const id = ids.review;
      await open(id, width, { template: 'classic', undoSteps: 0 });
      await openDesk();
      fake.handle = (w) => (w.route.endsWith('/single') ? okJson({ post: { id: ids.approved } }) : standard(w));
      await readable('.pic-single', width);
      await shot(`more-single-make-${width}`);
      await click(page, '[data-single="make"]');
      await page.wait(`location.hash === ${q(`#/pictures/${ids.approved}`)}`);
      assert.deepEqual(fake.writes.map((w) => [w.route.split('/')[4], Object.keys(w.body)]), [['single', ['slideId']]]);

      const spec = initial.detail[id].spec;
      await open(id, width, { template: 'classic', undoSteps: 0, spec: { ...spec, format: 'single', slides: [spec.slides[0]], altText: '' }, slideFiles: initial.detail[id].slideFiles.slice(0, 1) });
      fake.handle = (w) => {
        if (!w.route.endsWith('/caption')) return standard(w);
        change(id, { spec: { ...model.detail[id].spec, altText: w.body.altText } });
        return okJson({});
      };
      await replaceIn('#pic-alt', 'A synthetic description');
      await page.wait('document.querySelector(".pic-main")?.disabled === true');
      await click(page, '[data-single="alt"]');
      await page.wait(`document.querySelector(".pic-alt").innerText.includes(${q(MORE.single.altSaved)})`);
      assert.equal(fake.writes.at(-1).body.altText, 'A synthetic description');
      await readable('.pic-alt', width);
      await shot(`more-single-alt-${width}`);
      await page.guards(width);
    });
  }
});
