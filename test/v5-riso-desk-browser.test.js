// The paper reel desk in a real browser, on the seeded throw-away server with no worker (jobs stay queued). The video, its words, the
// drawings, the takes and the finished video are made up: flat shapes and tones from ffmpeg. It presses the real buttons at 1440 and 390.
// Kaggle is never reached: the accounts and the start of a run are answered inside the browser, and nothing else of Riso runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { openDatabase } from '../src/db/database.js';
import { updateSettings } from '../src/core/settings.js';
import { insertEpisode, insertStep, updateStep } from '../src/riso/steps-store.js';
import { publishDraft, slugFor, writeDraft } from '../src/riso/from-content/folder.js';
import { makePackage } from './caption-anchors-helpers.js';
import { startKit, skip as noBrowser, click, answer, intercept, okJson, textOf, count } from './v5-ui3-browser-kit.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: every job this test causes stays queued

const skip = noBrowser || (!locateFfmpeg() ? 'no ffmpeg' : false);
const LINES = [
  'Aapka paudha dhoop se nahi, zyada paani se marta hai.',
  'Paani dene se pehle ek ungli mitti mein daalo.',
  'Mitti chipak jaaye toh ek din aur ruko.',
  'Gamle ke neeche chhed nahi hai toh gamla badal do.',
  'Paani subah do, raat ko nahi.',
  'Kaunsa paudha bachana hai, comment mein batao.',
];
const INK = ['0xFF5FA8', '0x3B63FF', '0x12688F', '0xF7DF2E', '0xC9186A', '0x7FE0A8'];

/** A made-up sheet of six drawings in two inks. */
async function drawnSheet(file) {
  const boxes = INK.map((ink, i) => {
    const x = 40 + i * 366;
    const y = 90;
    return [`drawbox=x=${x}:y=${y}:w=280:h=460:color=0xFBF6E8:t=fill`, `drawbox=x=${x + 70}:y=${y + 260}:w=140:h=130:color=${ink}:t=fill`,
      `drawbox=x=${x + 125}:y=${y + 110}:w=30:h=160:color=0x2E6B4A:t=fill`, `drawbox=x=${x + 60}:y=${y + 130}:w=80:h=44:color=${INK[(i + 2) % 6]}:t=fill`,
      `drawbox=x=${x + 150}:y=${y + 90}:w=90:h=50:color=${INK[(i + 1) % 6]}:t=fill`, `drawbox=x=${x + 30}:y=${y + 410}:w=220:h=12:color=0x16140F:t=fill`].join(',');
  }).join(',');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0xE4DAC2:s=2190x640', '-vf', boxes, '-frames:v', '1', '-q:v', '4', file]);
}

async function drawnVideo(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0xFBF6E8:s=270x480:r=10:d=4', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4',
    '-vf', 'drawbox=x=70:y=270:w=130:h=120:color=0xFF5FA8:t=fill,drawbox=x=124:y=130:w=24:h=150:color=0x2E6B4A:t=fill,drawbox=x=60:y=150:w=70:h=40:color=0x3B63FF:t=fill,drawbox=x=40:y=420:w=190:h=10:color=0x16140F:t=fill',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
}

const dirs = {};
let reel; // the reel the test walks: ids and folders

function withDb(fn) {
  const db = openDatabase(paths.db);
  try { return fn(db); } finally { db.close(); }
}

/** A finished step written the way the jobs write it. */
function step(db, kind, status, result, more = {}) {
  const made = insertStep(db, { episodeId: reel.episodeId, kind, status: 'running', inputKey: `${kind}:${Math.random()}`, parentId: more.parentId ?? null });
  updateStep(db, made.id, { status, resultJson: result, error: more.error ?? null });
  return made.id;
}

