// UI3 "Before the voice is made", in a real browser on the seeded throw-away server with no worker (jobs stay queued, so they can be counted; nothing
// is made or sent). All videos, words, pages and sounds are made up. What stopped on Make, and Watch the plan, AI clips or none, the box for a change and the quick video, at 1440 and 390 with real presses.
// Optional: ASM_SHOTS_DIR=<folder> saves <name>.jpg of what he sees.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { paths } from '../src/config.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { voiceTextFingerprint } from '../src/content/voice-candidates.js';
import { nowIso } from '../src/core/util.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { START as S } from '../public/v5/strings/en.make-start.js';
import { WATCH as W } from '../public/v5/strings/en.plan-watch.js';
import { startKit, skip, click, count, focused, intercept, okJson, rectOf, sleep, textOf, type } from './v5-ui3-browser-kit.mjs';
import { planVideo } from './plan-hold-helpers.js';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: every job this test causes stays queued

/** With nothing made the shot board and its voice row wait under "Or go shot by shot": a press opens them. */
const openShots = async (page) => { if (await count(page, '.mk-fold[aria-expanded="false"]')) await click(page, '.mk-fold'); };

const LINES = [
  'Token kya hota hai, ek minute mein samjho.',
  'AI tumhare words ko chote pieces mein todta hai, aur har piece ka ek number hota hai.',
  'Ek token lagbhag chaar letters ka hota hai.',
  'Try it.',
  'Isliye lambi chat mein AI purani baatein bhool sakta hai, kyunki jagah khatam ho jaati hai.',
  'Ab apni agli chat chhoti rakho, aur dekho farak.',
];
const SECONDS = [3, 6, 4, 2, 7, 4];

/** A made-up web page picture: a white sheet with grey lines of "text" and one marked line. */
function pagePicture(file) {
  const [w, h] = [540, 960];
  const raw = Buffer.alloc((w * 3 + 1) * h, 255);
  const fill = (top, left, width, height, colour) => { for (let y = top; y < top + height; y += 1) for (let x = left; x < left + width; x += 1) raw.set(colour, y * (w * 3 + 1) + 1 + x * 3); };
  for (let y = 0; y < h; y += 1) raw[y * (w * 3 + 1)] = 0;
  fill(0, 0, w, 66, [233, 236, 240]);
  fill(120, 42, 375, 39, [40, 44, 52]);
  fill(174, 42, 285, 39, [40, 44, 52]);
  fill(411, 36, 468, 36, [255, 232, 90]);
  for (let i = 0; i < 16; i += 1) fill(270 + i * 39, 42, i % 3 === 2 ? 315 : 450, 13, i === 4 ? [90, 80, 30] : [168, 172, 180]);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

/** A quiet made-up voice: `seconds` of a low hum, 8 kHz mono. */
function humFile(file, seconds) {
  const rate = 8000;
  const data = Buffer.from(Array.from({ length: Math.round(seconds * rate) }, (_, i) => 128 + Math.round(4 * Math.sin(i / 9))));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([head, data]));
}

const asset = (db, { id, kind, file, contentId, meta = {} }) => db.run(
  "INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, privacy_checked, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, 'tokens-explained.png', 'own', 'own', 1, 1, ?, ?, ?)",
  id, kind, file, contentId, nowIso(), JSON.stringify(meta));

