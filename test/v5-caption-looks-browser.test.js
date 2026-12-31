// The moving caption looks in a real browser. 1) The player's own stage, at the video's size, held against the frames FFmpeg burns: 12 moments a look,
// boxes, strips and words at most 4 px apart. 2) The Captions screen with the paper strip chosen, at 1280 x 580, 1440, 1100, 760, 390 and 320. 3) With less
// motion asked for, the picture stands still while a word comes in. Made-up words and pictures. Optional: ASM_SHOTS_DIR=<folder> keeps what is seen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { nowIso, newId } from '../src/core/util.js';
import { buildAss, captionKeyTerms } from '../src/media/captions.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { importantOf } from '../public/v5/features/edit/capfx/important.js';
import { LOOKS } from '../public/v5/features/edit/capfx/index.js';
import { apart, burnedFrames, drawnOf, H, inkBox, joined, W } from './caption-looks-frames-helpers.js';
import { clipCues, FRAME, settingsFor } from './caption-looks-fixture.js';
import { count, skip as noBrowser, startKit } from './v5-ui3-browser-kit.mjs';
import { CS } from '../public/v5/strings/en.capsound.js';

process.env.ASM_NO_WORKER = '1';

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const PKG = { scenes: [{ narration: 'Aaj hum dekhenge.', beats: [{ word: 'paise' }] }] };
const PAPER = '#FBF6E9';
const GROWN = 7;
const OWN = 24; // how near a pixel is to a word's own colour: the darkest a strip's shadow gets (44 off the ink) is not the word
const words = (text) => text.split(/\s+/);
const onPage = (cues) => cues.map((c, k) => ({ k, from: c.start, to: c.end, words: c.wordTimes.map((w, i) => ({ k, text: words(c.text)[i], from: w.start, to: w.end })) }));
const moments = (cues) => cues.flatMap((c) => [c.start + 0.07, c.start + (c.end - c.start) * 0.62]).map((t) => Math.round(t * 30));

/** A made-up video with a drawn picture, its captions in paper strips. hindi: its last line has Hindi letters too. */
async function paperVideo(db, { title, hindi = false }) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title, series: idea.series, pillar: idea.pillar });
  const made = packageFromIdea(idea, getSettings(db));
  const said = (scene) => `${scene.narration} करो अभी`;
  const scenes = made.scenes.map((scene, i) => (hindi && i === made.scenes.length - 1 ? { ...scene, narration: said(scene), delivery: { ...scene.delivery, cue: said(scene) } } : scene));
  addVersion(db, item.id, { ...made, scenes, editSettings: { ...made.editSettings, captions: { highlightStyle: 'paper' } } }, { createdBy: 'template' });
  const version = currentVersion(db, item.id);
  const id = newId('rnd');
  const dir = path.join(paths.media, item.id, id);
  fs.mkdirSync(dir, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x2F6F8F:s=1080x1920', '-vf', 'drawbox=x=90:y=420:w=900:h=520:color=0xE8DCC0:t=fill', '-frames:v', '1', path.join(dir, 'scene_0.png')]);
  const timings = { renderSeconds: 60, scenes: version.package.scenes.map((s) => ({ sceneId: s.id, speech: 4 })) };
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, timings_json, created_at) VALUES (?, ?, ?, 'preview', ?, ?, ?)", id, item.id, version.id, dir, JSON.stringify(timings), nowIso());
  return item.id;
}

const prepare = async (db) => ({ ids: { paper: await paperVideo(db, { title: 'A made-up video in paper strips' }), mixed: await paperVideo(db, { title: 'A made-up video with a Hindi line', hindi: true }) } });

/** Puts the player's caption stage alone on the page, at the video's size, on the dark ground of the burned frames. */
const stageOf = (settings, cues) => `(async () => {
  const [{ createCaptionStage, createMeasure }, { captionStyle }, { captionSpot }] = await Promise.all(['cap.stage', 'cap.model', 'cap.sample'].map((f) => import('/v5/features/edit/' + f + '.js')));
  document.fonts.add(await new FontFace('Caption', 'url(/fonts/Inter_800ExtraBold.ttf)', { weight: '800' }).load());
  const settings = ${JSON.stringify(settings)};
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ id: 'cmp', class: 'capst', viewBox: '0 0 ${W} ${H}', width: '${W}', height: '${H}' })) svg.setAttribute(k, v);
  document.querySelector('#cmp')?.remove();
  document.body.append(svg); // over the whole page, which stays as it is under it
  Object.assign(svg.style, { display: 'block', position: 'fixed', left: '0', top: '0', zIndex: '99999', background: '#203040' });
  window.__stage = createCaptionStage({ slot: () => svg, say: () => null, measure: createMeasure() });
  window.__stage.show({ cues: ${JSON.stringify(cues)}, inVideo: (t) => t, look: captionStyle(${JSON.stringify(PKG)}, settings), spot: captionSpot(${JSON.stringify(PKG)}, settings), near: false });
})()`;
const at = (t) => `new Promise((done) => { window.__stage.at(${t}); requestAnimationFrame(() => requestAnimationFrame(() => done(document.querySelector('#cmp').innerHTML))); })`;

