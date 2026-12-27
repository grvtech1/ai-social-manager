// Edit, Check and Captions in the owner's real window: a laptop screen at 150 % leaves the app about 1280 x 580. In a real browser on a throw-away server; all
// words, files, tunes and videos are made up and drawn here, and nothing is ever sent. What is measured is where things really stand (boxes, and what the mouse
// hits), at 1280 x 580 first, then in two other low windows, and at 1440 x 900, where nothing may move. Pictures only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { locateFfmpeg, ffmpeg } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { WAIT_MS } from '../public/v5/core/press-guard.js';
import { FX } from '../public/v5/strings/en.effects.js';
import { settingsFor } from './helpers.js';
import { wordsOf } from './editor-ai-pass-helpers.js';
import { addFile } from './over-words-fixture.js';
import { GARDEN_TALK, gardenFiles, presenterTake } from './over-words-media.js';
import { seedPostVideo } from './v5-post-seed.mjs';
import { card, drawnClip, screen, speaker } from './v5-seen-browser-data.mjs';
import { errorJson, intercept, skip as noBrowser, sleep, startKit, type } from './v5-ui3-browser-kit.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: a job that a save causes stays queued

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const HIS = [1280, 580];
const LOW = [HIS, [1280, 640], [1366, 650]];
const TALL = [1440, 900];
const WORDS = wordsOf([...GARDEN_TALK, ...['Peas go in first because they like it cold.', 'Carrots want loose soil and a lot of patience.', 'I water early so the leaves are dry by noon.', 'A small notebook keeps the date of every bed.',
  'When the beans climb I put in taller poles.', 'By June the whole fence is green.', 'And then I start the page for autumn.'].map((s) => [s, 0.5])]);
const DRAWN = [speaker(['Water early', 'every day'], '#E7D9B8', '#12688F'), screen('Garden', '#EAE1CD'), card('Six beds', 'ten minutes a day', '#DCE8F2')];