/** One made-up AI-voice video with a picture plan of six scenes; `voice` = its voice is made too, with the times above. */
function makeVideo(db, title, { voice = false, clips = null } = {}) {
  const v = planVideo({ db, fullAi: true, aiClipsEngine: clips, noFacts: clips !== null });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', title, v.id);
  const stored = v.pkg();
  const pageId = `ast_page_${v.id}`;
  const picture = path.join(paths.media, 'plan-test', `${pageId}.png`);
  pagePicture(picture);
  asset(db, { id: pageId, kind: 'page_still', file: picture, contentId: v.id });
  const page = { sourceId: stored.sources[0]?.id, marks: [{ text: 'one token is about four letters' }], stamps: [], blurImages: true, coverFields: true };
  const pictures = [null, { kind: 'page', assetId: pageId, page }, { kind: 'motion', motion: { type: 'big', value: '4 letters', sub: 'about one token' } }, null,
    { kind: 'motion', motion: { type: 'rules', title: 'Why it forgets', items: [{ text: 'The chat gets long', missing: false }, { text: 'Old words drop out', missing: false }] } },
    { kind: 'motion', motion: { type: 'end', question: 'How long is *your* chat?', cta: 'Tell me below' } }];
  const base = stored.scenes.slice(0, 6);
  const scenes = LINES.map((line, i) => ({ ...(base[i] ?? { ...base.at(-1), id: `extra${i}` }), narration: line, broll: undefined, ...(clips && i === 3 ? { role: 'explanation' } : {}), ...(pictures[i] ? { broll: pictures[i], shot: 'cutaway' } : {}) }));
  const chosen = scenes.map((s, i) => ({ sceneId: s.id, kind: pictures[i]?.kind === 'motion' ? pictures[i].motion.type : pictures[i]?.kind ?? 'face', by: 'rules', why: 'It shows what the line says.', notes: [] }));
  const voiceId = `ast_voice_${v.id}`;
  if (voice) {
    const file = path.join(paths.media, 'plan-test', `${voiceId}.wav`);
    humFile(file, SECONDS.reduce((a, b) => a + b, 0) - 0.01); // a real file is never exactly as long as the rounded times
    const starts = SECONDS.map((_, i) => SECONDS.slice(0, i).reduce((a, b) => a + b, 0));
    asset(db, { id: voiceId, kind: 'voice_narration', file, contentId: v.id, meta: { narrationFingerprint: voiceTextFingerprint(scenes), scenes: scenes.map((s, i) => ({ id: s.id, start: starts[i], end: starts[i] + SECONDS[i] })) } });
  }
  addVersion(db, v.id, { ...stored, scenes, ...(voice ? { voice: { ...stored.voice, narrationAssetId: voiceId } } : {}), storyboard: { ...stored.storyboard, scenes: chosen } }, { createdBy: 'test' });
  return v.id;
}

/** Its quick video is made: a small silent film of the made-up page, three seconds long. */
async function withQuick(db, id) {
  const dir = path.join(paths.media, id, 'rnd_quick1');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'video.mp4');
  await ffmpeg(['-y', '-loop', '1', '-i', path.join(paths.media, 'plan-test', `ast_page_${id}.png`), '-t', '3', '-r', '10', '-vf', 'scale=270:480', '-pix_fmt', 'yuv420p', file]);
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, created_at, finished_at) VALUES ('rnd_quick1', ?, ?, 'preview', ?, ?, 3, ?, ?)", id, currentVersion(db, id).id, dir, file, nowIso(), nowIso());
  return id;
}

const prepare = async (db) => ({ ids: { plan: makeVideo(db, 'Token kya hota hai'), voiced: makeVideo(db, 'Tokens: the voice is made', { voice: true }), clips: makeVideo(db, 'Tokens with AI clips', { clips: 'ltx' }),
  quick: await withQuick(db, makeVideo(db, 'Tokens: the quick video is made', { voice: true })) } });