test('the moving caption looks in a browser', { skip }, async (t) => {
  const { page, seed, shot } = await startKit(t, { prepare });
  const video = () => page.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  const picture = async (name) => {
    const image = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
    const file = path.join(paths.media, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(image.data, 'base64'));
    await ffmpeg(['-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', `${file}.rgb`]);
    if (process.env.ASM_SHOTS_DIR) fs.copyFileSync(file, path.join(process.env.ASM_SHOTS_DIR, `${name}.png`));
    return fs.readFileSync(`${file}.rgb`);
  };
  if (process.env.ASM_SHOTS_DIR) fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });

  for (const style of Object.keys(LOOKS)) {
    await t.test(`${style}: the player and the video at 12 moments are at most 4 px apart`, async (sub) => {
      const settings = settingsFor(style);
      const cues = clipCues(settings);
      const { ass } = buildAss(cues, { settings, frame: FRAME, keyTerms: captionKeyTerms(PKG), important: importantOf(PKG) });
      const numbers = moments(cues);
      const frames = await burnedFrames(path.join(paths.media, `burn-${style}`), ass, numbers);
      await page.go('#/', 'document.querySelector("#view") !== null');
      await video();
      await page.evalJs(stageOf(settings, onPage(cues)));
      let [worstBox, worstWord] = [{ px: 0 }, { px: 0 }];
      const worse = (was, px, what) => (px > was.px ? { px, what } : was);
      for (const n of numbers) {
        const drawn = drawnOf(await page.evalJs(at(n / 30)));
        const screen = await picture(`${style}-${n}`);
        const frame = frames.get(n);
        const held = (fill, region, near) => {
          const [here, there] = [inkBox(screen, fill, region, near), inkBox(frame, fill, region, near)];
          assert.ok(here && there, `${style} frame ${n}: ${fill} is ${here ? 'not in the video' : 'not on the player'}`);
          return apart(here, there);
        };
        const grown = (b, by) => ({ left: b.left - by, top: b.top - by, right: b.right + by, bottom: b.bottom + by });
        for (const fill of new Set(drawn.paths.map((p) => p.fill).filter((f) => f === PAPER || f === '#FFD23F'))) worstBox = worse(worstBox, held(fill, grown(joined(drawn.paths.filter((p) => p.fill === fill).map((p) => p.box)), 20)), `frame ${n}, ${fill}`);
        for (const word of drawn.words) worstWord = worse(worstWord, held(word.fill, grown(word.box, GROWN), OWN), `frame ${n}, "${word.text}"`);
      }
      sub.diagnostic(`${style}: boxes and strips at most ${worstBox.px} px apart, words ${worstWord.px} px`);
      assert.ok(worstBox.px <= 4, `boxes ${worstBox.px} (${worstBox.what})`);
      assert.ok(worstWord.px <= 4, `words ${worstWord.px} (${worstWord.what})`);
    });
  }

  // the low window of a laptop first, then the widths the screens are held to
  for (const [width, height] of [[1280, 580], [1440, 900], [1100, 900], [760, 900], [390, 844], [320, 844]]) {
    await t.test(`${width} x ${height}: the Captions screen with eight looks, the paper strip chosen`, async () => {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await page.go(`#/captions/${seed.ids.paper}?from=make`, 'document.querySelector(".cd-frame image") !== null && document.querySelector(".cd-look") !== null');
      await page.wait("document.fonts.check('800 60px Caption')");
      assert.equal(await count(page, '.cd-look'), 8);
      assert.equal(await count(page, '.cd-look[data-cap="paper"][aria-pressed="true"]'), 1);
      assert.ok(await count(page, '.cd-frame path') >= 3, 'the strip is drawn on the still');
      await page.guards(width);
      await shot(`captions-looks-${width}x${height}`);
    });
  }

  await t.test('a Hindi word in one line: no strip on the screen or the player, and the screen says why', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 580, deviceScaleFactor: 1, mobile: false });
    await page.go(`#/captions/${seed.ids.mixed}?from=make`, 'document.querySelector(".cd-frame image") !== null && document.querySelector(".cd-look") !== null');
    await page.wait("document.fonts.check('800 60px Caption')");
    assert.equal(await count(page, '.cd-frame path:not(.cd-veil)'), 0, 'the still shows the plain caption');
    assert.equal(await count(page, '.cd-look[data-cap="paper"] path'), 0, 'and so does the Paper strip button');
    assert.ok(await page.evalJs(`document.querySelector('#view').textContent.includes(${JSON.stringify(CS.hindiKeeps)})`), 'the reason is on the screen');
    await page.guards(1280);
    await shot('captions-looks-hindi-1280x580');
    // on the player the middle caption is all Latin letters
    const cues = ['नमस्ते दोस्तों', 'ChatGPT open', 'करो अभी'].map((text, i) => ({ start: i * 2, end: i * 2 + 2, text, wordTimes: words(text).map((_, n) => ({ start: i * 2 + n * 0.6, end: i * 2 + n * 0.6 + 0.6 })) }));
    await page.go('#/', 'document.querySelector("#view") !== null');
    await video();
    await page.evalJs(stageOf(settingsFor('paper'), onPage(cues)));
    const shown = await page.evalJs(at(2.7));
    assert.match(shown, />ChatGPT</);
    assert.doesNotMatch(shown, /<path/);
  });

  await t.test('with less motion asked for, a word comes in without moving', async () => {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    for (const style of Object.keys(LOOKS)) {
      const settings = settingsFor(style);
      const cues = [{ start: 1, end: 3, text: 'paise wapas', wordTimes: [{ start: 1, end: 2 }, { start: 2, end: 3 }] }];
      await page.go('#/', 'document.querySelector("#view") !== null');
      await video();
      await page.evalJs(stageOf(settings, onPage(cues)));
      const [first, later] = [await page.evalJs(at(1.01)), await page.evalJs(at(1.4))];
      assert.equal(first, later, style);
    }
    await page.send('Emulation.setEmulatedMedia', { features: [] });
  });
});