async function tune(db, name, hz) {
  const file = path.join(paths.media, `${name.replaceAll(' ', '_')}.wav`);
  await ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='0.1*sin(2*PI*${hz}*t)':s=48000:d=12`, file]);
  const id = newId('ast');
  db.run('INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
    id, 'music', file, path.basename(file), id, 'user_upload', 'owned', JSON.stringify(['youtube', 'instagram']), null, nowIso(), '{}');
}

/** A recording of twelve sentences that is open in Edit, and five files of his that can stand over its words. */
async function recorded(db) {
  const seconds = Math.ceil(WORDS.at(-1).end + 1);
  const take = await presenterTake(path.join(paths.media, 'garden-talk.mp4'), seconds);
  const { contentId } = createRecording(db, getSettings(db), { title: 'My garden on one page, and how I keep it alive with ten minutes a day', language: 'hinglish' });
  const meta = { takeLook: { seconds }, transcript: { source: 'made up', method: 'asr', clock: 'file', words: WORDS.map((w) => ({ ...w })) } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    newId('ast'), take, contentId, nowIso(), JSON.stringify(meta));
  startRecordingEdit(db, contentId);
  const made = await gardenFiles(path.join(paths.uploads, 'garden'));
  const KINDS = { planner: 'screen_recording', sprouts: 'stock_video', shortleaf: 'stock_video', list: 'screenshot', packets: 'image' };
  for (const [key, kind] of Object.entries(KINDS)) addFile(db, null, `ast_${key}`, kind, { onDisk: false, file: made[key].file, seconds: made[key].seconds, name: path.basename(made[key].file) });
  return contentId;
}

/** A video that speaks with the app's voice, with one drawn scene: Captions and sound shows it. */
async function spoken(db, title) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, getSettings(db)), { createdBy: 'template' });
  const version = currentVersion(db, item.id);
  const id = newId('rnd');
  const dir = path.join(paths.media, item.id, id);
  fs.mkdirSync(dir, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xEFE6D0:s=1080x1920', '-vf', 'drawbox=x=90:y=180:w=900:h=150:color=0x2E2A20:t=fill,drawbox=x=90:y=420:w=640:h=520:color=0x12688F:t=fill', '-frames:v', '1', path.join(dir, 'scene_0.png')]);
  const timings = { renderSeconds: 90, scenes: version.package.scenes.map((s) => ({ sceneId: s.id, speech: 4 })) };
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, timings_json, created_at) VALUES (?, ?, ?, 'preview', ?, ?, ?)", id, item.id, version.id, dir, JSON.stringify(timings), nowIso());
  return item.id;
}

async function prepare(db, seed) {
  settingsFor(db, { aiEdit: { proposals: true, ai: 'local' }, production: { voice: { provider: 'sapi' } } });
  await tune(db, 'Slow morning', 330);
  await tune(db, 'Quick steps', 520);
  const [check, refuse, approved] = [seed.review.camera.open, seed.review.avatar.open, await seedPostVideo(db)];
  for (const id of [check, refuse, approved]) {
    const clip = await drawnClip(id, DRAWN);
    db.run('UPDATE renders SET video_path = ?, video_sha256 = ?, duration_s = 24 WHERE content_id = ?', clip.file, clip.sha, id);
  }
  const asks = await spoken(db, 'A made-up video that is approved');
  db.run("UPDATE content_items SET state = 'approved', approved_version_id = current_version_id WHERE id = ?", asks);
  return { ids: { edit: await recorded(db), check, refuse, approved, asks, judged: await spoken(db, 'A made-up video whose captions are looked at closely'), captions: await spoken(db, 'A made-up video about asking twice') } };
}

test('Edit, Check and Captions in his window', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs, wait, key } = page;
  const { ids } = seed;
  const at = ([w, h]) => `${w} x ${h}`;
  const sized = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  /** The window as he sees it. */
  const seen = async (name, [w, h] = HIS) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    fs.writeFileSync(path.join(SHOTS, `${name}-${w}x${h}.jpg`), Buffer.from(image.data, 'base64'));
  };
  /** What is wrong is said at the end: every size is measured and looked at first. */
  const list = () => { const wrong = []; return { ok: (is, text) => { if (!is) wrong.push(text); }, done: () => assert.deepEqual(wrong, []) }; };
  /** The box of each of these, in whole px of the window: [left, top, right, bottom] (null: not there). */
  const boxes = (names) => evalJs(`Object.fromEntries(Object.entries(${JSON.stringify(names)}).map(([k, s]) => { const e = document.querySelector(s); const r = e?.getBoundingClientRect(); return [k, r && r.width ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null]; }))`);
  /** Nothing has moved for a third of a second. */
  const still = async () => {
    const where = () => evalJs(`JSON.stringify([scrollY, document.documentElement.scrollHeight, ...['.fxp', '.tx .ln', '#e-preview .phone', '.review-video', '.cd-still'].map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [r.top, r.height] : 0; })])`);
    let was = await where();
    for (let same = 0, i = 0; same < 6 && i < 200; i += 1) { await sleep(55); const now = await where(); same = now === was ? same + 1 : 0; was = now; }
  };
  /** Where the mouse would press this, and whether that is what it hits. */
  const spot = (selector) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); const r = e?.getBoundingClientRect(); if (!r?.width) return null; const [x, y] = [r.left + r.width / 2, r.top + r.height / 2]; const hit = document.elementFromPoint(x, y); return { x, y, hit: Boolean(hit) && (e === hit || e.contains(hit)), top: r.top }; })()`);
  const mouse = (type, { x, y }, clickCount = 1) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
  /** A press where the thing stands: nothing is scrolled for him. It must stand still while the button is down. */
  const press = async (selector) => {
    await wait(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return Boolean(e) && !e.disabled && e.getClientRects().length > 0; })()`);
    const now = await spot(selector);
    assert.ok(now?.hit, `${selector} can be pressed where it stands`);
    await mouse('mousePressed', now);
    await sleep(80);
    const then = await spot(selector);
    await mouse('mouseReleased', now);
    assert.ok(then && Math.abs(then.top - now.top) < 1, `${selector} stands still under the press (${now.top}, ${then?.top})`);
  };

  // ---- Edit ----
  const edit = async (size) => {
    await sized(size);
    await page.go(`#/edit/${ids.edit}`, `document.querySelector('.tx .w') !== null`);
    await wait(`(() => { const v = document.querySelector('#e-video'); return v && v.readyState >= 1; })()`);
    await still();
  };
  const top = { bar: '#top', back: '.etop .back', title: '.etop .vt', steps: '.etop .steps', note: '.etop .saved', heading: '.ehead h1', next: '#e-next', takes: '#e-takes, .e-takes', tabs: '.edoc .tools .seg', times: '.edoc .tools .note', first: '.tx .ln', player: '#e-preview .phone', play: '.epv .vbar', panel: '.fxp' };

  await t.test('1: the words of Edit start in the upper half of his window', async (t) => {
    const all = list();
    for (const size of [...LOW, TALL]) {
      await edit(size);
      const b = await boxes(top);
      t.diagnostic(`${at(size)}: ${JSON.stringify(b)}`);
      await seen('edit-first', size);
      await page.guards(size[0]);
      if (size === TALL) continue;
      const row = [b.back, b.title, b.steps, b.note].map(([, y1, , y2]) => (y1 + y2) / 2);
      all.ok(b.first[1] <= 295, `${at(size)}: the first sentence starts at ${b.first[1]} px`);
      all.ok(Math.max(...row) - Math.min(...row) <= 4, `${at(size)}: the way back, the title, the steps and the note do not stand in one row (${row})`);
      all.ok(b.title[2] - b.title[0] >= 120, `${at(size)}: the title has ${b.title[2] - b.title[0]} px`);
      all.ok(b.title[2] <= Math.min(b.note[0], b.steps[0]) && (b.note[2] <= b.steps[0] || b.steps[2] <= b.note[0]), `${at(size)}: one lies over another`);
      all.ok(b.play[3] <= size[1], `${at(size)}: the player with its bar ends at ${b.play[3]} px`);
    }
    all.done();
  });

  await t.test('1: "See your takes" stands in the row of the tabs, at every size', async () => {
    const all = list();
    for (const size of [HIS, TALL]) {
      await edit(size);
      const b = await boxes(top);
      all.ok(b.takes[1] >= b.tabs[1] && b.takes[3] <= b.tabs[3] && b.takes[0] > b.tabs[2], `${at(size)}: not beside the tabs (${b.takes}; the tabs ${b.tabs})`);
    }
    await page.size(390);
    await page.go(`#/edit/${ids.edit}`, `document.querySelector('.tx .w') !== null`);
    await still();
    const b = await boxes(top);
    await seen('edit-first', [390, 844]);
    all.ok(b.takes[1] >= b.tabs[3] && Math.abs((b.takes[1] + b.takes[3]) - (b.times[1] + b.times[3])) <= 6, `390: not beside the note under the tabs (${b.takes}; the note ${b.times}; the first words ${b.first})`);
    await page.guards(390);
    all.done();
  });

  await t.test('1: the note about saving never moves the title, and a failure has its buttons in the row', async () => {
    await edit(HIS);
    const was = await boxes(top);
    const hold = await intercept(page, '*/api/content/*/editor*', (r) => (r.method === 'GET' ? null : 'hold'));
    try {
      await press('.ln[data-line="1"] .w:nth-of-type(4)');
      await wait(`(() => { const e = document.querySelector('#e-saving'); return Boolean(e) && !e.hidden; })()`);
      const saving = await boxes(top);
      assert.deepEqual([saving.title, saving.steps], [was.title, was.steps], 'while it is saving');
      await hold.release(errorJson(500, 'internal', 'The disk is full.'));
      await wait(`document.querySelector('.etop [data-retry]') !== null`);
      await still();
    } finally { await hold.off(); }
    const b = await boxes({ ...top, act: '.etop #e-sacts .btn' });
    await seen('edit-not-saved');
    await press('.etop [data-dismiss]'); // else the page asks before it is left
    assert.ok(b.title[2] - b.title[0] >= 120, `the title has ${b.title[2] - b.title[0]} px beside a failure`);
    assert.ok(b.title[2] <= b.note[0] && b.note[2] <= b.steps[0] && b.act[3] - b.act[1] >= 39.5, `the failure stands between them (${b.note}; the steps ${b.steps}; its button ${b.act})`);
  });

  /** Words of the second sentence are chosen with the keys, where they stand. */
  const choose = async () => {
    await evalJs(`document.querySelector('.ln[data-line="1"] [data-w]').focus({ preventScroll: true })`);
    for (let i = 0; i < 3; i += 1) await key('ArrowRight', 'ArrowRight', 39, true);
    await wait(`document.querySelector('.esel [data-sel="fx"]') !== null`);
  };
  const by = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const PANELS = {
    effects: { open: async () => { await choose(); await by('.esel [data-sel="fx"]'); }, ready: `document.querySelectorAll('.fxp [data-fx-lib]').length > 3` },
    show: { open: async () => { await choose(); await by('.esel [data-sel="over"]'); }, ready: `document.querySelectorAll('.ovp .ov-file img').length === 5 && [...document.querySelectorAll('.ovp .ov-file img')].every((i) => i.complete && i.naturalWidth > 0)` },
    captions: { open: () => by('[data-cs="open:captions"]'), ready: `document.querySelector('.cs-panel') !== null` },
    music: { open: () => by('[data-cs="open:sound"]'), ready: `document.querySelector('.cs-panel [data-cs^="hear:"]') !== null` },
    ask: { open: async () => { await by('.emore > summary'); await by('[data-askfor="open"]'); }, ready: `document.querySelector('#e-ask-text') !== null` },
    changed: { open: () => by('#e-chg-open'), ready: `document.querySelector('#e-changes .fxp') !== null` },
  };
  const opened = async (name) => { await PANELS[name].open(); await wait(PANELS[name].ready, 60_000); await still(); };

  await t.test('2: a panel that he opens at the top of the page is whole, and so are the player and his first words', async (t) => {
    const cut = [];
    for (const name of Object.keys(PANELS)) {
      await edit(HIS);
      assert.equal(await evalJs('scrollY'), 0);
      await opened(name);
      const b = await boxes(top);
      const y = await evalJs('Math.round(scrollY)');
      t.diagnostic(`${name}: page at ${y}, panel ${b.panel[1]} to ${b.panel[3]}, player ${b.player[1]} to ${b.play[3]}, first words at ${b.first[1]}`);
      await seen(`edit-panel-${name}`);
      if (b.panel[1] < 0 || b.panel[3] > HIS[1] || b.player[1] < 0 || b.play[3] > HIS[1] || b.first[1] < 0) cut.push(`${name}: panel ${b.panel[1]} to ${b.panel[3]}, player ${b.player[1]} to ${b.play[3]}, first words at ${b.first[1]}`);
      await page.guards(HIS[0]);
    }
    assert.deepEqual(cut, [], `whole in ${HIS[1]} px`);
  });

  await t.test('2: with less movement it is there at once; in a high window, and further down the page, nothing moves', async (t) => {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await edit(HIS);
    await evalJs(`window.__seen = []; addEventListener('scroll', () => window.__seen.push(Math.round(scrollY)))`);
    await opened('captions');
    t.diagnostic(`less movement: the page stood at ${await evalJs('JSON.stringify([...new Set(window.__seen)])')}`);
    assert.equal(await evalJs('new Set(window.__seen).size'), 1, 'one step, no slide');
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    await edit(TALL);
    await opened('captions');
    await seen('edit-panel-captions', TALL);
    assert.equal(await evalJs('scrollY'), 0, 'a high window has room for the panel');
    await edit([1280, 800]);
    const words = (await boxes(top)).first[1];
    await opened('captions');
    assert.equal((await boxes(top)).first[1], words, 'the row of the tabs is as high beside a panel, so his words stay where they are');
    await edit(HIS);
    await evalJs('scrollTo(0, 260)');
    await still();
    const from = await evalJs('scrollY');
    await opened('changed');
    assert.equal(await evalJs('scrollY'), from, 'further down the panel stands whole already');
  });

  await t.test('2: a double press on the way in opens the panel and cuts no word that comes under the mouse', async () => {
    await edit(HIS);
    await choose();
    const cuts = () => evalJs(`[...document.querySelectorAll('.tx .w.cut')].map((e) => e.dataset.w).join()`);
    const before = await cuts();
    const here = await spot('.esel [data-sel="fx"]');
    assert.ok(here.hit);
    for (const n of [1, 2]) { await mouse('mousePressed', here, n); await mouse('mouseReleased', here, n); await sleep(110); }
    await wait(PANELS.effects.ready, 60_000);
    await still();
    assert.equal(await cuts(), before, 'no word was cut');
    const b = await boxes(top);
    assert.ok(b.panel[1] >= 0 && b.panel[3] <= HIS[1], `the panel is whole (${b.panel})`);
  });

  await t.test('6: leaving Edit while the picture of a web page is being taken asks first, as for a change that is not saved', async () => {
    await edit(HIS);
    const hold = await intercept(page, '*/pages/capture', () => 'hold'); // no site is opened: the answer is made up below
    try {
      await opened('show');
      await press('.ovp [data-ov-do="web"]');
      await wait(`document.activeElement?.id === 'ov-weblink'`);
      await type(page, 'https://example.org/seeds');
      await press('.ovp [data-ov-do="getpage"]');
      for (let i = 0; i < 50 && !hold.held.length; i += 1) await sleep(100);
      assert.equal(hold.held.length, 1, 'the page is being taken');
      await evalJs(`location.hash = '#/videos'`);
      for (let i = 0; i < 40 && !(await evalJs(`document.querySelector('#e-leave-dialog')?.open === true`)); i += 1) await sleep(100);
      await seen('edit-leave');
      assert.equal(await evalJs(`document.querySelector('#e-leave-dialog')?.open === true`), true, 'he is asked');
      await press('[data-leave-do="stay"]');
      await wait(`document.querySelector('#e-leave-dialog') === null`);
      assert.equal(await evalJs('location.hash'), `#/edit/${ids.edit}`);
    } finally {
      await hold.release(errorJson(503, 'busy', 'The app is busy.'));
      await wait(`document.querySelector('.ovp')?.innerText.includes(${JSON.stringify(FX.web.busy)})`); // nothing is on its way any more: the page can be left
      await hold.off();
    }
  });

  await t.test('2: a clip stands over the words: the panel shows its three places and the black button at once, and the note about the draft fits the row', async (t) => {
    await edit(HIS);
    await opened('show');
    await by('.ovp [data-ov-file="ast_planner"]');
    await wait(`document.querySelector('.ovp .ov-strip') !== null && document.querySelector('.ovp [data-ov-do="play"]') !== null`);
    await wait(`document.querySelector('.etop .saved')?.textContent.includes('Saved in your draft')`); // else the page asks before it is left
    await still();
    const b = await boxes({ ...top, strip: '.ov-strip', places: '.ov-places', black: '.ovp [data-ov-do="play"]' });
    t.diagnostic(JSON.stringify(b));
    await seen('edit-clip');
    assert.ok(b.panel[3] <= HIS[1] && b.black[3] <= b.panel[3] - 4, `the black button ends at ${b.black[3]}, the panel at ${b.panel[3]}`);
    assert.ok(b.title[2] - b.title[0] >= 120 && b.title[2] <= b.note[0] && b.note[2] <= b.steps[0], `the note about the draft stands between the title and the steps (${b.note}; the steps ${b.steps})`);
    await evalJs('scrollTo(0, 0)');
    await still();
    await seen('edit-draft');
    const first = (await boxes(top)).first[1];
    t.diagnostic(`the first sentence starts at ${first} px`);
    assert.ok(first <= 295, `with two lines over the player the first sentence starts at ${first} px`);
  });

  // ---- Check ----
  const check = async (id, size) => {
    await sized(size);
    await page.go(`#/review/${id}`, `document.querySelector('.review-video') !== null && document.querySelector('.review-video').readyState >= 1`);
    await still();
  };
  const parts = { title: '.rv-head h2', video: '.review-video', says: '.rv-left figcaption', ok: '#rv-slot-0', change: '[data-change="open"]' };

  await t.test('3: in Check the video is as high as his window allows, and in its shape', async (t) => {
    const all = list();
    for (const [name, id] of [['check', ids.check], ['check-approved', ids.approved]]) {
      for (const size of [...LOW, TALL]) {
        await check(id, size);
        const b = await boxes(parts);
        const inner = await evalJs(`(() => { const v = document.querySelector('.review-video'); return [v.clientWidth, v.clientHeight]; })()`);
        t.diagnostic(`${name} ${at(size)}: ${JSON.stringify(b)}, the picture ${inner.join(' x ')}`);
        await seen(name, size);
        await page.guards(size[0]);
        all.ok(Math.abs(inner[1] / inner[0] - 16 / 9) < 0.03, `${name} ${at(size)}: its shape (${inner.join(' x ')})`);
        if (size === TALL) continue;
        all.ok(b.video[3] <= size[1] - 8 && b.says[3] <= size[1], `${name} ${at(size)}: it ends at ${b.video[3]}, its sentence at ${b.says[3]}`);
        all.ok(b.video[3] - b.video[1] >= size[1] * 0.52, `${name} ${at(size)}: ${b.video[3] - b.video[1]} px of ${size[1]}`);
      }
    }
    all.done();
  });

  await t.test('4: Reject at the pace of a hand: every button stands still under the press, and one request goes out', async (t) => {
    await check(ids.refuse, HIS);
    const hold = await intercept(page, '*/reject', () => 'hold');
    const near = (selector) => evalJs(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'nearest' })`); // he scrolls until he sees it
    const hand = async (selector) => { await near(selector); await still(); await sleep(WAIT_MS + 100); await press(selector); };
    try {
      await hand('[data-change="open"]');
      await wait('document.querySelector("[data-pd=reject]:not([disabled])") !== null'); // the job list is read
      await hand('[data-pd="reject"]');
      await hand('#pd-why');
      await type(page, 'Too slow at the start');
      assert.equal(await evalJs(`document.querySelector('#pd-why').value`), 'Too slow at the start');
      t.diagnostic(`the question: ${JSON.stringify(await boxes({ why: '#pd-why', go: '[data-pd="go"]', keep: '[data-pd="no"]' }))}`);
      await seen('check-reject');
      await hand('[data-pd="go"]');
      for (let i = 0; i < 50 && !hold.held.length; i += 1) await sleep(100);
      assert.equal(hold.held.length, 1, 'one reject request is on its way');
      await hold.release(errorJson(409, 'conflict', 'This video cannot be rejected now.'));
    } finally { await hold.off(); }
  });

  // ---- Captions and sound ----
  const captions = async (id, size) => {
    await sized(size);
    await page.go(`#/captions/${id}?from=make`, 'document.querySelector(".cd-frame image") !== null && document.querySelector(".snd-hear") !== null');
    await still();
  };
  const pick = async (look) => {
    await evalJs(`document.querySelector('[data-cap="${look}"]').click()`);
    await wait(`document.querySelector('[data-cap="${look}"]')?.getAttribute('aria-pressed') === 'true'`);
    await still();
  };

  await t.test('5: Captions and sound: Save is in sight when the page opens, after a change, and with the slip about changes from before', async (t) => {
    const all = list();
    for (const [k, size] of [HIS, HIS, ...LOW.slice(1), TALL].entries()) { // from the second time on the change of the first is there, not saved
      await captions(ids.captions, size);
      const says = async (when) => {
        const b = await boxes({ title: '.cd-head h2', slip: '.cd-old', still: '.cd-still .cd-frame', save: '#cd-save', line: '.cd-state', looks: '.cd-look' });
        t.diagnostic(`${at(size)} ${when}: page at ${await evalJs('Math.round(scrollY)')}, ${JSON.stringify(b)}`);
        await seen(`captions-${when}`, size);
        if (size === TALL) return;
        all.ok(b.save[1] >= 0 && b.line[3] <= size[1], `${at(size)} ${when}: Save stands from ${b.save[1]} to ${b.save[3]}, its line ends at ${b.line[3]}`);
        all.ok((await spot('#cd-save')).hit, `${at(size)} ${when}: Save cannot be pressed`);
      };
      if (k !== 1) await says('opened');
      else await says('again');
      if (k === 0) { await pick('box'); await says('changed'); }
      await evalJs('scrollTo(0, 9999)');
      await still();
      await says('end');
      await page.guards(size[0]);
    }
    all.done();
  });

  /** The picture he judges the caption by: the piece shown large, or else the whole one. Letters: the height of a capital, px on the screen. */
  const judged = () => evalJs(`(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    const cut = document.querySelector('.cd-cut');
    const whole = document.querySelector('.cd-frame');
    const seen = cut?.getClientRects().length ? cut : whole;
    const texts = [...seen.querySelectorAll('text')];
    const m = texts[0].getScreenCTM();
    const words = texts.map(box);
    return { cut: seen === cut, letters: Number(texts[0].getAttribute('font-size')) * Math.hypot(m.a, m.b) * 0.727, picture: box(seen), whole: box(whole), at: Number(whole.querySelector('text').getAttribute('y')) / 1920,
      caption: { left: Math.min(...words.map((r) => r.left)), right: Math.max(...words.map((r) => r.right)), top: Math.min(...words.map((r) => r.top)), bottom: Math.max(...words.map((r) => r.bottom)) } };
  })()`);
  const drawn = () => evalJs(`document.querySelector('.cd-frame').innerHTML`);
  const setTo = async (button) => {
    const was = await drawn();
    await evalJs(`document.querySelector('${button}').click()`);
    await wait(`document.querySelector('${button}')?.getAttribute('aria-pressed') === 'true'`);
    for (let i = 0; i < 40 && (await drawn()) === was; i += 1) await sleep(60); // the server's answer ("Bottom" and "Auto" can be one place)
    await still();
  };

  await t.test('5: the caption is large enough to judge: a wide piece of the picture round it, and a small whole picture that says where', async (t) => {
    const all = list();
    const near = (a, b, px = 4) => Math.abs(a - b) <= px;
    for (const [k, size] of [HIS, ...LOW].entries()) { // from the second time on with the slip about changes from before
      await captions(ids.judged, size);
      const save = (await boxes({ save: '#cd-save' })).save;
      if (size === HIS) all.ok(near(save[1], 479) && near(save[3], 527), `Save stands from ${save[1]} to ${save[3]}, before this from 479 to 527`);
      const letters = {};
      for (const name of ['small', 'big', 'made']) {
        await setTo(`[data-cs="size:${name}"]`);
        letters[name] = (await judged()).letters;
        if (k < 2) await seen(`captions-size-${name}${k ? '-slip' : ''}`);
      }
      t.diagnostic(`${at(size)}: a capital is ${JSON.stringify(letters)} px high`);
      all.ok(letters.made >= 16, `${at(size)}: the letters are ${letters.made.toFixed(1)} px high`);
      all.ok(letters.made - letters.small >= 2.5 && letters.big - letters.made >= 2.5, `${at(size)}: the three sizes look alike (${JSON.stringify(letters)})`);
      const places = {};
      for (const place of ['top', 'middle', 'bottom', 'auto']) {
        await setTo(`[data-place="${place}"]`);
        const { cut, caption: c, picture: p, whole: w, at: where } = await judged();
        if (k < 2) await seen(`captions-place-${place}${k ? '-slip' : ''}`);
        const middle = ((c.top + c.bottom) / 2 - p.top) / (p.bottom - p.top);
        places[place] = where;
        all.ok(cut && middle > 1 / 3 && middle < 2 / 3, `${at(size)}, ${place}: the caption stands at ${middle.toFixed(2)} of the picture's height`);
        all.ok(c.left >= p.left && c.right <= Math.min(p.right, w.left), `${at(size)}, ${place}: the caption is cut, or the small picture lies on it (${JSON.stringify({ c, w })})`);
        all.ok(w.right - w.left >= 40 && w.top >= p.top && w.bottom <= p.bottom && w.right <= p.right, `${at(size)}, ${place}: the whole picture stands small in the corner (${JSON.stringify(w)})`);
      }
      all.ok(places.top < places.middle && places.middle < places.bottom, `the small picture tells the places apart (${JSON.stringify(places)})`);
      await page.guards(size[0]);
    }
    await captions(ids.judged, [1101, 620]); // the narrowest window with this arrangement
    const narrow = await judged();
    await seen('captions-opened', [1101, 620]);
    all.ok(narrow.letters >= 14 && narrow.caption.right <= narrow.whole.left && (await boxes({ line: '.cd-state' })).line[3] <= 620, `1101 x 620: ${JSON.stringify(narrow)}`);
    await page.guards(1101);
    await captions(ids.judged, TALL);
    const { cut, picture } = await judged();
    all.ok(!cut && picture.right - picture.left > 280, 'in a high window the whole picture is large, as before');
    all.done();
  });

  await t.test('5: Save of an approved video asks first: the question comes into sight, with its answers', async (t) => {
    await captions(ids.asks, HIS);
    await pick('box');
    await press('#cd-save');
    await wait('document.querySelector(".cd-ask") !== null');
    await still();
    const b = await boxes({ ask: '.cd-ask', yes: '[data-cs="save:yes"]', no: '[data-cs="save:no"]' });
    t.diagnostic(`the question: ${JSON.stringify(b)}`);
    await seen('captions-asks');
    assert.ok(b.ask[1] >= 0 && b.ask[3] <= HIS[1] - 8, `the question stands from ${b.ask[1]} to ${b.ask[3]}`);
    for (const answer of ['yes', 'no']) assert.ok((await spot(`[data-cs="save:${answer}"]`)).hit, answer);
  });

  await t.test('5: after Save', async (t) => {
    await captions(ids.captions, HIS);
    await press('#cd-save');
    await wait('document.querySelector("#cd-saved") !== null');
    await still();
    const b = await boxes({ saved: '#cd-saved', full: '[data-cs="full"]' });
    t.diagnostic(JSON.stringify(b));
    await seen('captions-saved');
    assert.ok(b.saved[1] >= 0 && b.saved[3] <= HIS[1], 'it says that it is saved');
  });
});
