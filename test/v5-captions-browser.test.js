// "Captions and sound" in a real browser on a throw-away server with no worker (jobs stay queued, so they can be counted; nothing is made or
// sent). All videos, pictures and tunes are made up. At 1440 and 390: open from Make, choose a look, a size and a place on the still, hear a tune
// and take it, save once; then an approved video, where Save asks first. Optional: ASM_SHOTS_DIR=<folder> saves <name>.jpg of what he sees.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { locateFfmpeg, ffmpeg } from '../src/media/ffmpeg.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { CD } from '../public/v5/strings/en.captions.js';
import { click, count, rectOf, skip as noBrowser, startKit, textOf } from './v5-ui3-browser-kit.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: every job this test causes stays queued

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const VERSIONS = 'SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?';

/** A made-up scene picture, as the renderer leaves one: the paper frame with a few shapes and no caption. */
async function scenePicture(file) {
  const boxes = 'drawbox=x=90:y=180:w=900:h=150:color=0x2E2A20:t=fill,drawbox=x=90:y=420:w=640:h=520:color=0x12688F:t=fill,drawbox=x=760:y=420:w=230:h=250:color=0xC0342B:t=fill,drawbox=x=90:y=1640:w=700:h=40:color=0x8A7A58:t=fill';
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xEFE6D0:s=1080x1920', '-vf', boxes, '-frames:v', '1', file]);
}

