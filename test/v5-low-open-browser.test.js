// Five screens at the window the app is really used in (1280 x 580): the press that can still go out stands in the first view, a waiting
// take is big enough to judge a face, nothing grey stands where it cannot be pressed, one black button while a question is open, and the
// picture buttons of the slides are not behind the bar. Real browser, seeded throw-away server, made-up data; no service is asked.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-low-open-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves <name>-<width>.jpg (the window only).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { answer, click, sleep, skip, startKit } from './v5-ui3-browser-kit.mjs';
import { seedPosts, readJson, fakeServer } from './v5-pictures-browser-fake.mjs';
import { seedPostVideo } from './v5-post-seed.mjs';
import { dayOf } from './seen-seed.mjs';
import { planVideo } from './plan-hold-helpers.js';
import { addVersion } from '../src/content/store.js';

const q = JSON.stringify;

/** A failed YouTube post as the server leaves it; with `out` Instagram already has the video, without it nothing is out. */
async function failedPost(db, said, { out }) {
  const id = await seedPostVideo(db);
  const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ?', id);
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  for (const [platform, state] of [...(out ? [['instagram', 'published']] : []), ['youtube', 'failed']]) {
    db.run('INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, published_at, remote_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      `pst-${id}-${platform}`, id, platform, approval.version_id, approval.id, state, 'publish_approved', dayOf(21), state === 'published' ? dayOf(20) : null, state === 'published' ? 'https://example.com/p' : null, dayOf(20), hourAgo);
  }
  db.run('UPDATE posts SET last_error = ? WHERE id = ?', said, `pst-${id}-youtube`);
  db.run('UPDATE content_items SET state = ? WHERE id = ?', out ? 'published' : 'failed', id);
  return id;
}

async function prepare(db, seed) {
  const pictures = await seedPosts(db);
  const split = planVideo({ db, fullAi: true });
  addVersion(db, split.id, { ...split.pkg(), scenes: split.pkg().scenes.map((s, i) => (i === 1 ? { ...s, narration: 'Open the notes app, then press the share button.', beats: [] } : s)) }, { createdBy: 'test' });
  const record = planVideo({ db }).id;
  const posts2 = {
    other: await failedPost(db, 'YouTube upload failed: invalidTitle \u2014 Title is not allowed.', { out: false }),
    again: await failedPost(db, 'YouTube upload failed: forbiddenPrivacy \u2014 The privacy setting is not allowed for this channel.', { out: true }),
  };
  return { ...pictures, split: split.id, record, posts2 };
}

const size = (page, width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });

async function view(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const [width, height] = await page.evalJs('[innerWidth, innerHeight]');
  const also = [900, 844, 580].includes(height) ? '' : `x${height}`;
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  fs.writeFileSync(path.join(dir, `${name}-${width}${also}.jpg`), Buffer.from(image.data, 'base64'));
}

/** Where an element lies in the window, and whether the mouse finds it at its top, middle and bottom. */
const at = (page, selector) => page.evalJs(`(() => { const e = document.querySelector(${q(selector)}); if (!e) return null; const r = e.getBoundingClientRect();
  const hit = (y) => { const t = document.elementFromPoint(r.left + r.width / 2, y); return !!t && (t === e || e.contains(t)); };
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height), win: innerHeight,
    whole: r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && hit(r.top + 3) && hit(r.top + r.height / 2) && hit(r.bottom - 3) }; })()`);

async function measure(page, name, selectors) {
  const found = {};
  for (const [label, selector] of Object.entries(selectors)) found[label] = await at(page, selector);
  console.log(`MEASURE ${name} ${q(found)}`);
  return found;
}

function allWhole(found, name) {
  for (const [label, box] of Object.entries(found)) assert.ok(box?.whole, `${name}: ${label} is not whole in the window: ${q(box)}`);
}

const settle = async (page) => {
  await page.wait('[...document.images].every((i) => i.complete || i.loading === "lazy")');
  await sleep(700);
};

