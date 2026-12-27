// The Takes screen in a real browser, on the seeded throw-away server with no worker (jobs stay queued). The video, its
// words and its pictures are made up: flat shapes drawn by ffmpeg, no person. It presses the real buttons at 1440 and 390:
// listen from a word, mark a part with the mouse and the keyboard, leave a take out and back, hear one again, stop, remove.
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
import { enqueue } from '../src/jobs/queue.js';
import { TAKES } from '../public/v5/strings/en.takes.js';
import { settingsFor } from './helpers.js';
import { startKit, skip as noBrowser, click, answer, intercept, sleep, textOf, count } from './v5-ui3-browser-kit.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: every job this test causes stays queued

const skip = noBrowser || (!locateFfmpeg() ? 'no ffmpeg' : false);
const LINES = [
  'Your balcony plants are not dying from the sun. They are drowning.',
  'Push one finger into the soil before you water.',
  'If it comes out dark and sticky, wait one more day.',
  'Tell me which plant you almost lost.',
];
const SECONDS = 24;
const words = (...texts) => texts.join(' ').split(' ').map((text, i) => ({ text, start: Math.round((0.4 + i * 0.42) * 100) / 100, end: Math.round((0.4 + i * 0.42 + 0.34) * 100) / 100 }));

/** A made-up picture: a wall, a ledge, a pot with leaves, and a mark that moves so the frames differ. */
async function drawnTake(file, { wall, pot }) {
  const shapes = [`drawbox=x=0:y=360:w=270:h=120:color=0x9C7A52:t=fill`, `drawbox=x=92:y=270:w=86:h=92:color=${pot}:t=fill`,
    'drawbox=x=112:y=190:w=16:h=80:color=0x4F6B3A:t=fill', 'drawbox=x=72:y=196:w=52:h=26:color=0x5F7F45:t=fill', 'drawbox=x=128:y=168:w=58:h=28:color=0x6E9150:t=fill'].join(',');
  await ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=${wall}:s=270x480:r=10:d=${SECONDS}`, '-f', 'lavfi', '-i', `color=c=0xF2D65C:s=34x34:r=10:d=${SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=180:duration=${SECONDS}`,
    '-filter_complex', `[0]${shapes}[bg];[bg][1]overlay=x='20+t*9':y=40[v]`, '-map', '[v]', '-map', '2:a', '-af', 'volume=0.05', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file], { timeoutMs: 60_000 });
}

function addTake(db, contentId, id, { file, minute, said = null, measured = true, clipped = false }) {
  const meta = {
    ...(measured ? { takeLook: { seconds: SECONDS, clipped, look: null } } : {}),
    ...(said ? { transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: said } } : {}),
  };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    id, file, `balcony-take-${minute}.mp4`, id, contentId, `2026-12-20T10:0${minute}:00.000Z`, JSON.stringify(meta));
}

async function prepare(db) {
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' }, timing: { method: 'faster-whisper' } }, aiEdit: { engine: 'lines' } });
  const item = createContentItem(db, { title: 'Why balcony plants die in summer', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.slice(1).map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration: i === 0 ? `${LINES[0]} ${narration}` : narration, claimIds: [] };
  });
  const pkg = { ...base, title: 'Why balcony plants die in summer', language: 'en', scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) };
  addVersion(db, item.id, pkg, { createdBy: 'test' });

  const dir = path.join(paths.uploads, 'takes-shots');
  fs.mkdirSync(dir, { recursive: true });
  const looks = [{ wall: '0xD9C7A3', pot: '0xB0603A' }, { wall: '0xBFD0C4', pot: '0x8C4A2F' }, { wall: '0xD8BFB0', pot: '0x6E6A55' }, { wall: '0xCBC3D0', pot: '0x9A7B4F' }];
  const files = [];
  for (const [i, look] of looks.entries()) {
    files.push(path.join(dir, `t${i + 1}.mp4`));
    await drawnTake(files[i], look);
  }
  addTake(db, item.id, 'ast_takeone', { file: files[0], minute: 1, clipped: true, said: words(LINES[0], LINES[1], 'sorry the phone is ringing') });
  addTake(db, item.id, 'ast_taketwo', { file: files[1], minute: 2, said: words(LINES[0], LINES[1], LINES[2], LINES[3]) });
  addTake(db, item.id, 'ast_takethree', { file: files[2], minute: 3 });
  addTake(db, item.id, 'ast_takefour', { file: files[3], minute: 4, measured: false });

  const heard = enqueue(db, { type: 'takes.transcribe', payload: { contentId: item.id } });
  db.run("UPDATE jobs SET status = 'succeeded', result_json = ?, finished_at = ? WHERE id = ?", JSON.stringify({ transcribed: 2, notKept: ['balcony-take-4.mp4: no words were heard'] }), '2026-12-20T11:00:00.000Z', heard.id);
  await planJoins({ db, secrets: {}, settings, contentId: item.id });
  const none = createContentItem(db, { title: 'Watering in ten seconds', series: 'ai-in-30', pillar: 'news' });
  addVersion(db, none.id, { ...pkg, title: 'Watering in ten seconds' }, { createdBy: 'test' });
  return { contentId: item.id, emptyId: none.id };
}

const inPage = (id, rest = '') => `document.querySelector('[data-strip="${id}"]${rest}')`;
const act = (name, take) => `.tk-page [data-act="${name}"]${take ? `[data-take="${take}"]` : ''}`;
const word = (take, i) => `${act('word', take)}[data-i="${i}"]`;

test('Your takes: listen, mark a part, leave out and back, hear again, stop, remove and choose again', { skip, timeout: 420_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page, shot, db, seed } = kit;
  const { contentId } = seed;
  const excludeOf = (id) => JSON.parse(db('SELECT meta_json FROM assets WHERE id = ?', id)[0].meta_json).exclude ?? [];
  const jobsOf = (type) => db('SELECT id, status, payload_json FROM jobs WHERE type = ? ORDER BY rowid DESC', type);
  // Frames off the screen load only when scrolled to; the screenshots are of the whole page, so ask for them all.
  const allFrames = async () => {
    await page.evalJs(`document.querySelectorAll('.tk-film img').forEach((i) => { i.loading = 'eager'; })`);
    await page.wait(`[...document.querySelectorAll('.tk-film img')].every((i) => i.complete && i.naturalWidth > 0)`, 60_000);
  };
  const open = async (width = 1440) => {
    await page.size(width);
    await page.go(`#/takes/${contentId}`, `!!document.querySelector('.tk-strip video')`);
    await allFrames();
  };

  /** Opens a take's strip, unless it is the open one already (its button would close it). */
  const openStrip = async (id) => {
    if (!await count(page, `[data-strip="${id}"].open`)) await click(page, act('open', id));
    await page.wait(`!!${inPage(id, ' video')}`);
  };

  await t.test('the take to look at first is on top and open; the others are one strip each', async () => {
    await open();
    assert.equal(await count(page, '.tk-strip'), 4);
    assert.equal(await count(page, '.tk-strip.open'), 1);
    assert.equal(await page.evalJs(`document.querySelector('.tk-strip').dataset.strip`), 'ast_takefour', 'the one that could not be read is first');
    assert.match(await textOf(page, '[data-strip="ast_takefour"]'), /Could not be read[\s\S]*no words were heard/);
    assert.match(await textOf(page, '[data-strip="ast_takethree"]'), /No words yet/);
    assert.match(await textOf(page, '[data-strip="ast_taketwo"]'), /Says \d of 5 sentences/);
    assert.match(await textOf(page, '[data-strip="ast_takeone"]'), /too loud/);
    await shot('takes-first-1440');
    await openStrip('ast_taketwo');
    assert.equal(await count(page, '.tk-strip video'), 1, 'one player: only one take can play');
    await shot('takes-open-1440');
    await page.guards(1440);
  });

  await t.test('a word plays the take from there', async () => {
    await page.wait(`${inPage('ast_taketwo', ' video')}.readyState >= 1`);
    await click(page, word('ast_taketwo', 12));
    await page.wait(`${inPage('ast_taketwo', ' video')}.currentTime >= 5.3`);
    await page.wait(`!!document.querySelector('.tk-word.now')`);
    await page.evalJs(`${inPage('ast_taketwo', ' video')}.pause()`);
  });

  await t.test('mark a part by its first and last word, the last one by keyboard; take it back', async () => {
    await click(page, act('mark', 'ast_taketwo'));
    await click(page, word('ast_taketwo', 0));
    await page.evalJs(`document.querySelector('${word('ast_taketwo', 3)}').focus()`);
    await page.key('Enter', 'Enter', 13);
    await page.wait(`!!document.querySelector('${act('mark-save', 'ast_taketwo')}')`);
    assert.match(await textOf(page, '.tk-markbar'), /You picked: “Your balcony plants are”/);
    await shot('takes-marking-1440');
    await click(page, act('mark-save', 'ast_taketwo'));
    await page.wait(`document.querySelectorAll('[data-strip="ast_taketwo"] .tk-word.struck').length === 4`);
    assert.equal(excludeOf('ast_taketwo').length, 1);
    await shot('takes-marked-1440');
    await click(page, act('part-back', 'ast_taketwo'));
    await page.wait(`document.querySelectorAll('.tk-word.struck').length === 0`);
    assert.deepEqual(excludeOf('ast_taketwo'), []);
    assert.equal(await count(page, '.tk-page [data-act="choose"]'), 0, 'put back as it was: the choice is not old');
  });

  await t.test('leaving a used take out is asked first; a double press writes once; it comes back', async () => {
    const used = await page.evalJs(`[...document.querySelectorAll('.tk-strip')].find((s) => /Used for/.test(s.innerText)).dataset.strip`);
    await click(page, act('out', used));
    await page.wait(`!!document.querySelector('.tk-ask')`);
    assert.match(await textOf(page, '.tk-ask'), /The video uses lines? /);
    await shot('takes-ask-out-1440');
    await answer(page, act('ask-no'));
    assert.deepEqual(excludeOf(used), []);
    await click(page, act('out', used));
    const held = await intercept(page, '*/exclude', () => 'hold');
    try {
      await answer(page, act('ask-yes'));
      await page.evalJs(`document.querySelector('${act('mark', 'ast_taketwo')}')?.click(); document.querySelector('${act('out', used)}')?.click()`);
      await sleep(300);
      assert.equal(held.held.length, 1, 'one write');
    } finally {
      await held.off();
    }
    await page.wait(`!!${inPage(used)}?.classList.contains('out')`);
    assert.equal(excludeOf(used).length, 1);
    assert.match(await textOf(page, '.tk-slip.old'), /still uses a part you left out/);
    await shot('takes-left-out-1440');
    await click(page, act('back', used));
    await page.wait(`!${inPage(used)}.classList.contains('out')`);
    assert.deepEqual(excludeOf(used), []);
  });

  await t.test('hear a take again: asked, one job; while it waits it can be stopped, once started it cannot', async () => {
    await click(page, act('hear', 'ast_taketwo'));
    await page.wait(`!!document.querySelector('.tk-ask')`);
    await shot('takes-ask-hear-1440');
    await answer(page, act('ask-yes'));
    await page.wait(`!!document.querySelector('.tk-slip.work [data-act="stop"]')`);
    const [job] = jobsOf('takes.transcribe');
    assert.equal(job.status, 'queued');
    assert.deepEqual(JSON.parse(job.payload_json).again, ['ast_taketwo']);
    assert.match(await textOf(page, '[data-strip="ast_taketwo"]'), /Waiting for its words/);
    await shot('takes-waiting-1440');
    await click(page, '.tk-page [data-act="stop"]');
    await page.wait(`!document.querySelector('.tk-slip.work')`);
    assert.equal(jobsOf('takes.transcribe')[0].status, 'cancelled');

    await click(page, act('hear', 'ast_taketwo'));
    await page.wait(`!!document.querySelector('.tk-ask')`);
    await answer(page, act('ask-yes'));
    await page.wait(`!!document.querySelector('.tk-slip.work [data-act="stop"]')`);
    // It starts between the reading and his press: the app says it cannot be stopped now.
    const running = jobsOf('takes.transcribe')[0].id;
    db("UPDATE jobs SET status = 'running' WHERE id = ? RETURNING id", running);
    await click(page, '.tk-page [data-act="stop"]');
    await page.wait(`document.body.innerText.includes(${JSON.stringify(TAKES.tooLate)})`);
    await page.wait(`!document.querySelector('.tk-page [data-act="stop"]')`);
    assert.match(await textOf(page, '.tk-slip.work'), /cannot be stopped from here/);
    await shot('takes-running-1440');
    db("UPDATE jobs SET status = 'cancelled' WHERE id = ? RETURNING id", running);
  });

  await t.test('remove for good: only an unused take, asked with its name; choose again is asked and queued', async () => {
    await open();
    await openStrip('ast_takethree');
    await page.wait(`!!document.querySelector('${act('remove', 'ast_takethree')}')`);
    // Its light copy is being made from the file now; removing waits for it (else the app says it is still reading).
    await page.wait(`!${inPage('ast_takethree', ' video')}.src.includes('takes-shots')`, 60_000);
    await click(page, act('remove', 'ast_takethree'));
    assert.match(await textOf(page, '.tk-ask'), /balcony-take-3\.mp4\) for good\?[\s\S]*cannot be undone/);
    await shot('takes-ask-remove-1440');
    await answer(page, act('ask-yes'));
    await page.wait(`document.querySelectorAll('.tk-strip').length === 3`);
    assert.equal(db('SELECT id FROM assets WHERE id = ?', 'ast_takethree').length, 0);
    assert.ok((await textOf(page, '.tk-page')).includes('The recording balcony-take-3.mp4 is removed.'));

    await page.wait(`!!document.querySelector('${act('join')}')`);
    await click(page, act('join'));
    await page.wait(`!!document.querySelector('.tk-ask')`);
    assert.match(await textOf(page, '.tk-ask'), /Put the chosen takes into the video\?/);
    await answer(page, act('ask-no'));
    assert.equal(jobsOf('takes.join').length, 0);
    const used = await page.evalJs(`[...document.querySelectorAll('.tk-strip')].find((s) => /Used for/.test(s.innerText)).dataset.strip`);
    await click(page, act('out', used));
    await answer(page, act('ask-yes'));
    await page.wait(`!!document.querySelector('${act('choose')}')`);
    await click(page, act('choose'));
    await page.wait(`!!document.querySelector('.tk-ask')`);
    await shot('takes-ask-choose-1440');
    assert.equal(jobsOf('takes.plan').length, 0);
    await answer(page, act('ask-yes'));
    await page.wait(`!!document.querySelector('.tk-slip.work')`);
    assert.equal(jobsOf('takes.plan').length, 1);
    assert.equal(currentVersionNo(), 2, 'asking makes no version by itself: the job does');
    db("UPDATE jobs SET status = 'cancelled' WHERE type = 'takes.plan' RETURNING id");
  });

  function currentVersionNo() { return db('SELECT MAX(version_no) AS n FROM content_versions WHERE content_id = ?', contentId)[0].n; }

  await t.test('on a phone: no sideways scroll, controls 44 px, the frames scroll inside their strip', async () => {
    await open(390);
    await shot('takes-first-390');
    await openStrip('ast_taketwo');
    await shot('takes-open-390');
    await click(page, act('mark', 'ast_taketwo'));
    await click(page, word('ast_taketwo', 2));
    await click(page, word('ast_taketwo', 8));
    await shot('takes-marking-390');
    await click(page, act('mark-stop', 'ast_taketwo'));
    const small = await page.evalJs(`[...document.querySelectorAll('.tk-page button, .tk-page a.btn, .tk-page a.back')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent.trim().slice(0, 30))`);
    assert.deepEqual(small, []);
    const wide = await page.evalJs(`[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > 391 && !e.closest('.tk-film')).slice(0, 6).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))`);
    assert.deepEqual(wide, [], 'nothing sticks out on the right');
    await page.guards(390);
    await click(page, act('back', 'ast_taketwo'));
    await click(page, act('out', 'ast_taketwo'));
    await page.wait(`!!document.querySelector('.tk-ask')`);
    await shot('takes-ask-out-390');
    await answer(page, act('ask-no'));
    await click(page, act('out', 'ast_takefour'));
    await page.wait(`!!${inPage('ast_takefour')}?.classList.contains('out')`);
    await shot('takes-left-out-390');
  });

  await t.test('a take list that does not load says so and offers another try', async () => {
    const broken = await intercept(page, '*/takes', () => ({ status: 500, json: { ok: false, data: null, error: { code: 'internal', message: 'The app could not read your takes.' } } }));
    try {
      await page.go(`#/takes/${contentId}`, `!!document.querySelector('.tk-page [data-act="retry"]')`);
      await shot('takes-error-390');
    } finally {
      await broken.off();
    }
    await click(page, act('retry'));
    await page.wait(`!!document.querySelector('.tk-strip')`);
  });

  await t.test('a video with no takes says so and offers to record', async () => {
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go(`#/takes/${seed.emptyId}`, `!!document.querySelector('.tk-empty')`);
      assert.match(await textOf(page, '.tk-empty'), /no takes yet/);
      await shot(`takes-empty-${width}`);
      await page.guards(width);
    }
  });

  await t.test('twelve takes on one sheet', async () => {
    const before = db('SELECT * FROM assets WHERE id = ?', 'ast_takeone')[0];
    for (let i = 0; i < 9; i += 1) {
      db('INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?) RETURNING id',
        `ast_takemore${i}`, before.kind, before.path, `balcony-take-${i + 5}.mp4`, `m${i}`, before.origin, before.usage_rights, '[]', contentId, `2026-12-20T12:0${i}:00.000Z`, before.meta_json);
    }
    await page.size(1440);
    await page.go(`#/takes/${contentId}`, `document.querySelectorAll('.tk-strip').length === 12`);
    await allFrames();
    await shot('takes-twelve-1440');
    await page.guards(1440);
  });
});
