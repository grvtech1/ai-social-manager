// "Your lines" on Takes and "Before you record" with its sheet, in a real browser on the seeded throw-away server with no
// worker. All words and pictures are made up. Real presses at 1440 and 390; the sheet is also printed to a PDF to count its pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { planJoins } from '../src/content/takes-job.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { LINES as T } from '../public/v5/strings/en.takes-lines.js';
import { BEFORE } from '../public/v5/strings/en.record-before.js';
import { settingsFor } from './helpers.js';
import { startKit, skip as noBrowser, click, textOf, count, rectOf } from './v5-ui3-browser-kit.mjs';

process.env.ASM_NO_WORKER = '1';

const skip = noBrowser || (!locateFfmpeg() ? 'no ffmpeg' : false);
const SAID = [
  'In today’s fast-paced world let us delve into why your balcony plants keep dying.',
  'Push one finger into the soil before you water.',
  'If it comes out dark and sticky, wait one more day.',
  'Tell me which plant you almost lost.',
];
const SECONDS = 24;
const words = (...texts) => texts.join(' ').split(' ').map((text, i) => ({ text, start: Math.round((0.4 + i * 0.42) * 100) / 100, end: Math.round((0.4 + i * 0.42 + 0.34) * 100) / 100 }));

const drawn = (file, wall) => ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${wall}:s=270x480:r=10:d=${SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=180:duration=${SECONDS}`,
  '-vf', 'drawbox=x=92:y=270:w=86:h=92:color=0xB0603A:t=fill,drawbox=x=72:y=196:w=110:h=40:color=0x5F7F45:t=fill', '-af', 'volume=0.05', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file], { timeoutMs: 60_000 });

function addTake(db, contentId, id, file, minute, said) {
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    id, file, `balcony-take-${minute}.mp4`, id, contentId, `2026-12-20T10:0${minute}:00.000Z`,
    JSON.stringify({ takeLook: { seconds: SECONDS, clipped: false, look: null }, transcript: { source: 'test', method: 'asr', clock: 'file', words: said } }));
}

async function prepare(db) {
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' }, timing: { method: 'faster-whisper' } }, aiEdit: { engine: 'lines' } });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = [SAID[0], `${SAID[1]} ${SAID[2]}`, SAID[3]].map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  const pkg = { ...base, language: 'en', scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: SAID[0] })) };
  const make = (title) => {
    const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'news' });
    addVersion(db, item.id, { ...pkg, topic: { ...pkg.topic, title } }, { createdBy: 'test' });
    return item;
  };
  const item = make('Why balcony plants die in summer');
  const fresh = make('A thing to know');
  const dir = path.join(paths.uploads, 'takes-lines-shots');
  fs.mkdirSync(dir, { recursive: true });
  const [one, two] = [path.join(dir, 'one.mp4'), path.join(dir, 'two.mp4')];
  await drawn(one, '0xD9C7A3');
  await drawn(two, '0xBFD0C4');
  addTake(db, item.id, 'ast_lineone', one, 1, words(SAID[0], SAID[1], SAID[2]));
  await planJoins({ db, secrets: {}, settings, contentId: item.id });
  addTake(db, item.id, 'ast_linetwo', two, 2, words('okay once more', SAID[3], 'done'));
  return { contentId: item.id, freshId: fresh.id };
}

test('a line no take holds is chosen from a take; before recording he sees what to change and prints a sheet', { skip, timeout: 420_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page, shot, db, seed } = kit;
  const { contentId, freshId } = seed;
  const versions = () => db('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId)[0].n;
  const commands = () => JSON.parse(db('SELECT commands_json FROM edit_drafts WHERE content_id = ?', contentId)[0]?.commands_json ?? '[]').length;
  const act = (name, extra = '') => `.tk-page [data-act="${name}"]${extra}`;
  const takes = async (width) => {
    await page.size(width);
    await page.go(`#/takes/${contentId}`, `!!document.querySelector('.tk-lines')`);
  };
  const noSideScroll = async (where) => assert.equal(await page.evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, `no sideways scroll: ${where}`);
  const before = versions();

  await t.test('1440: the missing line is first; its words are chosen, heard and used, with no new version', async () => {
    await takes(1440);
    assert.match(await textOf(page, '.tk-point:first-child'), /Line 3[\s\S]*Tell me which plant you almost lost[\s\S]*in no take[\s\S]*Record line 3 again/);
    assert.equal(await count(page, '.tk-point'), 3, 'four sentences under the three lines of the script');
    assert.equal(commands(), 0, 'opening the page changes nothing');
    await shot('lines-1440-list');
    await click(page, act('line-choose'));
    await page.wait(`!!document.querySelector('.tk-choose .tk-pick')`);
    await click(page, act('line-take', '[data-take="ast_linetwo"]'));
    // "okay once more" is 0..2; the line is 3..9. A part of it first.
    await click(page, act('line-word', '[data-i="3"]'));
    await click(page, act('line-word', '[data-i="5"]'));
    await page.wait(`!!document.querySelector('.tk-verdict.bad mark')`);
    assert.equal(await page.evalJs(`document.querySelector('[data-act="line-use"]').disabled`), true);
    await shot('lines-1440-part');
    await click(page, act('line-word', '[data-i="3"]'));
    await click(page, act('line-word', '[data-i="9"]'));
    await page.wait(`!!document.querySelector('.tk-verdict.ok')`);
    await page.wait(`!!document.querySelector('.tk-choose-play video')`);
    await click(page, act('line-hear'));
    await shot('lines-1440-whole');
    await click(page, act('line-use'));
    await page.wait(`document.querySelector('.tk-lines').innerText.includes(${JSON.stringify(T.kept)})`);
    assert.equal(commands(), 1);
    assert.equal(versions(), before, 'no new version: an OK he gave stays');
    assert.match(await textOf(page, '.tk-lines'), new RegExp(T.inEdit.replace('.', '\\.')));
    await shot('lines-1440-kept');
    await takes(1440);
    await page.wait(`document.querySelector('.tk-lines').innerText.includes(${JSON.stringify(T.inEdit)})`);
  });

  await t.test('390: the lines fit, and Record it again opens at that line', async () => {
    await takes(390);
    await noSideScroll('takes 390');
    await shot('lines-390-kept');
    await page.go(`#/record/${freshId}?line=cta`, `!!document.querySelector('#rec-script')`);
    assert.match(await textOf(page, '#rec-script'), /Line 3 of 3[\s\S]*Tell me which plant you almost lost/);
  });

  await t.test('Before you record: at most three things, each with the way to Script; the sheet is one page', async () => {
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go(`#/takes/${freshId}`, `!!document.querySelector('.tk-page')`);
      await page.go(`#/record/${freshId}`, `!!document.querySelector('.rec-before-slip') && !!document.querySelector('[data-before="print"]')`);
      const things = await count(page, '.rec-before-slip li');
      assert.ok(things >= 1 && things <= 3, `${things} things`);
      assert.equal(await count(page, `.rec-before-slip a[href="#/script/${freshId}"]`), things);
      assert.match(await textOf(page, '.rec-before-slip'), new RegExp(BEFORE.title));
      await noSideScroll(`record ${width}`);
      await shot(`before-${width}`);
    }
    assert.ok((await rectOf(page, '.rec-before-slip')).width > 0);
    await page.size(1440);
    await page.evalJs('window.__printed = 0; window.print = () => { window.__printed += 1; }');
    await click(page, '[data-before="print"]');
    assert.equal(await page.evalJs('window.__printed'), 1);
    await page.send('Emulation.setEmulatedMedia', { media: 'print' });
    assert.equal(await page.evalJs(`getComputedStyle(document.querySelector('body > .rec-card')).display`), 'block');
    await shot('sheet-print');
    const pdf = Buffer.from((await page.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true })).data, 'base64').toString('latin1');
    assert.equal(pdf.match(/\/Type\s*\/Page\b/g).length, 1, 'one page');
    await page.send('Emulation.setEmulatedMedia', { media: '' });
    await page.go(`#/takes/${freshId}`, `!!document.querySelector('.tk-page')`);
    assert.equal(await count(page, 'body > .rec-card'), 0, 'the sheet leaves with the screen');
  });
});