const JOBS = 'SELECT COUNT(*) AS n FROM jobs';
const step = (id, status, error = null) => ({ id, label: 'x', status, error });
const QUOTA = "Kaggle account someone has nearly used this week's free GPU";
const engine = (id, ready = true) => ({ id, label: id, ownVoice: id !== 'kokoro', ready, missing: [], estimate: { chars: 640, minutes: 10 } });
const fullAi = (states, voiceRun = null) => ({ engines: [engine('kokoro'), engine('zonos'), engine('voxcpm2')], elevenlabsCredits: null, humanOnly: false, status: { started: true, steps: states }, voiceRun });
const STOPS = {
  quota: fullAi([step('voice', 'failed', QUOTA), step('storyboard', 'pending'), step('render', 'pending'), step('review', 'pending')], { id: 'vr_1', status: 'failed', error: QUOTA, cancellable: false, needsWords: [] }),
  words: fullAi([step('voice', 'failed', 'x'), step('storyboard', 'pending'), step('render', 'pending'), step('review', 'pending')], { id: 'vr_1', status: 'failed', error: 'needs words', cancellable: false, needsWords: [{ key: 'agentic', word: 'agentic', times: 2, firstLine: 1 }, { key: 'rag', word: 'RAG', times: 1, firstLine: 3 }] }),
  unknown: fullAi([step('voice', 'done'), step('storyboard', 'failed', 'EPERM: open C:/x/y.json'), step('render', 'pending'), step('review', 'pending')]),
};