async function prepare(db) {
  const base = path.join(paths.data, 'riso-desk');
  Object.assign(dirs, { reels: path.join(base, 'reels'), work: path.join(base, 'work'), scratch: path.join(base, 'scratch') });
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  process.env.ASM_REELS_PROJECTS_ROOT = dirs.reels;
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ risoWorkDir: dirs.work, risoScratchDir: dirs.scratch }));
  updateSettings(db, { risoReels: { enabled: true } });

  const video = (title) => {
    const item = createContentItem(db, { title, language: 'hinglish' });
    const { takePlan: _, ...pkg } = makePackage();
    const scenes = pkg.scenes.map((s, i) => ({ ...s, narration: LINES[i] }));
    const version = addVersion(db, item.id, { ...pkg, title, topic: { ...pkg.topic, title }, language: 'hinglish', scenes, claims: [] }, { createdBy: 'test' });
    return { item, version };
  };
  const made = video('Paudha paani se kyun marta hai');
  const slug = slugFor(made.item.id, made.version.version_no);
  const units = LINES.map((text, i) => ({ id: `u${i + 1}`, lines: [i + 1], text }));
  publishDraft(dirs.reels, writeDraft(dirs.reels, { slug, contentId: made.item.id, versionId: made.version.id, series: 'From your scripts', number: 1, title: made.item.title }, { lines: LINES, units }), slug);
  const episode = insertEpisode(db, { reelRel: slug, series: 'From your scripts', number: 1, title: made.item.title, manifestSha: 'from-content' });
  reel = { episodeId: episode.id, contentId: made.item.id, dir: path.join(dirs.reels, slug) };
  reel.guess = step(db, 'stills', 'done', { estimated: true, count: 6, contentId: made.item.id, versionId: made.version.id });
  await drawnSheet(path.join(reel.dir, 'app', 'stills', reel.guess, 'sheet.jpg'));
  const other = video('Subah ki chai se pehle paani');
  return { contentId: made.item.id, otherId: other.item.id };
}

/** The voice and the takes of the reel, as a collected run leaves them. */
async function addTakes() {
  const run = path.join(dirs.work, 'voice-data', 'rvr_demo');
  fs.mkdirSync(run, { recursive: true });
  const asr = Object.fromEntries(LINES.map((text, i) => [`u${i + 1}`, {
    text, best_seed: 7,
    takes: [7, 21, 42].map((seed) => ({ seed, dur: 2.4, heard: seed === 42 ? text.replace(/paani/i, 'pani') : text, score: seed === 7 ? 0.98 : 0.9 })),
  }]));
  fs.writeFileSync(path.join(run, 'asr.json'), JSON.stringify(asr));
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1', path.join(run, 'v_u1_s21.wav')]);
}

/** Saves a JPG of the whole page when ASM_SHOTS_DIR is set. */
const jpg = (page) => async (name) => {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.wait('[...document.images].every((i) => i.complete)');
  await new Promise((done) => setTimeout(done, 350));
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: true });
  fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
};

const now = (key) => `document.querySelector('.rd-row[data-row="${key}"][aria-current="step"]')`;
const posted = (page, part) => page.writes().filter(([m, url]) => m === 'POST' && url.includes(part));
const bodyOf = (call) => JSON.parse(call[2] ?? '{}');
/** The main button of the next step is on the first screen, nothing to scroll for. */
const inSight = async (page) => assert.equal(await page.evalJs(`(() => { const b = document.querySelector('[aria-current="step"] .btn.y'); if (!b) return 'none'; window.scrollTo(0, 0); const r = b.getBoundingClientRect(); return r.bottom <= innerHeight ? 'ok' : Math.round(r.bottom); })()`), 'ok');

