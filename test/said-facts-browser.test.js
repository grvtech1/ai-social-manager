// "Facts you said" on Check in a real browser: 8 facts, 1 fact and none, at 1440 and 390, by mouse and keyboard. The
// pages are made-up ones that a stand-in inside the server hands out (test/said-facts-net.mjs): nothing is reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { click, count, skip, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';

const LAUNCH = 'https://93.184.216.34/lumo-launch';
const INDIA = 'https://93.184.216.34/lumo-india';
const EIGHT = [
  '19 जुलाई को लूमो का नया मॉडल आया।',
  'इसका प्लान 20 डॉलर का है।',
  'अब तक 50 लाख लोग इसे चला चुके हैं।',
  'Yeh 28 September se sabke liye free hoga.',
  'यह पुराने वाले से 40 प्रतिशत तेज़ है।',
  'भारत में इसका दाम 1700 रुपये रखा गया है।',
  'इसमें 12 GB मेमोरी चाहिए और 100 भाषाएँ हैं।',
  'आप क्या सोचते हैं मुझे बताइए।',
];
const ONE = ['आज एक नई चीज़ देखिए।', 'इसका प्लान 20 डॉलर का है।', 'आप क्या सोचते हैं मुझे बताइए।'];
const NONE = ['आज एक नई चीज़ देखिए।', 'यह आपके काम को आसान करती है।', 'आप क्या सोचते हैं मुझे बताइए।'];

/** The video is made, checked and waits on Check, with the picture of one of the seed's clips. */
function inReview(db, video, clip) {
  const renderId = newId('rnd');
  const dir = path.join(paths.media, video.id, renderId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'final.mp4');
  fs.copyFileSync(clip.video_path, file);
  db.run(
    "INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, 'upload', ?, ?)",
    renderId, video.id, video.versionId, dir, file, clip.video_sha256, clip.duration_s, nowIso(), nowIso(),
  );
  const checks = [
    { id: 'video.format', status: 'pass', group: 'Platform', label: 'Video format' },
    { id: 'facts.page', status: 'warn', group: 'Accuracy', label: 'Facts' },
    { id: 'creator.voice', status: 'manual', group: 'Human', label: 'Voice' },
  ];
  db.run('INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', newId('qc'), video.id, video.versionId, renderId, 'warn', JSON.stringify(checks), nowIso());
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", video.id);
  return video.id;
}

async function prepare(db, seed) {
  const { recordingVideo } = await import('./said-facts-seed.mjs');
  const clip = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", seed.review.camera.open);
  const add = (lines, take) => inReview(db, recordingVideo(db, lines, take), clip);
  return { eight: add(EIGHT, 'ast_sf8'), again: add(EIGHT, 'ast_sf8b'), one: add(ONE, 'ast_sf1'), none: add(NONE, 'ast_sf0') };
}