/** A made-up camera: a drawn face (no person) on a wall, upright (9:16) or lying (16:9); a tone for the voice; where the words go: Kaggle. */
const CAMERA = `(() => {
  const real = window.fetch;
  window.fetch = async (url, options) => (String(url).includes('/record-truth')
    ? new Response(JSON.stringify({ ok: true, data: { soundGoes: 'kaggle', rendersInCloud: true, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'k1', voice: 'k2' }, why: null }, error: null }), { headers: { 'content-type': 'application/json' } })
    : real(url, options));
  if (!navigator.mediaDevices) return;
  navigator.mediaDevices.getUserMedia = async (want) => {
    const sound = new AudioContext(); const out = sound.createMediaStreamDestination(); const tone = sound.createOscillator(); tone.connect(out); tone.start();
    if (!want.video) return out.stream;
    const wide = sessionStorage.getItem('shape') === 'wide';
    const sheet = document.createElement('canvas'); sheet.width = wide ? 640 : 360; sheet.height = wide ? 360 : 640; const pen = sheet.getContext('2d');
    const oval = (x, y, rx, ry, color) => { pen.fillStyle = color; pen.beginPath(); pen.ellipse(x, y, rx, ry, 0, 0, 7); pen.fill(); };
    setInterval(() => {
      const w = sheet.width, h = sheet.height, u = Math.min(w, h) / 360, x = w / 2, y = h * 0.44;
      pen.fillStyle = '#cbb994'; pen.fillRect(0, 0, w, h);
      oval(x, h * 1.02, 160 * u, 130 * u, '#2f4858');
      oval(x, y - 24 * u, 96 * u, 108 * u, '#2b1d14');
      oval(x, y, 82 * u, 104 * u, '#c98e63');
      oval(x, y - 86 * u, 80 * u, 32 * u, '#2b1d14');
      for (const side of [-1, 1]) {
        oval(x + side * 32 * u, y - 18 * u, 15 * u, 9 * u, '#fff'); oval(x + side * 32 * u, y - 18 * u, 6 * u, 7 * u, '#2b1d14');
        oval(x + side * 32 * u, y - 36 * u, 20 * u, 4 * u, '#3a2718');
      }
      oval(x, y + 14 * u, 9 * u, 20 * u, '#b47a52');
      oval(x, y + 56 * u, 30 * u, 10 * u, '#7a2f2a');
    }, 100);
    const picture = sheet.captureStream(10); out.stream.getAudioTracks().forEach((track) => picture.addTrack(track)); return picture;
  };
})();`;