// On a narrow window: nothing wider than the window (the failure names what is), then the usual guards.
test('the paper reel desk: from the script to Check, by his own presses only', { skip, timeout: 240_000 }, async (t) => {
  const { seed, page } = await startKit(t, { prepare });
  const shot = jpg(page);
  const desk = () => page.go(`#/riso/${reel.episodeId}`, `!!document.querySelector('[aria-current="step"]') && [...document.images].every((i) => i.complete)`); // a drawing that loads late would move the buttons under the mouse
  const fits = async () => {
    assert.deepEqual(await page.evalJs(`[...document.querySelectorAll('body *')].filter((e) => document.documentElement.scrollWidth > 390 && e.getBoundingClientRect().right > 390.5).slice(0, 8).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))`), [], 'nothing wider than the window');
    await page.guards(390);
  };
  const api = await intercept(page, '*/api/*', (req) => {
    if (req.method === 'POST' && req.url.endsWith('/note')) return 'hold';
    if (req.url.endsWith('/api/riso/voice/accounts')) return okJson({ accounts: [{ owner: 'demo-maker', slot: 1 }, { owner: 'demo-friend', slot: 2 }], runsInUse: 0, maxRuns: 2, slotsAvailable: true });
    if (req.url.endsWith('/api/cloud/accounts')) return okJson({ budgetMinutes: 1800, accounts: [{ slot: 1, owner: 'demo-maker', minutes: 212 }], others: [] });
    if (req.method === 'POST' && req.url.endsWith('/voice')) return okJson({ runId: 'rvr_new', stepId: 'rs_new' });
    return null;
  });
  t.after(() => api.off().catch(() => {}));

  // The voice is next. Opening the page only read.
  await desk();
  await page.wait(`!!${now('voice')}`);
  assert.deepEqual(page.writes(), []);
  await inSight(page);
  await page.guards(1440);
  await shot('desk-voice-1440');
  await page.wait('!!document.querySelector("[data-browse]:not([hidden])")');
  await click(page, '[data-browse]');
  const pixel = () => page.evalJs('[...document.querySelector(".rd-pictures canvas").getContext("2d").getImageData(180,400,1,1).data]');
  const pink = await pixel();
  assert.ok(pink[0] > 220 && pink[1] < 140);
  await click(page, '[data-next]');
  const blue = await pixel();
  assert.ok(blue[0] < 100 && blue[2] > 220);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  assert.equal(await page.evalJs('document.querySelector(".rd-turn select").value'), '2');
  // The owner's real window is low: the picture is what he looks at, so it gets the height and the controls stand beside it.
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 580, deviceScaleFactor: 1, mobile: false });
  await page.wait('innerHeight === 580');
  await shot('pictures-review-1280x580');
  const low = await page.evalJs(`(() => { const box = (q) => document.querySelector(q).getBoundingClientRect(); const c = box('.rd-pictures canvas'); return { high: Math.round(c.height), shape: +(c.width / c.height).toFixed(2), inside: box('.rd-pictures').bottom <= innerHeight && box('[data-reference]').bottom <= innerHeight && document.querySelector('.rd-pictures').scrollHeight <= document.querySelector('.rd-pictures').clientHeight }; })()`);
  assert.ok(low.high >= 450, JSON.stringify(low));
  assert.deepEqual([low.shape, low.inside], [0.56, true], JSON.stringify(low));
  await page.size(390);
  await page.wait('innerWidth === 390');
  assert.equal(await page.evalJs('document.querySelector(".rd-pictures").scrollWidth <= document.querySelector(".rd-pictures").clientWidth'), true);
  await shot('pictures-review-390');
  await page.evalJs('document.querySelector("#rd-note").value = "Old note"');
  await click(page, '[data-reference]');
  assert.equal(await page.evalJs('document.activeElement.value'), 'Old note\nPicture 3 · ');
  assert.deepEqual(page.writes(), []);
  await page.guards(390);
  await answer(page, '[data-act="note"]');
  await page.wait('document.querySelector("[data-act=note]").disabled || document.querySelector("[data-note-said]").textContent');
  assert.equal(await textOf(page, '[data-note-said]'), '');
  assert.deepEqual(posted(page, '/note').map(bodyOf), [{ text: 'Old note\nPicture 3 ·' }]);
  await page.evalJs('document.querySelector("#rd-note").value = "My next thought"');
  assert.equal(api.held.length, 1);
  await api.release(okJson({}));
  await page.wait('!document.querySelector("[data-act=note]").disabled');
  assert.equal(await page.evalJs('document.querySelector("#rd-note").value'), 'My next thought');
  assert.match(await textOf(page, '[data-note-said]'), /still need saving/);
  await page.evalJs('document.querySelector("#rd-note").value = "First thought"');
  await answer(page, '[data-act="note"]');
  await page.wait('document.querySelector("[data-act=note]").disabled');
  await page.evalJs('document.querySelector("#rd-note").value = "First thought\\nand one more"');
  await api.release(okJson({}));
  await page.wait('!document.querySelector("[data-act=note]").disabled');
  assert.equal(await page.evalJs('document.querySelector("#rd-note").value'), 'and one more', 'the saved part is not sent a second time');
  await page.size(320);
  await click(page, '[data-browse]');
  const beyond = await page.evalJs(`[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > 320.5).slice(0, 12).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))`);
  await shot('pictures-review-320');
  assert.deepEqual(beyond, []);
  await page.guards(320);
  assert.ok(await page.evalJs('document.querySelector(".rd-pictures").scrollWidth <= document.querySelector(".rd-pictures").clientWidth'));
  await page.evalJs('const pick = document.querySelector(".rd-turn select"); pick.value = "5"; pick.dispatchEvent(new Event("change"))');
  assert.ok(await page.evalJs('document.querySelector("[data-next]").disabled'));
  await page.key('Escape', 'Escape', 27);
  await page.wait('!document.querySelector(".rd-pictures")');
  assert.equal(await page.evalJs('document.activeElement.dataset.browse'), '6');
  await page.size(1440);

  // What a Kaggle run uses is said before anything starts; "Not now" starts nothing.
  await click(page, '[data-act="voice-ask"]');
  await page.wait(`!!document.querySelector('.rd-ask')`);
  const ask = await textOf(page, '.rd-ask');
  assert.match(ask, /6 lines, 8 takes of each line/);
  assert.match(ask, /212 of 1,800 GPU minutes/);
  assert.match(ask, /your voice sample/);
  await shot('desk-ask-1440');
  await answer(page, '[data-act="voice-no"]');
  await page.wait(`!document.querySelector('.rd-ask')`);
  assert.deepEqual(posted(page, '/voice'), []);
  await click(page, '[data-act="voice-ask"]');
  await answer(page, '[data-act="voice-start"]');
  await page.wait(`!document.querySelector('.rd-ask')`);
  assert.deepEqual(posted(page, `/episodes/${reel.episodeId}/voice`).map(bodyOf), [{ account: 'demo-maker' }]);

  // The voice came back and the takes are chosen: he listens, takes another one for a line, and has it put in.
  await addTakes();
  withDb((db) => {
    reel.voice = step(db, 'voice', 'done', { runDir: 'rvr_demo', source: 'kaggle' });
    reel.pick = step(db, 'pick', 'done', { voiceDir: 'vo_v1', missing: ['u3'], picksFile: null }, { parentId: reel.voice });
  });
  await desk();
  await page.wait(`document.querySelectorAll('.rd-line').length === 6`);
  await inSight(page);
  await click(page, '[data-act="others"][data-unit="u1"]');
  await page.wait(`!!document.querySelector('[data-seed="21"]')`);
  await click(page, '[data-act="play"][data-file="v_u1_s21.wav"]');
  await click(page, '[data-act="choose"][data-unit="u1"][data-seed="21"]');
  await page.wait(`!!document.querySelector('[data-act="repick"]')`);
  await page.guards(1440);
  await shot('desk-takes-1440');
  await click(page, '[data-act="repick"]');
  await page.wait(`${now('takes')}?.innerText.includes('listening')`);
  assert.deepEqual(posted(page, '/pick').map(bodyOf), [{ overrides: { u1: 21 } }]);
  // The stand-in for the pick job: like the real one it writes which take each line has now.
  fs.mkdirSync(path.join(reel.dir, 'voice'), { recursive: true });
  fs.writeFileSync(path.join(reel.dir, 'voice', 'picks_v2.json'), JSON.stringify({ picks: [{ id: 'u1', seed: 21 }] }));
  withDb((db) => {
    const queued = db.get("SELECT id FROM riso_steps WHERE kind = 'pick' AND status = 'queued'");
    db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'riso.pick'");
    updateStep(db, queued.id, { status: 'done', resultJson: { voiceDir: 'vo_v2', picksFile: 'voice/picks_v2.json', missing: [] } });
    reel.pick = queued.id;
  });
  await desk();
  await click(page, '[data-act="use"]');
  await page.wait(`!!${now('timing')}`);

  // Timing, then the real pictures, which he says yes to.
  await inSight(page);
  // The same in his low window, with a sheet as tall as a real one (20 drawings, 2190 x 2578).
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 580, deviceScaleFactor: 1, mobile: false });
  await page.wait('innerHeight === 580');
  await page.evalJs('document.querySelector(".is-done .rd-proof img").style.aspectRatio = "2190 / 2578"');
  await inSight(page);
  await shot('desk-timing-1280x580');
  await page.evalJs('document.querySelector(".is-done .rd-proof img").style.aspectRatio = ""');
  await page.size(1440);
  await page.wait('innerHeight === 900');
  await click(page, '[data-act="timing"]');
  await page.wait(`${now('timing')}?.innerText.includes('timing every line')`);
  withDb((db) => {
    reel.timing = db.get("SELECT id FROM riso_steps WHERE kind = 'timeline'").id;
    db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'riso.timeline'");
    updateStep(db, reel.timing, { status: 'done', resultJson: { voiceDir: 'vo_v2', readcheck: { ok: 6, total: 6 } } });
    reel.stills = step(db, 'stills', 'done', { voiceDir: 'vo_v2', count: 6 }, { parentId: reel.timing });
  });
  await drawnSheet(path.join(reel.dir, 'app', 'stills', reel.stills, 'sheet.jpg'));
  await desk();
  await page.wait(`!!${now('pictures')}`);
  await inSight(page);
  await page.guards(1440);
  await shot('desk-pictures-1440');
  const earlier = page.writes().length;
  await click(page, '[data-browse]');
  assert.match(await textOf(page, '.rd-pictures'), /timing of your voice/);
  await shot('pictures-review-1440');
  await click(page, '[data-dismiss]');
  assert.equal(page.writes().length, earlier);
  await click(page, '[data-act="pictures-ok"]');
  await page.wait(`!!${now('video')}`);

  // The video: asked for, seen being made, checked, watched, sent.
  await click(page, '[data-act="render"]');
  await page.wait(`!!document.querySelector('[data-act="stop-ask"]')`);
  assert.deepEqual(posted(page, '/render').map(bodyOf), [{ voiceDir: 'vo_v2' }]);
  await shot('desk-making-1440');
  await drawnVideo(path.join(dirs.scratch, 'jobs', 'demo', 'out', 'final.mp4'));
  fs.mkdirSync(path.join(reel.dir, 'app'), { recursive: true });
  fs.copyFileSync(path.join(dirs.scratch, 'jobs', 'demo', 'out', 'final.mp4'), path.join(reel.dir, 'app', 'final.mp4'));
  withDb((db) => {
    db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'riso.render'");
    const render = step(db, 'render', 'done', { voiceDir: 'vo_v2', outRel: 'jobs/demo/out' });
    step(db, 'gate', 'done', { allOk: true, failed: [] }, { parentId: render });
    reel.render = render;
  });
  await desk();
  await page.wait(`!!${now('send')} && document.querySelector('.rd-screen video')?.readyState >= 1`);
  assert.equal(await page.evalJs(`(async () => { const v = document.querySelector('.rd-screen video'); v.currentTime = 2; await new Promise((r) => setTimeout(r, 600)); return Math.round(v.currentTime); })()`), 2, 'the video can be jumped in');
  await inSight(page);
  await page.guards(1440);
  await shot('desk-send-1440');

  // The same stage on a phone-sized window of the laptop.
  await page.size(390);
  await desk();
  await page.wait(`!!${now('send')}`);
  await inSight(page);
  await fits();
  await shot('desk-send-390');

  await click(page, '[data-act="send"]');
  await page.wait(`${now('send')}?.innerText.includes('being checked')`);
  assert.deepEqual(posted(page, '/file').map(bodyOf), [{ mode: 'save' }]);
  assert.equal(await count(page, '[data-act="send"]'), 0, 'nothing to press twice');

  await page.go('#/riso', `!!document.querySelector('.rd-reels')`);
  assert.match(await textOf(page, '.rd-reels'), /Next: Send to Check/);
  await fits();
  await shot('list-390');

  // A video with no reel: the way in starts one only by a press.
  await page.go(`#/riso/video/${seed.otherId}`, `!!document.querySelector('[data-act="start"]')`);
  assert.deepEqual(posted(page, '/from-content'), []);
  await fits();
  await shot('start-390');

  await page.size(1440);
  await page.go(`#/riso/video/${seed.contentId}`, `location.hash === '#/riso/${reel.episodeId}'`);

  withDb((db) => updateSettings(db, { risoReels: { enabled: false } }));
  await page.go('#/riso', `document.body.innerText.includes('Paper drawing is off')`);
  assert.equal(await count(page, 'a.tlink'), 1);
  await page.guards(1440);
});