test('Facts you said: one field, one button, each fact on the page or not on it', { skip, timeout: 280_000 }, async (t) => {
  const before = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${before ?? ''} --import=${new URL('./said-facts-net.mjs', import.meta.url).href}`.trim();
  t.after(() => { if (before === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = before; });
  const { seed, page, shot, db } = await startKit(t, { prepare });

  const rows = () => count(page, '.rv-facts .sf-row');
  const said = () => textOf(page, '[data-facts-say]');
  const says = (part) => page.wait(`(document.querySelector("[data-facts-say]")?.textContent ?? "").includes(${JSON.stringify(part)})`);
  // the block is one folded line; it opens by itself only when a fact needs him, else he opens it
  const unfold = () => page.evalJs('(() => { const d = document.querySelector(".rv-facts"); if (!d.open) d.querySelector("summary").click(); })()');
  const open = async (id) => {
    await page.go(`#/review/${id}`, 'document.querySelector(".rv-facts:not([hidden]) .sf-row") !== null && document.querySelector(".review-video") !== null');
    await unfold();
  };
  const address = async (url) => {
    await click(page, '#rv-facts-url');
    await page.evalJs('document.querySelector("#rv-facts-url").select()');
    await type(page, url);
  };
  // the block alone, in full size
  const block = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    const r = await page.evalJs('(() => { const b = document.querySelector(".rv-facts").getBoundingClientRect(); return { x: b.x + scrollX - 12, y: b.y + scrollY - 12, width: b.width + 24, height: b.height + 24 }; })()');
    const image = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...r, scale: 1 } });
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.png`), Buffer.from(image.data, 'base64'));
  };
  const lowControls = () => page.evalJs('[...document.querySelectorAll(".rv-facts :is(input, button, a)")].filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 70))');

  await page.size(1440);
  await open(seed.eight);
  assert.equal(await rows(), 8);
  assert.equal(await count(page, '.rv-facts .chip'), 0, 'nothing is claimed before a page is read');
  assert.equal(await count(page, '.rv-facts input'), 1);
  assert.equal(await count(page, '.rv-facts button'), 1);
  assert.ok(await page.evalJs('document.querySelector(".rv-facts summary").getBoundingClientRect().bottom') <= 900, 'the line that answers is in sight without scrolling');
  await block('facts-8-before-1440');

  // by keyboard: an address of this computer is refused
  await address('http://127.0.0.1/x');
  await page.key('Enter', 'Enter', 13);
  await says('home network');
  assert.equal(await count(page, '.rv-facts .chip'), 0);
  await block('facts-8-refused-1440');

  // one page: some are on it
  await address(LAUNCH);
  await click(page, '[data-facts-go]');
  await says('5 of 8 are on a page you checked.');
  assert.equal(await count(page, '.rv-facts .chip.ok'), 5);
  assert.equal(await count(page, '.rv-facts .chip.warn'), 3);
  assert.equal(await count(page, '.rv-facts .sf-cut'), 5, 'a cutting beside each fact the page has');
  assert.equal(await count(page, '.rv-facts figcaption'), 0, 'one page: named once, above the rows');
  assert.equal(await page.evalJs('document.querySelector("#rv-facts-url").value'), '', 'the field waits for the next link');
  await block('facts-8-some-1440');
  await shot('facts-8-some-1440-page');
  await page.guards(1440);

  // the second page has the rest: the warning of the checks becomes a pass, on the same report
  const report = () => db('SELECT id FROM qc_reports WHERE content_id = ?', seed.eight);
  const first = report();
  await sleep(600);
  await address(INDIA);
  await page.key('Enter', 'Enter', 13);
  await page.wait('document.querySelector(".rv-passed [data-check=\\"facts.page\\"]") !== null');
  await says('All 8 are on a page you checked.');
  await page.wait('document.activeElement?.matches("[data-facts-say]")');
  assert.equal(await count(page, '.rv-facts .chip.ok'), 8);
  assert.equal(await count(page, '.rv-facts figcaption'), 8, 'two pages: each cutting says which one');
  assert.deepEqual(report(), first);
  await block('facts-8-all-1440');
  await shot('facts-8-all-1440-page');

  await open(seed.one);
  assert.equal(await rows(), 1);
  await block('facts-1-before-1440');
  await address(LAUNCH);
  await click(page, '[data-facts-go]');
  await says('It is on a page you checked.');
  await block('facts-1-on-1440');

  // no date and no number: the block is not there
  const asked = page.calls.filter(([, u]) => u.includes(`${seed.none}/said-facts`)).length;
  await page.go(`#/review/${seed.none}`, 'document.querySelector(".review-video") !== null');
  for (let i = 0; i < 50 && page.calls.filter(([, u]) => u.includes(`${seed.none}/said-facts`)).length === asked; i += 1) await sleep(100);
  await sleep(500);
  assert.equal(await page.evalJs('document.querySelector(".rv-facts").hidden'), true);
  assert.equal(await page.evalJs('document.querySelector(".rv-facts").getBoundingClientRect().height'), 0);
  await shot('facts-none-1440-page');

  // the phone: the page read for the other video is offered
  await page.size(390);
  await open(seed.again);
  await page.wait('document.querySelector("[data-facts-offered]") !== null');
  await unfold();
  assert.match(await textOf(page, '.sf-offer'), /Is it this page\?/);
  await block('facts-8-offer-390');
  await page.size(1440);
  await block('facts-8-offer-1440');
  await page.size(390);
  assert.deepEqual(await lowControls(), [], 'controls under 44 px');
  await page.guards(390);
  await address('https://93.184.216.34/closed');
  await page.key('Enter', 'Enter', 13);
  await says('This page could not be read. Open it and look yourself.');
  await block('facts-8-unread-390');
  await sleep(600);
  await click(page, '[data-facts-offered]');
  await page.wait('document.querySelectorAll(".rv-facts .chip").length === 8');
  assert.match(await said(), /of 8 are on a page you checked\./);
  assert.equal(await count(page, '[data-facts-offered]'), 0);
  assert.deepEqual(await lowControls(), [], 'controls under 44 px');
  await block('facts-8-some-390');
  await shot('facts-8-some-390-page');
  await page.guards(390);

  await open(seed.one);
  await block('facts-1-on-390');
  await page.guards(390);

  assert.ok(page.writes().length > 0 && page.writes().every(([method, url]) => method === 'POST' && url.endsWith('/said-facts')), 'the only write is a page to read');
});
