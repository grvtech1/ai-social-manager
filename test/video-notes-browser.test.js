// Notes on a finished video, in a real browser, steps 1 to 5: a note with its second while he watches, the list by time, the brief for
// the maker (screen and command), the video coming back into the same item by the app's own import, then Fixed or Still there.
// Sizes: his window 1280 x 580, then 1440 x 900 and a phone. All videos and words are made up. PNGs only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startKit, skip, click, answer, type, intercept, errorJson, focused, textOf, count, sleep } from './v5-ui3-browser-kit.mjs';
import { drawnClip, speaker, card, screen } from './v5-seen-browser-data.mjs';
import { notePackage } from './video-notes-helpers.js';
import { paths, ensureDataDirs, ROOT } from '../src/config.js';
import { getSettings } from '../src/core/settings.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { transition } from '../src/content/states.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { toSrt, toVtt } from '../src/media/captions.js';
import { canonicalJson, newId, nowIso, sha256, sha256File } from '../src/core/util.js';
import { runQc } from '../src/qc/run.js';
import { runImport } from '../src/riso/file/import-finished.js';

const [HIS, TALL, PHONE] = [[1280, 580], [1440, 900], [390, 844]];
const OTHER_PHONES = [[360, 740], [360, 800], [375, 812], [412, 915], [600, 900]];
const SCENE_S = 10;
const LINES = ['Open the settings page. Press the blue button.', 'Type a made up name. Then press save.', 'That is the whole trick. Follow for more.'];
const NOTE = Object.freeze({ late: 'Show the save button bigger here', early: 'The first title is too small', mid: 'Say the name slower', end: 'Let the last card stay longer' });