test('five screens in a 1280 x 580 window', { skip, timeout: 900_000 }, async (t) => {
  const { seed, server, page } = await startKit(t, { prepare });
  page.on('Page.javascriptDialogOpening', () => page.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})); // a take that waits asks before the page is left
  const go = async (hash, ready) => { await page.go(hash, ready); await page.evalJs('window.scrollTo(0, 0)'); await settle(page); };
  const isBlack = (selector) => page.evalJs(`(() => { const e = document.querySelector(${q(selector)}); return !!e && (e.classList.contains('k') || e.classList.contains('y')); })()`);

  await t.test('B1. one platform failed, another can still go out: the button stands in the first view, beside the reason', async () => {
    for (const name of ['other', 'again']) {
      const open = () => go(`#/post/${seed.posts2[name]}`, "!!document.querySelector('#p-states .pa-btn') && !!document.querySelector('#post-go')");
      for (const [width, height] of [[1440, 900], [1366, 650], [1280, 640], [1280, 580]]) {
        await size(page, width, height);
        await open();
        const found = await measure(page, `post-${name} ${width}x${height}`, { send: '#post-go', row: '#p-states .pl:last-child .pa-btn', reason: '#p-states .pl:last-child b', title: '#p-head h2' });
        await view(page, `post-${name}`);
        if (height < 700) {
          allWhole(found, `post ${name} ${width}x${height}`);
          assert.equal(await isBlack('#post-go'), false, 'the row has the black button');
        }
      }
      // the Tab key goes as the eye goes: from the heading to the bar beside it, then down to the rows
      await page.evalJs(`[...document.querySelectorAll('#p-head :is(a, button)')].at(-1)?.focus()`);
      await page.key('Tab', 'Tab', 9);
      assert.equal(await page.evalJs('document.activeElement.id'), 'post-go', `post ${name}: the bar comes after the heading`);
    }
    await size(page, 390, 844);
    await go(`#/post/${seed.posts2.other}`, "!!document.querySelector('#post-go')");
    await view(page, 'post-other');
  });

  await t.test('B2. a waiting take is big enough to judge a face; its buttons and his OK are in the first view', async () => {
    const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: CAMERA });
    const short = [];
    for (const [shape, atLeast] of [['upright', { 580: 220, 640: 280 }], ['wide', { 580: 200, 640: 200 }]]) {
      await size(page, 1280, 580);
      await go(`#/record/${seed.record}`, "!!document.querySelector('[data-act=\"open\"]')");
      await page.evalJs(`sessionStorage.setItem('shape', ${q(shape)})`);
      await click(page, '[data-source="camera"]');
      await sleep(600);
      await click(page, '[data-act="open"]');
      await page.wait("!!document.querySelector('[data-act=\"record\"]')");
      await sleep(600);
      await click(page, '[data-act="record"]');
      await page.wait("!!document.querySelector('[data-act=\"stop\"]')");
      await sleep(1500);
      await click(page, '[data-act="stop"]');
      await page.wait("!!document.querySelector('[data-act=\"use\"]')");
      await page.wait("document.querySelector('#rec-media')?.videoWidth > 0"); // before the browser has read the take it is 300 x 150, whatever its shape
      const parts = { take: '#rec-media', use: '.rec-review [data-act="use"]', again: '.rec-review [data-act="record"]', consent: '.rec-review .consent' };
      for (const state of ['open', 'closed']) { // the camera still on after Stop, and after "Close camera"
        if (state === 'closed') { await click(page, '[data-act="release"]'); await page.wait("!!document.querySelector('[data-act=\"open\"]')"); }
        for (const [width, height] of [[1440, 900], [1280, 640], [1280, 580]]) {
          await size(page, width, height);
          await page.evalJs('window.scrollTo(0, 0)');
          await sleep(600);
          const found = await measure(page, `record-${shape}-${state} ${width}x${height}`, parts);
          await view(page, `record-${shape}-${state}`);
          if (height > 700) continue;
          if (!Object.values(found).every((box) => box?.whole) || found.take.height < atLeast[height]) short.push([shape, state, height, found]);
        }
      }
      // what goes where is said in short, the whole text behind "More"
      const seen = await page.evalJs("document.querySelector('#rec-sends').innerText");
      console.log(`MEASURE record-sends ${q(seen)}`);
      assert.match(seen, /only the sound goes to Kaggle/);
      assert.match(seen, /with your face, goes to Kaggle/);
      assert.match(seen, /More/);
      assert.ok(seen.length < 260, `${seen.length} letters in view`);
      await click(page, '#rec-sends summary');
      assert.match(await page.evalJs("document.querySelector('#rec-sends').innerText"), /switch off Join recordings by themselves[\s\S]*Kaggle switch in Settings/);
      await view(page, `record-${shape}-more`);
      await click(page, '#rec-sends summary');
      // the Tab key goes as the eye goes: the take, his OK, More, Use this take
      await page.evalJs(`document.querySelector('.rec-review .consent input').focus()`);
      await page.key('Tab', 'Tab', 9);
      assert.equal(await page.evalJs('document.activeElement.tagName'), 'SUMMARY');
      await page.evalJs(`document.querySelector('.rec-review [data-act="del"]').focus()`);
      await page.key('Tab', 'Tab', 9);
      assert.ok(await page.evalJs("!!document.activeElement.closest('.rec-source')"), 'after the take comes what to record');
      await size(page, 390, 844);
      await sleep(600);
      await view(page, `record-${shape}`);
      await page.send('Storage.clearDataForOrigin', { origin: await page.evalJs('location.origin'), storageTypes: 'indexeddb' }); // a take of the run before is not offered again
      await page.send('Page.navigate', { url: 'about:blank' }); // the take that waits is asked about once, here
      await sleep(1500);
    }
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    assert.deepEqual(short, [], 'every take is high enough and all of it is in the first view');
  });

  await t.test('B4. picture plan: while a question is open "Approve the plan" is white', async () => {
    await size(page, 1280, 580);
    const open = async () => {
      await go(`#/plan/${seed.split}`, "!!document.querySelector('.pl-strip .pl-print')");
      await click(page, `[data-scene="${await page.evalJs("document.querySelectorAll('.pl-strip .pl-print')[0].dataset.scene")}"]`);
      await page.wait("!!document.querySelector('.pl-sheet')");
    };
    const main = '.pl-dock [data-focus="main"]';
    for (const [name, press] of [['split', '.pl-sheet [data-tool="split"]'], ['twice', '.pl-sheet [data-tool="twice"]'], ['out', '.pl-sheet [data-tool="out"]'], ['again', '[data-plan="ask-again"]']]) {
      if (name === 'again') await go(`#/plan/${seed.split}`, "!!document.querySelector('[data-plan=ask-again]')");
      else await open();
      assert.equal(await isBlack(main), true, 'black when nothing is asked');
      await click(page, press);
      await page.wait("!!document.querySelector('.pl-ask')");
      await sleep(400);
      console.log(`MEASURE plan-${name} main ${q(await page.evalJs(`document.querySelector(${q(main)}).className`))}`);
      await view(page, `plan-${name}`);
      assert.equal(await isBlack(main), false, `${name}: white while the question is open`);
      await answer(page, '.pl-ask [data-plan-ask="no"]');
      await page.wait("!document.querySelector('.pl-ask')");
      assert.equal(await isBlack(main), true, `${name}: black again after the answer`);
    }
  });

  // last: the stand-in for the picture posts stays listening
  const model = { list: await readJson(server, '/api/image-posts'), detail: {} };
  for (const id of Object.values(seed.posts)) model.detail[id] = await readJson(server, `/api/image-posts/${id}`);
  await size(page, 1440, 900);
  const pictures = await fakeServer(page, model, () => ({ status: 404, json: { ok: false, data: null, error: { code: 'not_found', message: 'Not in this test' } } }));
  t.after(() => pictures.off());
  const openPicture = (id) => go(`#/pictures/${id}`, "!!document.querySelector('.pic-img') && document.querySelector('.pic-img').complete");

  await t.test('B3. one picture, approved, the design tools off: no grey button, the reason and the way on stand in its place', async () => {
    const id = seed.posts.approved;
    const d = model.detail[id];
    model.detail[id] = { ...d, undoSteps: undefined, spec: { ...d.spec, format: 'single', slides: d.spec.slides.slice(0, 1) }, slideFiles: d.slideFiles.slice(0, 1) };
    for (const [width, height] of [[1440, 900], [390, 844], [1280, 580]]) {
      await size(page, width, height);
      await openPicture(id);
      await view(page, 'picture-single-off');
      const acts = await page.evalJs("document.querySelector('.pic-bar-acts')?.innerText ?? ''");
      console.log(`MEASURE picture-single-off ${width} ${q(await page.evalJs("document.querySelector('.pic-bar-in').innerText"))}`);
      assert.equal(await page.evalJs("document.querySelectorAll('.pic-bar-in [data-pic=export]').length"), 0, 'no button that cannot be pressed');
      assert.match(acts, /Saving the picture needs the design tools\. They are off\./);
      const way = await at(page, '.pic-bar-acts a[href="#/settings/ai"]');
      assert.ok(way && way.height >= (width < 600 ? 44 : 40), `the way on is big enough to press: ${q(way)}`);
      if (width < 600) {
        const bar = await at(page, '.pic-bar-in');
        console.log(`MEASURE picture-single-off bar ${q(bar)}`);
        assert.ok(bar.height <= 130, `the bar is no higher than it was with the button: ${bar.height} px`);
      }
    }
    model.detail[id] = d;
  });

  await t.test('B5. slides: the title and a picture button of "Find a real photo" are above the bar', async () => {
    const found = [];
    for (const [width, height] of [[1440, 900], [1366, 650], [1280, 640], [1280, 580], [390, 844]]) {
      await size(page, width, height);
      await openPicture(seed.posts.review);
      await click(page, '[data-edit="slides"]');
      await page.wait('document.querySelectorAll("[data-pr]").length > 3');
      await sleep(800); // the desk brings itself into view: that is what he sees first
      const boxes = await measure(page, `slides ${width}x${height}`, { title: '#pic-photo-h', real: '.pic-more-acts .btn:first-child', tool: '.pic-tools-b button:last-child', bar: '.pic-bar-in' });
      await view(page, 'slides');
      if (width > 600 && height < 700) found.push([`${width}x${height}`, boxes]);
    }
    for (const [name, boxes] of found) allWhole({ title: boxes.title, real: boxes.real, tool: boxes.tool }, `slides ${name}`);
  });
});