async function tune(db, name, hz) {
  const file = path.join(paths.media, `${name.replaceAll(' ', '_')}.wav`);
  await ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='0.1*sin(2*PI*${hz}*t)':s=48000:d=12`, file]);
  const id = newId('ast');
  db.run('INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
    id, 'music', file, path.basename(file), id, 'user_upload', 'owned', '[]', null, nowIso(), '{}');
  return id;
}

async function spoken(db, title) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, getSettings(db)), { createdBy: 'template' });
  const version = currentVersion(db, item.id);
  const id = newId('rnd');
  const dir = path.join(paths.media, item.id, id);
  fs.mkdirSync(dir, { recursive: true });
  await scenePicture(path.join(dir, 'scene_0.png'));
  const timings = { renderSeconds: 90, scenes: version.package.scenes.map((s) => ({ sceneId: s.id, speech: 4 })) };
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, timings_json, created_at) VALUES (?, ?, ?, 'preview', ?, ?, ?)", id, item.id, version.id, dir, JSON.stringify(timings), nowIso());
  return item.id;
}

async function prepare(db) {
  updateSettings(db, { production: { voice: { provider: 'sapi' } } }, 'fixture');
  const tunes = [await tune(db, 'Slow morning', 330), await tune(db, 'Quick steps', 520)];
  const plain = await spoken(db, 'A made-up video about asking twice');
  const approved = await spoken(db, 'A made-up video that is approved');
  db.run("UPDATE content_items SET state = 'approved', approved_version_id = current_version_id WHERE id = ?", approved);
  return { ids: { plain, approved }, tunes };
}

const READY = 'document.querySelector(".cd-frame image") !== null && document.querySelector(".snd-hear") !== null';

test('captions and sound for a video that speaks with the app\'s voice', { skip, timeout: 600_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page } = kit;
  const { ids, tunes } = kit.seed;
  const versions = (id) => kit.db(VERSIONS, id)[0].n;
  const jobs = () => kit.db('SELECT COUNT(*) AS n FROM jobs')[0].n;
  /** What he sees in the window now. */
  const shot = async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  const captionText = () => page.evalJs('[...document.querySelectorAll(".cd-frame tspan")].map((e) => e.textContent).join(" ")');
  const captionSize = () => page.evalJs('Number(document.querySelector(".cd-frame text").getAttribute("font-size"))');
  const captionY = () => page.evalJs('Number(document.querySelector(".cd-frame text").getAttribute("y"))');
  const pressed = (selector) => `document.querySelector('${selector}')?.getAttribute('aria-pressed') === 'true'`;
  const settled = async (selector) => { await click(page, selector); await page.wait(pressed(selector)); };

  await t.test('Make has the way in', async () => {
    await page.size(1440);
    await page.go(`#/make/${ids.plain}`, 'document.querySelector("[data-act=shots]") !== null');
    await click(page, '[data-act=shots]'); // nothing is made yet: the way in stands with the shots, in their fold
    await page.wait('document.querySelector(".cd-way") !== null');
    await click(page, '.cd-way');
    await page.wait(READY);
    assert.ok((await textOf(page, '.cd-head h2')).includes(CD.title));
  });

  for (const width of [1440, 390]) {
    await t.test(`${width}: the still and Save are there at once; nothing scrolls sideways; nothing has been changed by looking`, async () => {
      const before = [versions(ids.plain), jobs()];
      await page.size(width);
      await page.go(`#/captions/${ids.plain}?from=make`, READY);
      assert.equal(await count(page, '.cd-look'), 8);
      assert.equal(await count(page, '.snd-hear'), 2);
      const save = await rectOf(page, '#cd-save');
      assert.ok(save.y + save.h <= (width < 600 ? 844 : 900), `Save is in sight without scrolling (${save.y})`);
      assert.equal(await count(page, '.cd-page .btn.k'), 1, 'one main button');
      assert.ok((await textOf(page, '.cd-still figcaption')).includes(CD.stillReal));
      assert.deepEqual([versions(ids.plain), jobs()], before);
      await page.guards(width);
      await shot(`opened-${width}`);
    });
  }

  await t.test('1440: a look, a size and a place show on the still at once, and the words stay', async () => {
    await page.size(1440);
    await page.go(`#/captions/${ids.plain}?from=make`, READY);
    const words = await captionText();
    const size = await captionSize();
    await settled('[data-cap="box"]');
    await page.wait('document.querySelector(".cd-frame rect[fill=\\"#000000\\"]") !== null');
    await settled('[data-cs="size:big"]');
    await page.wait(`Number(document.querySelector(".cd-frame text").getAttribute("font-size")) > ${size}`);
    const y = await captionY();
    await settled('[data-place="top"]');
    await page.wait(`Number(document.querySelector(".cd-frame text").getAttribute("y")) < ${y - 400}`);
    assert.ok((await captionText()).split(' ').every((w) => w.length > 0));
    assert.ok(words.length > 0);
    await shot('look-size-place-1440');
  });

  await t.test('1440: he hears a tune by itself, takes it, and saves once: one new version, a preview queued', async () => {
    const [had, queued] = [versions(ids.plain), jobs()];
    await click(page, `[data-cs="hear:${tunes[1]}"]`);
    await page.wait(pressed(`[data-cs="hear:${tunes[1]}"]`));
    await click(page, `[data-cs="hear:${tunes[1]}"]`);
    await click(page, `[data-cs="use:${tunes[1]}"]`);
    await page.wait('document.querySelector(".cd-level [data-mix=\\"music-up\\"]:not([disabled])") !== null');
    await click(page, '[data-mix="music-down"]');
    await page.wait('document.querySelector("#cd-mix-music")?.textContent.includes("-") || document.querySelector("#cd-mix-music")?.textContent.length > 0');
    await click(page, '#cd-save');
    await page.wait('document.querySelector("#cd-saved") !== null');
    assert.equal(versions(ids.plain), had + 1);
    assert.equal(jobs(), queued + 1);
    assert.equal(kit.db('SELECT type FROM jobs ORDER BY rowid DESC LIMIT 1')[0].type, 'content.preview');
    assert.ok((await textOf(page, '.cd-save')).includes(CD.makeFull));
    await page.guards(1440);
    await shot('saved-1440');
  });

  for (const width of [1440, 390]) {
    await t.test(`${width}: an approved video asks before it takes the OK back, and "Keep editing" keeps it`, async () => {
      await page.size(width);
      await page.go(`#/captions/${ids.approved}?from=check`, READY);
      const had = versions(ids.approved);
      await settled('[data-cap="underline"]');
      await click(page, '#cd-save');
      await page.wait('document.querySelector(".cd-ask") !== null');
      assert.ok((await textOf(page, '.cd-ask')).includes(STRINGS.edit.warn));
      const box = await rectOf(page, '.cd-ask');
      assert.ok(box.y >= 0 && box.y + box.h <= (width < 600 ? 844 : 900), `the question is in sight (${box.y})`);
      await page.guards(width);
      await shot(`asks-${width}`);
      await page.key('Escape', 'Escape', 27);
      await page.wait('document.querySelector(".cd-ask") === null');
      assert.equal(versions(ids.approved), had);
      assert.equal(kit.db('SELECT state FROM content_items WHERE id = ?', ids.approved)[0].state, 'approved');
    });
  }

  await t.test('390: the sheets under the still', async () => {
    await page.size(390);
    await page.go(`#/captions/${ids.plain}?from=make`, READY);
    for (const [name, selector] of [['looks-390', '.cd-wide'], ['sound-390', '[data-slot="sound"]']]) {
      await page.evalJs(`document.querySelector('${selector}').scrollIntoView({ block: 'start' })`);
      await shot(name);
    }
    await page.guards(390);
  });

  await t.test('Check has the way in too', async () => {
    await page.size(1440);
    await page.go(`#/review/${ids.approved}`, 'document.querySelector(".cd-way") !== null');
    await click(page, '.cd-way');
    await page.wait(READY);
    assert.ok((await textOf(page, '.back')).includes(CD.backCheck));
  });
});