/** A finished 9:16 video as an editor outside the app hands it over: three drawn points, a tone, and its own cut clock. */
async function outsideCut(tag, walls) {
  const clip = await drawnClip(`outside-${tag}`, [speaker(['Ek kaam', 'ho jayega'], walls[0], '#AF1F1B'), screen('Settings', walls[1]), card('2 minute', `cut ${tag}`, walls[2])]);
  const file = path.join(path.dirname(clip.file), 'finished.mp4');
  await ffmpeg(['-v', 'error', '-i', clip.file, '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-vf', `setpts=${SCENE_S / 8}*PTS,scale=1080:1920,fps=30`, '-af', 'loudnorm=I=-14:TP=-2', '-ar', '48000', '-t', String(3 * SCENE_S),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', file], { timeoutMs: 420_000 }); // long: a busy laptop encodes this slowly
  return file;
}

/** Each point's words, spread over its time: the editor's caption lines. */
const captions = () => LINES.map((line, i) => {
  const words = line.split(' ');
  return { start: i * SCENE_S, end: (i + 1) * SCENE_S, words: words.map((text, k) => ({ text, start: i * SCENE_S + (k * SCENE_S) / words.length })) };
});

/** The app's own import (src/riso/file/import-finished.js), as the riso.file job runs it. */
async function importCut(db, file, { contentId = null, title = 'Made-up settings trick' } = {}) {
  const probed = await probe(file);
  const seconds = Number(probed.format.duration);
  const pkg = notePackage(db, { title, lines: LINES });
  const spec = {
    video: file, srt: null, coverAt: 1, ttsProvider: 'indicf5-clone', captionCues: LINES.length, timingNote: 'made-up cut', how: 'test', note: 'made-up cut', costUsd: 0,
    spoken: LINES.join(' '), package: pkg, pages: [],
    assets: [{ kind: 'tts_voice', name: 'AI clone', origin: 'generated', license: 'MIT', usage_rights: 'owned', voice_source: 'own_clone', voice_consent: true }],
    timeline: {
      schemaVersion: 1, videoSha256: await sha256File(file), fps: 30, durationS: seconds,
      scenes: pkg.scenes.map((s, i) => ({ sceneId: s.id, start: i * SCENE_S, end: i === 2 ? seconds : (i + 1) * SCENE_S })), captions: captions(),
    },
    ...(contentId ? { contentId } : {}),
  };
  const appMods = {
    getSettings, createContentItem, addVersion, getItem: (d, id) => d.get('SELECT * FROM content_items WHERE id = ?', id), validatePackage, withDelivery, transition, probe,
    toSrt, toVtt, canonicalJson, newId, nowIso, sha256, sha256File, runQc, afterRenderFiledSafe: null, createBackup: async () => {}, ensureDataDirs,
    validateImportTimeline: (tl) => tl,
  };
  const log = [];
  const done = await runImport(spec, { db, paths, appMods, mode: 'save', log: (line) => log.push(line) });
  assert.ok(done.versionId, log.join('\n'));
  return done;
}

const OK_LINE = '3 notes are open. You can still approve, but a repaired video will need your OK again.';

test('steps 1 to 5: note, list, brief, the video comes back, Fixed or Still there', { skip, timeout: 900_000 }, async (t) => {
  const kit = await startKit(t, {
    prepare: async (db) => ({ made: await importCut(db, await outsideCut('one', ['#CFE3D2', '#EAE1CD', '#FFEFB8'])) }),
  });
  const { page, seed: { made }, db } = kit;
  const id = made.contentId;
  const notes = () => db("SELECT text, detail_json, version_id FROM feedback WHERE source = 'note' ORDER BY created_at, rowid");
  const open = () => notes().map((r) => ({ text: r.text, version: r.version_id, ...JSON.parse(r.detail_json) })).filter((n) => n.state === 'open');

  const size = async ([width, height]) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await sleep(250);
  };
  /** The window itself (what he sees without scrolling on), after `show` is brought into view. */
  const picture = async (name, sizes, show) => {
    for (const wh of sizes) {
      await size(wh);
      await page.evalJs(`(() => { window.scrollTo(0, 0); const e = ${show ? `document.querySelector(${JSON.stringify(show)})` : 'null'}; e?.scrollIntoView({ block: 'nearest' }); })()`);
      await sleep(300);
      await page.guards(wh[0]);
      const small = await page.evalJs(`[...document.querySelectorAll('.vn-add button, .vn-box button, .vn-box textarea')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML)`);
      assert.deepEqual(small, [], `${name} at ${wh[0]}: every target is tall enough`);
      assert.ok(await page.evalJs("document.querySelectorAll('.btn.k').length === 0 || [...document.querySelectorAll('.btn.k')].filter((b) => b.getClientRects().length).length <= 1"), `${name} at ${wh[0]}: one black button`);
      if (!process.env.ASM_SHOTS_DIR) continue;
      fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
      const image = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `notes-${name}-${wh[0]}.png`), Buffer.from(image.data, 'base64'));
    }
    await size(HIS);
  };

  const video = (expression) => page.evalJs(`(() => { const v = document.querySelector('.review-video'); return ${expression}; })()`);
  const seek = async (second) => {
    await page.wait("(() => { const v = document.querySelector('.review-video'); return !!v && v.readyState >= 1; })()");
    await video(`(v.pause(), v.currentTime = ${second}, true)`);
    await page.wait(`(() => { const v = document.querySelector('.review-video'); return !v.seeking && Math.abs(v.currentTime - ${second}) < 0.05; })()`);
  };
  const openCheck = () => page.go(`#/review/${id}`, "!!document.querySelector('[data-vn-new]') && !!document.querySelector('[data-vn-box]')");
  const text = () => page.evalJs("document.querySelector('[data-vn-text]')?.value ?? null");
  const title = () => textOf(page, '.vn-label');
  const said = () => textOf(page, '[data-vn-say]');
  const rows = () => page.evalJs("[...document.querySelectorAll('[data-vn-list] li')].map((li) => li.querySelector('.vn-play').innerText.replace(/\\s+/g, ' ').trim())");
  const enter = () => page.key('Enter', 'Enter', 13);
  const esc = () => page.key('Escape', 'Escape', 27);
  const addAt = async (second, words) => {
    await seek(second);
    await click(page, '[data-vn-new]');
    await type(page, words);
    await enter();
    await page.wait("!document.querySelector('[data-vn-text]')");
  };

  /** The button stands beside the video, which is as large as without it (so its own full-screen button stays), whatever the button says. */
  const beside = async (words) => {
    for (const wh of [HIS, PHONE, ...OTHER_PHONES]) {
      await size(wh);
      assert.equal(await textOf(page, '[data-vn-new]'), words);
      const [film, button, paper, alone] = await page.evalJs(`(() => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, wide: r.width, tall: r.height }; };
        const add = document.querySelector('.vn-add'); const film = document.querySelector('.review-video');
        const now = [box(film), box(document.querySelector('[data-vn-new]')), box(document.querySelector('.rv-video'))];
        const kept = add.innerHTML; add.innerHTML = ''; const alone = box(film); add.innerHTML = kept;
        return [...now, alone];
      })()`);
      const told = `${wh[0]}: ${JSON.stringify({ film, button, paper, alone })}`;
      assert.ok(Math.abs(film.wide - alone.wide) <= 2 && Math.abs(film.tall - alone.tall) <= 2, `the video keeps its size, ${told}`);
      assert.ok(button.left >= film.right && button.right <= paper.right + 1 && button.top >= film.top - 60 && button.bottom <= film.bottom, `beside it, ${told}`);
    }
    await size(HIS);
  };

  // ---- the empty state: the button stands beside the video, in his window without scrolling ----
  await size(HIS);
  await openCheck();
  await page.wait("document.querySelector('.review-video').readyState >= 1");
  assert.ok(await page.evalJs("(() => { const r = document.querySelector('[data-vn-new]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"), 'Add a note is in the window');
  assert.equal(await page.evalJs("document.querySelector('[data-vn-box]').hidden"), true, 'no empty paper');
  assert.equal(await page.evalJs("document.querySelector('[data-notes-ok]').hidden"), true);
  await picture('1-empty', [HIS, TALL, PHONE]);
  await beside('Add a note');

  // ---- 1. he watches, presses Add a note: the video stops and the note keeps that second ----
  await seek(22);
  await video('(v.muted = true, v.play(), true)');
  await page.wait("document.querySelector('.review-video').currentTime > 22.9");
  await click(page, '[data-vn-new]');
  assert.equal(await video('v.paused'), true, 'the video stops');
  const stopped = await video('v.currentTime');
  assert.match(await title(), new RegExp(`New note at 0:${String(Math.floor(stopped)).padStart(2, '0')}`));
  assert.equal(await focused(page), 'textarea#vn-text[data-vnText]');
  await esc(); // nothing typed: nothing is kept
  await seek(23.4);
  await click(page, '[data-vn-new]');
  assert.equal(await title(), 'New note at 0:23');
  await type(page, NOTE.late);
  await picture('2-typing', [HIS, TALL, PHONE], '.vn-form');

  // ---- leaving the field, and leaving the screen, lose nothing ----
  await page.evalJs("document.querySelector('[data-vn-text]').blur()");
  assert.equal(await text(), NOTE.late);
  await page.evalJs("location.hash = '#/videos'");
  await page.wait("!document.querySelector('[data-vn-new]')");
  await page.evalJs(`location.hash = '#/review/${id}'`);
  await page.wait("!!document.querySelector('[data-vn-new]')");
  assert.equal(await textOf(page, '[data-vn-new]'), 'Finish your note at 0:23');
  await beside('Finish your note at 0:23');
  await seek(5);
  await click(page, '[data-vn-new]');
  assert.deepEqual([await title(), await text()], ['New note at 0:23', NOTE.late], 'the words and their second come back');
  assert.equal(await textOf(page, '[data-vn-use]'), 'Use 0:05 instead');
  await seek(23.4);
  await page.wait("document.querySelector('[data-vn-use]').hidden");

  // ---- 2. a failed save keeps the words and says so; Enter saves; a double press saves one note ----
  const posts = () => page.writes().filter(([m, url]) => m === 'POST' && url.endsWith('/notes')).length;
  let fail = true;
  const held = await intercept(page, '*/notes', (request) => (request.method !== 'POST' ? null : fail ? errorJson(500, 'internal_error', 'broken') : 'hold'));
  await page.evalJs("document.querySelector('[data-vn-text]').focus()");
  await enter();
  await page.wait("/Not saved/.test(document.querySelector('[data-vn-say]')?.innerText ?? '')");
  assert.equal(await said(), 'Not saved. What you typed is still here. Press Save again.');
  assert.equal(await text(), NOTE.late);
  assert.equal(open().length, 0);
  fail = false;
  const before = posts();
  await click(page, '[data-vn-save]');
  await page.wait("document.querySelector('[data-vn-save]')?.getAttribute('aria-disabled') === 'true'");
  await click(page, '[data-vn-save]');
  await enter();
  await sleep(300);
  assert.equal(posts() - before, 1, 'one request while it is on its way');
  await held.off();
  await page.wait("!document.querySelector('[data-vn-text]')");
  assert.equal(await said(), 'Note saved at 0:23.');
  assert.deepEqual(open().map((n) => [n.text, n.second, n.said]), [[NOTE.late, 23.4, 'That is the whole trick.']]);

  // ---- 3. the list stands by time; a press plays from there; he changes one and removes one ----
  await addAt(3.2, NOTE.early);
  await addAt(12, NOTE.mid);
  assert.deepEqual(await rows(), [`0:03 ${NOTE.early}`, `0:12 ${NOTE.mid}`, `0:23 ${NOTE.late}`]);
  assert.equal(await textOf(page, '[data-notes-ok]'), OK_LINE);
  await picture('6-ok-line', [HIS, TALL, PHONE], '[data-notes-ok]');
  await seek(0);
  await video('(v.muted = true, true)');
  await click(page, '[data-vn-list] li:nth-child(2) .vn-play');
  await page.wait("(() => { const v = document.querySelector('.review-video'); return !v.paused && v.currentTime >= 12 && v.currentTime < 15; })()");
  await video('(v.pause(), true)');
  await picture('3-three-notes', [HIS, TALL, PHONE], '[data-vn-list] li:last-child');

  await click(page, '[data-vn-list] li:nth-child(1) [data-vn-change]');
  assert.deepEqual([await title(), await text()], ['Change the note at 0:03', NOTE.early]);
  await type(page, ' and grey');
  await esc();
  assert.equal(await count(page, '[data-vn-text]'), 0);
  assert.match(await textOf(page, '[data-vn-list] li:nth-child(1)'), /Your change is not saved yet/);
  assert.equal(open()[1].text, NOTE.early, 'Esc saves nothing');
  await click(page, '[data-vn-list] li:nth-child(1) [data-vn-change]');
  assert.equal(await text(), `${NOTE.early} and grey`, 'and loses nothing');
  await enter();
  await page.wait("!document.querySelector('[data-vn-text]')");
  assert.deepEqual((await rows())[0], `0:03 ${NOTE.early} and grey`);

  await addAt(28, 'A note to take away');
  await click(page, '[data-vn-list] li:nth-child(4) [data-vn-remove]');
  await answer(page, '[data-vn-list] li:nth-child(4) [data-vn-no]');
  assert.equal((await rows()).length, 4);
  await click(page, '[data-vn-list] li:nth-child(4) [data-vn-remove]');
  await answer(page, '[data-vn-list] li:nth-child(4) [data-vn-yes]');
  await page.wait("document.querySelectorAll('[data-vn-list] li').length === 3");
  assert.equal(open().length, 3);

  // by keyboard: the button opens the box, Esc closes it and the focus goes back
  await page.evalJs("document.querySelector('[data-vn-new]').focus()");
  await enter();
  await page.wait("document.activeElement?.id === 'vn-text'");
  await esc();
  assert.equal(await focused(page), 'button[data-vnNew]');

  // ---- another tab saves the note he also has open here: what he types is still a note, at its second ----
  await seek(17);
  await click(page, '[data-vn-new]');
  await type(page, 'Half typed');
  await esc();
  await page.evalJs('location.reload()');
  await page.wait("document.querySelector('[data-vn-new]')?.textContent === 'Finish your note at 0:17'");
  await click(page, '[data-vn-new]');
  await page.evalJs('localStorage.clear()'); // the other tab saved it and cleared the kept copy
  await type(page, ' and more');
  await enter();
  await page.wait("!document.querySelector('[data-vn-text]')");
  assert.deepEqual(open().filter((n) => n.second === 17).map((n) => n.text), ['Half typed and more']);
  await click(page, '[data-vn-list] li:nth-child(3) [data-vn-remove]');
  await answer(page, '[data-vn-list] li:nth-child(3) [data-vn-yes]');
  await page.wait("document.querySelectorAll('[data-vn-list] li').length === 3");

  // ---- 4. the brief for the maker: the button, and the command ----
  await page.evalJs("navigator.clipboard.writeText = async (s) => { window.__copied = s; }");
  await click(page, '[data-vn-copy]');
  await page.wait("!!document.querySelector('.vn-brief')");
  const brief = await page.evalJs("document.querySelector('.vn-brief').value");
  assert.equal(await page.evalJs('window.__copied'), brief, 'what is shown is what was copied');
  for (const part of [`id ${id}`, '3 open notes', 'Version 1 (the video on Check now)', 'At 0:03', 'At 0:12', 'At 0:23', NOTE.mid, 'Said then: "Type a made up name."', 'final.mp4']) assert.ok(brief.includes(part), `${part}\n${brief}`);
  const command = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join('scripts', 'video-notes.mjs'), id], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(command.status, 0, command.stderr);
  assert.equal(command.stdout.trimEnd(), brief, 'the command says the same');
  await picture('5-brief', [HIS, TALL, PHONE], '.vn-brief');

  // ---- an open note never blocks the OK; the OK redraws the page, and a note half typed stays ----
  await seek(28);
  await click(page, '[data-vn-new]');
  await type(page, NOTE.end);
  await page.wait("!!document.querySelector('.rv-slot input[type=checkbox]')");
  // one box at a time: the Approve box is drawn again after each tick
  for (let i = 0; i < 12 && await count(page, '.rv-slot input[type=checkbox]:not(:checked)'); i += 1) {
    await page.evalJs("document.querySelector('.rv-slot input[type=checkbox]:not(:checked)').click()");
    await sleep(150);
  }
  await page.wait("!!document.querySelector('.ap-go:not([hidden]):not([disabled])')");
  assert.equal(db('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', id)[0].n, 0, 'typing a note ticked and approved nothing');
  await page.evalJs("document.querySelector('.ap-go').scrollIntoView({ block: 'center' })");
  await click(page, '.ap-go');
  await sleep(700);
  if (await count(page, '.ap-ask [data-yes]')) await answer(page, '.ap-ask [data-yes]');
  await page.wait("!!document.querySelector('.rv-head h2') && /Approved/.test(document.querySelector('.rv-head h2').innerText) && !!document.querySelector('[data-vn-text]')");
  assert.equal(db("SELECT COUNT(*) AS n FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", id)[0].n, 1, 'approved with three notes open');
  assert.deepEqual([await title(), await text()], ['New note at 0:28', NOTE.end], 'the redraw keeps the form and the words');
  await page.wait("document.querySelector('.review-video').readyState >= 1");
  assert.equal(await page.evalJs("document.querySelector('[data-vn-use]').hidden"), true, 'a player drawn again offers no other second');
  await picture('7-approved', [HIS], '.vn-form');

  // ---- 5. the maker's new cut comes back into the same item, by the app's import ----
  const { openDatabase } = await import('../src/db/database.js');
  const second = openDatabase(paths.db);
  let next;
  try {
    next = await importCut(second, await outsideCut('two', ['#DCE8F2', '#FFF8DF', '#D3EFD9']), { contentId: id });
  } finally { second.close(); }
  assert.equal(next.contentId, id);
  assert.notEqual(next.versionId, made.versionId);
  // the new video arrived while his half note is still on the old page: Save keeps it, as a note of the video he was watching
  await page.evalJs("document.querySelector('[data-vn-text]').focus()");
  await enter();
  await page.wait("!document.querySelector('[data-vn-text]')");
  assert.match(await textOf(page, '[data-vn-box]'), /A newer video has arrived\. Reload the page to see it\./);
  await click(page, '[data-vn-list] li:nth-child(1) [data-vn-change]'); // a change he does not finish before he looks at the new one
  await type(page, ' at the top');
  await esc();
  await openCheck();
  await page.wait("document.querySelectorAll('[data-vn-older] li').length === 4");
  assert.equal(await count(page, '[data-vn-list] li'), 0, 'no note is of this video yet');
  const older = await textOf(page, '[data-vn-older]');
  assert.match(older, /Version 1, at 0:03[\s\S]*Said then: “Open the settings page\.”[\s\S]*Fixed[\s\S]*Still there/);
  // the change he did not finish is still his: no answer until he has finished it
  assert.match(await textOf(page, '[data-vn-older] li:nth-child(1)'), /Your change is not saved yet/);
  await click(page, '[data-vn-older] li:nth-child(1) [data-vn-fixed]');
  await page.wait("/not saved yet/.test(document.querySelector('[data-vn-say]')?.innerText ?? '')");
  assert.equal(await count(page, '[data-vn-older] li'), 4);
  await click(page, '[data-vn-older] li:nth-child(1) [data-vn-change]');
  assert.equal(await text(), `${NOTE.early} and grey at the top`);
  await enter();
  await page.wait("!document.querySelector('[data-vn-text]')");
  assert.ok(open().some((n) => n.text === `${NOTE.early} and grey at the top`));
  await picture('4-new-version', [HIS, TALL, PHONE], '[data-vn-older] li:last-child');

  // he has not played it yet: 0:00 is no second he has chosen
  assert.equal(await video('v.currentTime'), 0);
  await click(page, '[data-vn-older] li:nth-child(2) [data-vn-still]');
  await page.wait("/Play to the place first/.test(document.querySelector('[data-vn-say]')?.innerText ?? '')");
  assert.equal(await count(page, '[data-vn-older] li'), 4);
  // "Fixed" by mistake: Undo brings the note back, and goes with its words
  await click(page, '[data-vn-older] li:nth-child(2) [data-vn-fixed]');
  await page.wait("document.querySelectorAll('[data-vn-older] li').length === 3 && !document.querySelector('[data-vn-undo]').hidden");
  await picture('4c-undo', [HIS, PHONE], '[data-vn-undo]');
  await sleep(600); // past the time of a double tap (core/press-guard.js)
  await click(page, '[data-vn-undo]');
  await page.wait("document.querySelectorAll('[data-vn-older] li').length === 4 && document.querySelector('[data-vn-undo]').hidden");
  assert.equal(await said(), 'The note is open again.');
  assert.equal(open().length, 4);
  await sleep(600);

  await click(page, '[data-vn-older] li:nth-child(1) [data-vn-fixed]');
  await page.wait("document.querySelectorAll('[data-vn-older] li').length === 3");
  await page.evalJs("document.querySelector('[data-vn-older] li:nth-child(1) [data-vn-fixed]').click()"); // the second tap of a double tap
  await sleep(300);
  assert.equal(await count(page, '[data-vn-older] li'), 3, 'a double tap marks one note');
  assert.equal(await said(), 'Marked as fixed.');
  await seek(14.5);
  await click(page, '[data-vn-older] li:nth-child(1) [data-vn-still]');
  await page.wait("document.querySelectorAll('[data-vn-list] li').length === 1");
  assert.equal(await said(), 'Kept on this video at 0:14.');
  assert.deepEqual(await rows(), [`0:14 ${NOTE.mid}`]);
  assert.equal(await count(page, '[data-vn-older] li'), 2);
  assert.equal(await textOf(page, '[data-notes-ok]'), OK_LINE);
  assert.deepEqual(open().map((n) => [n.text, n.second, n.version]).sort(), [[NOTE.late, 23.4, made.versionId], [NOTE.end, 28, made.versionId], [NOTE.mid, 14.5, next.versionId]].sort());
  assert.equal(notes().length, 5, 'answered notes are kept');
  await picture('4b-after-answers', [HIS, TALL, PHONE], '[data-vn-older] li:last-child');

  // a note he starts and does not finish before the video is posted
  await seek(9);
  await click(page, '[data-vn-new]');
  await type(page, 'Too fast');
  await esc();

  // ---- once it is posted, no video plays on this page: his notes stay to be read, changed, answered and copied ----
  const third = openDatabase(paths.db);
  try {
    third.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES ('pst_made_up', ?, 'youtube', ?, 'apr_made_up', 'published', 'publish_approved', ?, ?, ?)", id, next.versionId, nowIso(), nowIso(), nowIso());
    third.run("UPDATE content_items SET state = 'published' WHERE id = ?", id);
  } finally { third.close(); }
  await page.go(`#/review/${id}`, "document.querySelectorAll('[data-vn-list] li').length === 1 && document.querySelectorAll('[data-vn-older] li').length === 2 && !document.querySelector('.review-video')");
  assert.equal(await count(page, '[data-vn-still], [data-vn-box] [data-seek]'), 0, 'nothing that needs a video');
  assert.match(await textOf(page, '[data-vn-list] li'), new RegExp(`0:14\\s*${NOTE.mid}`));
  await picture('8-posted', [HIS, TALL, PHONE], '[data-vn-copy]');
  await click(page, '[data-vn-list] li [data-vn-change]');
  await type(page, ' please');
  await enter();
  await page.wait("!document.querySelector('[data-vn-text]')");
  assert.ok(open().some((n) => n.text === `${NOTE.mid} please`));
  await page.evalJs("navigator.clipboard.writeText = async (s) => { window.__copied = s; }");
  await click(page, '[data-vn-copy]');
  await page.wait("!!document.querySelector('.vn-brief')");
  assert.match(await page.evalJs('window.__copied'), /This video is already on a platform\. The repaired one is a new video: import it without a contentId\.$/);
  await click(page, '[data-vn-older] li:nth-child(1) [data-vn-fixed]');
  await page.wait("document.querySelectorAll('[data-vn-older] li').length === 1");
  assert.equal(open().length, 2);
  // the one he had started is still his: finished here, or emptied and gone
  assert.equal(await textOf(page, '[data-vn-new]'), 'Finish your note at 0:09');
  await click(page, '[data-vn-new]');
  assert.deepEqual([await title(), await text()], ['New note at 0:09', 'Too fast']);
  await type(page, ' here');
  await enter();
  await page.wait("!document.querySelector('[data-vn-text]') && document.querySelectorAll('[data-vn-list] li').length === 2");
  assert.equal(await count(page, '[data-vn-new]'), 0, 'and a new one is not offered');
  assert.ok(open().some((n) => n.text === 'Too fast here' && n.second === 9));
});