test('before the voice is made: what stopped, and watching the plan', { skip, timeout: 600_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page } = kit;
  const { ids } = kit.seed;
  const jobs = () => kit.db(JOBS)[0].n;
  /** What he sees now, as a small picture. */
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  const before = jobs();

  await t.test('Make: the voice row opens the AI voice panel; what stopped stands first, with one main button', async () => {
    const id = ids.plan;
    let answerNow = STOPS.quota;
    const net = await intercept(page, `*/api/content/${id}/full-ai`, () => okJson(answerNow));
    for (const width of [1440, 390]) {
      for (const [name, options] of Object.entries(STOPS)) {
        answerNow = options;
        await page.size(width);
        await page.go(`#/make/${id}`, 'document.querySelector(".mk-startbox, .mk-way") !== null');
        await openShots(page);
        await click(page, '.mk-vfix [data-start="aivoice"]');
        await page.wait('document.querySelector(".ms-stopped") !== null');
        assert.equal(await focused(page), 'div#ms-body', `${name}: the focus came to the panel`);
        assert.equal(await count(page, '.ms-stopped ~ .btn.y, .ms-stopped .btn.y'), 1, `${name}: one main button`);
        assert.doesNotMatch(await textOf(page, '#ms-body'), /EPERM|older app/);
        const box = await rectOf(page, '.ms-stopped');
        assert.ok(box.y >= 0 && box.y < 700, `${name} at ${width}: what stopped is in sight (${box.y})`);
        await page.guards(width);
        await shot(`stopped-${name}-${width}`);
      }
    }
    assert.match(await textOf(page, '.ms-stopped'), new RegExp(S.stopped.why.other));
    await net.off();
  });

  for (const width of [1440, 390]) {
    await t.test(`${width}: Watch the plan starts at once, changes at the plan's times, pauses with the space key and jumps by a press on a print`, async () => {
      await page.size(width);
      await page.go(`#/plan/${ids.plan}`, "!!document.querySelector('.pl-body') && !!document.querySelector('.vt')?.textContent");
      await shot(`plan-with-watch-${width}`);
      await click(page, '[data-watch="open"]');
      await page.wait('document.querySelector(".pw") !== null');
      assert.equal(await page.evalJs('document.querySelector(\'[data-slot="body"]\').hidden'), true);
      assert.match(await textOf(page, '.pw-main'), /Pause/);
      const now = () => textOf(page, '[data-pw="scene"]');
      assert.match(await now(), /^Scene 1 of 6/);
      const words = await textOf(page, '.pw-words');
      const [print, main, foot] = [await rectOf(page, '.pw-stack'), await rectOf(page, '.pw-main'), await rectOf(page, '.pw-foot')];
      const tall = await page.evalJs('window.innerHeight');
      assert.ok(print.y >= 0 && main.y + main.h <= tall && foot.y + foot.h <= tall, `the print, Pause and the way back are in sight together at ${width}: ${JSON.stringify({ print, main, foot, tall })}`);
      await shot(`watch-1-${width}`);
      await page.wait('document.querySelector(".pw-words").textContent !== ' + JSON.stringify(words));
      await page.wait('document.querySelector(\'[data-pw="scene"]\').textContent.startsWith("Scene 2")', 15_000);
      await sleep(500);
      await shot(`watch-2-${width}`);
      await page.key(' ', 'Space', 32);
      assert.match(await textOf(page, '.pw-main'), /Play/);
      const at = await textOf(page, '[data-pw="clock"]');
      await sleep(1300);
      assert.equal(await textOf(page, '[data-pw="clock"]'), at, 'it stands still');
      for (const n of [2, 4, 5]) {
        await click(page, `.pw-small[data-n="${n}"]`);
        assert.match(await now(), new RegExp(`^Scene ${n + 1} of 6`));
        await sleep(350);
        await shot(`watch-${n + 1}-${width}`);
      }
      assert.equal(await page.evalJs('document.activeElement.dataset.watch'), 'main', 'the space key is Pause again');
      await page.guards(width);
      await page.key('Escape', 'Escape', 27);
      assert.equal(await count(page, '.pw'), 0);
      assert.equal(await page.evalJs('document.activeElement.dataset.watch'), 'open', 'back on the button he came from');
    });
  }

  await t.test('with the voice it plays the voice; less motion goes on by a press', async () => {
    await page.size(1440);
    await page.go(`#/plan/${ids.voiced}`, "!!document.querySelector('.pl-body') && !!document.querySelector('.vt')?.textContent");
    await click(page, '[data-watch="open"]');
    await page.wait('document.querySelector(".pw") !== null');
    assert.equal(await textOf(page, '[data-pw="about"]'), W.voice);
    await page.wait('document.querySelector(\'[data-pw="scene"]\').textContent.startsWith("Scene 2")', 15_000);
    assert.equal(await textOf(page, '[data-pw="about"]'), W.voice, 'the made-up voice did play');
    await shot('watch-voice-1440');
    await click(page, '.pw-small[data-n="5"]');
    await page.wait(`document.querySelector(".pw-main").textContent.trim() === ${JSON.stringify(W.again)}`, 15_000);
    assert.match(await textOf(page, '[data-pw="scene"]'), /^Scene 6/, 'the end of the sound is the end of the film');
    await shot('watch-voice-end-1440');
    await click(page, '.pw-main');
    await sleep(700);
    assert.match(await textOf(page, '.pw-main'), /Pause/);
    assert.match(await textOf(page, '[data-pw="scene"]'), /^Scene 1/, 'Play again starts from the top');
    await page.key('Escape', 'Escape', 27);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.go(`#/plan/${ids.plan}`, "!!document.querySelector('.pl-body') && !!document.querySelector('.vt')?.textContent");
    await click(page, '[data-watch="open"]');
    await page.wait('document.querySelector(".pw") !== null');
    await sleep(900);
    assert.match(await textOf(page, '[data-pw="scene"]'), /^Scene 1/);
    await click(page, '.pw-main');
    assert.match(await textOf(page, '[data-pw="scene"]'), /^Scene 2/);
    await shot('watch-less-1440');
    await page.send('Emulation.setEmulatedMedia', { features: [] });
  });

  await t.test('Make: AI clips or none, with the Kaggle minutes on every choice and in the question', async () => {
    const id = ids.plan;
    const answers = { ...fullAi([]), status: { started: false, steps: [] }, aiClips: { ready: true, lines: 3, left: 1200, minutes: { wan: 87, ltx: 45, h3: 105, h3fast: 57 } } };
    const net = await intercept(page, `*/api/content/${id}/full-ai`, () => okJson(answers));
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go(`#/make/${id}`, 'document.querySelector(".mk-startbox, .mk-way") !== null');
      await openShots(page);
      await click(page, '[data-start="aivoice"]');
      await page.wait('document.querySelectorAll("[data-startclips]").length === 4');
      assert.equal(await page.evalJs('document.querySelector("[data-startclips]:checked").value'), 'none');
      await click(page, '[data-startclips="ltx"]');
      assert.equal(await page.evalJs('document.querySelector("[data-startclips]:checked").value'), 'ltx');
      if (width === 1440) {
        const go = await rectOf(page, '#ms-body [data-start="ask"]');
        assert.ok(go.y + go.h <= await page.evalJs('window.innerHeight'), `the start button is in sight without scrolling (${go.y})`);
      } else await page.evalJs('document.querySelectorAll(".ms-voices")[1].scrollIntoView({ block: "center" })');
      await shot(`clips-${width}`);
      await click(page, '#ms-body [data-start="ask"]');
      assert.match(await textOf(page, '#ms-body .confirm'), /at most 3, about 45 min of your Kaggle hours\. You have about 20 hours left this week\./);
      await page.guards(width);
      await shot(`clips-ask-${width}`);
      await click(page, '#ms-body [data-startask="no"]');
    }
    await net.off();
  });

  await t.test('the plan: the clips\' minutes at the yes, the box for a change, the quick video', async () => {
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go(`#/plan/${ids.voiced}`, "!!document.querySelector('.pl-body') && !!document.querySelector('.vt')?.textContent");
      assert.equal(await count(page, '[data-quick="make"]'), 1, 'a voice is there, so a quick video can be made');
      await page.evalJs('document.querySelector(".pw-quick").scrollIntoView({ block: "center" })');
      await shot(`quick-${width}`);
      await page.go(`#/plan/${ids.quick}`, "!!document.querySelector('.pw-film') && !!document.querySelector('.vt')?.textContent");
      await page.wait('document.querySelector(".pw-film").readyState >= 2', 15_000);
      await page.evalJs('document.querySelector(".pw-quick").scrollIntoView({ block: "center" })');
      await click(page, '.pw-film');
      await page.wait('document.querySelector(".pw-film").currentTime > 0.3', 10_000);
      assert.equal(await count(page, '[data-quick="make"]'), 0, 'it is of the plan as it is now');
      await shot(`quick-plays-${width}`);
      await page.evalJs('document.querySelector(".pw-film").loop = true'); // here it must not end by itself
      await click(page, '[data-watch="open"]');
      assert.equal(await page.evalJs('document.querySelector(".pw-film").paused'), true, 'never two sounds: the film stops when the plan is played');
      await click(page, '.pw-small[data-n="2"]');
      await click(page, '[data-watch="change"]');
      assert.match(await page.evalJs('document.activeElement.dataset.focus ?? ""'), width === 1440 ? /^close$/ : /^scene-/, 'the keyboard goes along to the scene');
      const tools = await rectOf(page, '[data-tools]');
      assert.ok(tools.y >= 0 && tools.y < await page.evalJs('window.innerHeight') - 200, `what he can change is in sight (${tools.y})`);
      await shot(`change-from-watch-${width}`);
      await page.go(`#/plan/${ids.clips}`, "!!document.querySelector('.pl-body') && !!document.querySelector('.vt')?.textContent");
      assert.match(await textOf(page, '#pl-start'), /That is about \d+ min\. The app does not know how much of your Kaggle week is left\./);
      assert.equal(await count(page, '.pw-quick'), 0, 'no voice, no quick video');
      await click(page, '[data-say]');
      await type(page, 'scene 3 full screen');
      await shot(`say-${width}`);
      await page.guards(width);
      assert.equal(await page.evalJs('document.querySelector("[data-say]").value'), 'scene 3 full screen');
    }
    assert.equal(jobs(), before, 'nothing was asked for up to here: no voice, no clip, no video, no change');
    await page.key('Enter', 'Enter', 13);
    await page.wait('/Working on it\\./.test(document.querySelector(".pw-say")?.innerText ?? "")');
    assert.equal(kit.db("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.edit_chat'")[0].n, 1);
    assert.equal(await page.evalJs('document.querySelector("[data-say]").readOnly'), true);
    await shot('say-working-390');
    await page.size(1440);
    await sleep(300);
    await shot('say-working-1440');
  });
});
