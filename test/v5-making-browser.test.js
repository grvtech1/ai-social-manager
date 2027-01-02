// "Next: Check" in Edit, and then Check until the finished video stands there, in a real browser: first in the owner's window (1280 x 580: a laptop at 150 %),
// then at 1440 x 900 and on a phone (390). Every recording and video is made up and drawn here, the test plays the worker (v5-making-browser-data.mjs), and
// nothing is ever sent. Pictures of every state only with ASM_SHOTS_DIR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { getSettings, updateOps, updateSettings } from '../src/core/settings.js';
import { applyEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { createContentItem } from '../src/content/store.js';
import { openDatabase } from '../src/db/database.js';
import { enqueue } from '../src/jobs/queue.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { MAKING as M } from '../public/v5/strings/en.making.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { planVideo } from './plan-hold-helpers.js';
import { answer, click, focused, skip as noBrowser, sleep, startKit, textOf, type } from './v5-ui3-browser-kit.mjs';
import { ranBefore, recorded, worker } from './v5-making-browser-data.mjs';

process.env.ASM_NO_WORKER = '1'; // the server inherits it: the worker is played by this test

const skip = noBrowser || (locateFfmpeg() ? false : 'no ffmpeg');
const SHOTS = process.env.ASM_SHOTS_DIR ?? '';
const [HIS, TALL, PHONE] = [[1280, 580], [1440, 900], [390, 844]];
const NO_ROOM = 'This laptop has no room left on the disk. — Free some space, then try again.';
const press = (db, id, make) => applyEditorDraft(db, getSettings(db), id, getEditorDraft(db, id).rev, make);

async function prepare(db) {
  const work = worker(db);
  const ids = { way: await recorded(db, 'How I plan my whole week on one page'), older: await recorded(db, 'The list of things for later'), asked: await recorded(db, 'Three things that must happen'), typed: await recorded(db, 'What I really do in a month') };
  // He pressed "Next: Check" before the app made the finished video: his takes are joined, and nothing comes after it.
  for (const id of [ids.older, ids.asked]) {
    press(db, id, { make: 'full' });
    work.begin();
    await work.end();
    db.run("DELETE FROM jobs WHERE type = 'content.render'");
  }
  ids.broken = await recorded(db, 'A page for every Sunday');
  press(db, ids.broken, { make: 'full' });
  while (work.begin()) await work.end(NO_ROOM);
  ids.recording = await recorded(db, 'Nothing filmed yet', { take: false });
  ids.words = await recorded(db, 'Filmed, not heard yet', { words: false });
  ids.plan = planVideo({ db, fullAi: true }).id;
  ids.script = createContentItem(db, { title: 'Only an idea', series: 'ai-in-30', pillar: 'tutorial' }).id;
  return { ids };
}

test('from Edit to the finished video on Check', { skip, timeout: 870_000 }, async (t) => {
  const { page, seed } = await startKit(t, { prepare });
  const { evalJs, wait, key } = page;
  const { ids } = seed;
  const db = openDatabase(paths.db);
  t.after(() => db.close());
  const work = worker(db);
  const jobs = (id) => db.all("SELECT type, status FROM jobs WHERE json_extract(payload_json, '$.contentId') = ? ORDER BY rowid", id).map((j) => `${j.type} ${j.status}`);
  const sized = ([width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });

  /** What the page says now. */
  const card = () => evalJs(`(() => { const all = (s, f) => [...document.querySelectorAll(s)].map(f); return { title: document.querySelector('#mv-h')?.innerText ?? '',
    rows: all('.mv-row', (r) => r.className.replace('mv-row is-', '')).join(' '), black: all('#view .btn.k', (b) => b.innerText.trim()), white: all('.mv-acts .btn:not(.k)', (b) => b.innerText.trim()), bar: all('.steps .st.done', (s) => s.innerText.trim()).length }; })()`);
  const rows = (now) => wait(`[...document.querySelectorAll('.mv-row')].map((r) => r.className.replace('mv-row is-', '')).join(' ') === ${JSON.stringify(now)}`);
  const open = (id, ready = `document.querySelector('#mv-h') !== null`) => page.go(`#/review/${id}`, ready);

  /** This state at the three sizes, with nothing cut: in his window the whole card and its buttons stand in the first view. Ends in his window. */
  const look = async (name, show = '') => { // show: what has to be seen when it is not at the top
    for (const size of [TALL, PHONE, HIS]) {
      await sized(size);
      await evalJs(show ? `document.querySelector(${JSON.stringify(show)}).scrollIntoView({ block: 'center' })` : 'scrollTo(0, 0)');
      await sleep(300);
      const at = `${name} at ${size.join(' x ')}`;
      const b = await evalJs(`(() => { const end = (s) => Math.round(document.querySelector(s)?.getBoundingClientRect().bottom ?? 0); return { title: end('#mv-h, #rv-notice'), sheet: end('.mv-sheet'), print: end('.mv-print'), acts: end('.mv-acts, .mv-sheet .confirm'), video: end('.review-video') }; })()`);
      t.diagnostic(`${at}: ${JSON.stringify(b)}`);
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
        fs.writeFileSync(path.join(SHOTS, `${name}-${size.join('x')}.jpg`), Buffer.from(image.data, 'base64'));
      }
      await page.guards(size[0]);
      if (size === HIS) assert.ok(Math.max(...Object.values(b)) <= HIS[1], `${at}: something ends under the window: ${JSON.stringify(b)}`);
      if (size === PHONE) {
        await sized([320, 700]);
        assert.ok(await evalJs('document.documentElement.scrollWidth') <= 320, `${name}: no sideways scroll at 320`);
      }
    }
  };

  await t.test('"Next: Check": the finished video is started, and Check goes on by itself until it stands there, without a reload', async () => {
    await sized(HIS);
    await page.go(`#/edit/${ids.way}`, "document.querySelector('.tx .w') !== null");
    await evalJs('window.__same = true'); // gone after a reload
    await click(page, '.tx [data-w="4"]');
    await wait("document.querySelector('.tx .w.cut') !== null");
    await click(page, '#e-next');
    await wait(`location.hash === '#/review/${ids.way}' && document.querySelector('.mv-row') !== null`);
    assert.deepEqual(jobs(ids.way), ['takes.join queued']);
    await rows('done wait next next');
    assert.deepEqual(await card(), { title: M.title.making, rows: 'done wait next next', black: [], white: ['Open the Edit screen', 'Stop'], bar: 3 });
    assert.match(await textOf(page, '.mv-sheet'), /You can leave this page\. It shows here when it is ready, and on Home\.[\s\S]*Starts in a moment[\s\S]*The app has not made one like this here yet, so it cannot say how long it takes\./);
    await wait("document.querySelector('.mv-print img')?.naturalWidth > 0"); // a print of his picture
    await look('1-waits');

    await evalJs("document.querySelector('[data-focus=mv-to]').focus()");
    assert.equal(work.begin(), 'takes.join');
    await rows('done now next next');
    assert.match(await textOf(page, '.mv-row.is-now'), /Joining your takes[\s\S]*\d+ s so far/);
    const first = await textOf(page, '.mv-row.is-now .mv-say');
    await sleep(1500);
    assert.notEqual(await textOf(page, '.mv-row.is-now .mv-say'), first, 'the seconds go on');
    assert.deepEqual((await card()).white, ['Open the Edit screen'], 'what runs cannot be stopped, so no button says so');
    await look('2-joins');

    await work.end();
    await rows('done done wait next');
    ranBefore(db, ids.older, { video: 8 });
    assert.equal(work.begin(), 'content.render');
    work.since(70);
    await rows('done done now next');
    assert.match(await textOf(page, '.mv-sheet'), /^Ready in about 2 min \d0 s\.[\s\S]*1 min 1\d s so far, about 2 min \d0 s left/);
    assert.equal(await focused(page).then((f) => f.includes('[data-focus=mv-to]')), true, 'the focus stays where he left it');
    assert.equal(await textOf(page, '[data-mv-heard]'), 'Now: Making the picture and sound.');
    await look('3-makes-the-picture');

    work.since(500);
    await evalJs("document.dispatchEvent(new Event('visibilitychange'))"); // he comes back to the tab
    await wait("document.querySelector('.mv-row.is-now')?.innerText.includes('Longer than usual. It is still working.')");
    assert.doesNotMatch(await textOf(page, '.mv-sheet'), /Ready in about|-\d/);
    await look('4-longer');

    await work.end();
    assert.equal(work.begin(), 'content.qc');
    await rows('done done done now');
    await look('5-checks');
    await work.end();
    await wait("document.querySelector('.review-video') !== null");
    assert.equal(await textOf(page, '#rv-notice'), M.isReady);
    assert.equal(await focused(page).then((f) => f.includes('#rv-notice')), true);
    assert.equal(await evalJs('window.__same'), true, 'the page was not loaded again');
    assert.deepEqual(jobs(ids.way), ['takes.join succeeded', 'content.render succeeded', 'content.qc succeeded'], 'and no quick copy');
    await wait("document.querySelector('.review-video').readyState >= 1");
    await look('6-ready');
  });

  await t.test('it failed: the step and the reason in plain words, and one press goes on from there (keyboard only)', async () => {
    db.run('UPDATE content_items SET updated_at = ? WHERE id = ?', new Date().toISOString(), ids.broken); // it failed just now: the newest stands first on Home
    await page.go('#/home', "document.querySelector('.hnow .acts a') !== null");
    assert.match(await textOf(page, '.hnow h1'), /This video was not made\s+A page for every Sunday/, 'the first thing on Home');
    await click(page, '.hnow .acts a');
    await wait(`location.hash === '#/review/${ids.broken}' && document.querySelector('#mv-h') !== null`);
    assert.deepEqual(await card(), { title: M.title.failed, rows: 'done bad next next', black: ['Make it again'], white: ['Open the Edit screen'], bar: 3 });
    assert.equal(await textOf(page, '.mv-why'), 'What stopped it: This laptop has no room left on the disk. Free some space, then try again.');
    assert.doesNotMatch(await textOf(page, '#view'), /not ready to review|\bjob\b|\brender/i);
    await look('7-failed');
    await evalJs("document.querySelector('.st-link').focus()");
    for (let i = 0; i < 12 && !(await focused(page)).includes('mv-go'); i += 1) await key('Tab', 'Tab', 9);
    assert.match(await focused(page), /mv-go/);
    await key('Enter', 'Enter', 13);
    await rows('done wait next next');
    assert.match(await focused(page), /#mv-h/);
    assert.deepEqual(jobs(ids.broken).filter((j) => j.endsWith('queued')), ['takes.join queued']);
    assert.match(await textOf(page, '.mv-line'), /^Ready in about \d/);
    await look('8-again');
    work.begin();
    await work.end(NO_ROOM); // and it fails once more: the button he pressed before is not left dead
    await rows('done bad next next');
    await click(page, '[data-mv-do=go]');
    await rows('done wait next next');
    assert.equal(jobs(ids.broken).at(-1), 'takes.join queued');
    await work.all(); // so fast that the list of jobs may never show it: the page finds out at its next look, up to 15 seconds later
    await wait("document.querySelector('.review-video') !== null", 40_000);
  });

  await t.test('nothing was made: every recording he edited before this. One black button, and a double click starts one video', async () => {
    await open(ids.older);
    assert.deepEqual(await card(), { title: M.title.notMade, rows: '', black: ['Make the video'], white: ['Open the Edit screen'], bar: 3 });
    assert.match(await textOf(page, '.mv-line'), /^Your edit is saved\. Make the video, then check it here\.$/);
    await look('9-not-made');
    const at = await evalJs("(() => { const r = document.querySelector('[data-mv-do=go]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
    await rows('done done wait next');
    assert.deepEqual(jobs(ids.older).filter((j) => !j.endsWith('succeeded')), ['content.render queued'], 'his takes are joined already: only the video is made');
    await click(page, '[data-mv-do=stop]');
    await wait(`document.querySelector('#mv-h')?.innerText === ${JSON.stringify(M.title.notMade)}`);
    assert.deepEqual(jobs(ids.older).at(-1), 'content.render cancelled');
  });

  await t.test('auto publishing is on: it asks once, Go back has the focus, and the yes starts it', async () => {
    updateSettings(db, { publishing: { mode: 'auto', auto: { enabled: true } } }, 'test');
    await open(ids.asked);
    await click(page, '[data-mv-do=go]');
    await wait("document.querySelector('.mv-sheet .confirm') !== null");
    assert.ok((await textOf(page, '.mv-sheet .confirm')).includes(REMAKE.autoOn));
    assert.match(await focused(page), /mv-no/);
    await look('10-asks');
    await key('Escape', 'Escape', 27);
    await wait("document.querySelector('.mv-sheet .confirm') === null");
    assert.match(await focused(page), /mv-go/);
    assert.equal(jobs(ids.asked).some((j) => j.endsWith('queued')), false);
    await click(page, '[data-mv-do=go]');
    await answer(page, '[data-mv-do=yes]');
    await rows('done done wait next');
    // the same question before "Next: Check" starts one
    await page.go(`#/edit/${ids.typed}`, "document.querySelector('.tx .w') !== null");
    await click(page, '#e-next');
    await wait("document.querySelector('.ehead .confirm') !== null");
    assert.ok((await textOf(page, '.ehead .confirm')).includes(REMAKE.autoOn));
    await look('10-asks-in-edit');
    await click(page, '[data-next="cancel"]');
    assert.deepEqual([await evalJs('location.hash'), jobs(ids.typed)], [`#/edit/${ids.typed}`, []]);
    updateSettings(db, { publishing: { mode: 'publish_approved', auto: { enabled: false } } }, 'test');
  });

  await t.test('other work of the app comes first, or background work is paused: the page says which', async () => {
    db.run("UPDATE jobs SET priority = -1 WHERE type = 'content.render' AND status = 'queued'");
    for (const n of [1, 2]) enqueue(db, { type: 'ops.backup', payload: { n } });
    await open(ids.asked);
    await wait("document.querySelector('.mv-row.is-wait')?.innerText.includes('Waits for 2 other things the app does first')");
    await look('11-behind');
    updateOps(db, { paused: { worker: true } }, 'test');
    await open(ids.asked);
    assert.deepEqual([(await card()).title, (await card()).black], [M.title.paused, ['Open Stop and pause']]);
    await look('12-paused');
    updateOps(db, { paused: { worker: false } }, 'test');
    db.run("DELETE FROM jobs WHERE type = 'ops.backup'");
    await work.all();
  });

  await t.test('something comes first: each page names it and has one button that leads there', async () => {
    for (const [name, id, needs, to] of [['13-needs-recording', ids.recording, 'recording', 'record'], ['14-needs-words', ids.words, 'words', 'edit'], ['15-needs-plan', ids.plan, 'plan', 'plan'], ['16-needs-script', ids.script, 'script', 'script']]) {
      await open(id);
      const now = await card();
      assert.deepEqual([now.title, now.black, now.white], [M.title.needs, [M.needs[needs].button], []], name);
      assert.equal(await textOf(page, '.mv-line'), M.needs[needs].line);
      await look(name);
      await click(page, '.mv-acts .btn.k');
      await wait(`location.hash === '#/${to}/${id}'`);
    }
  });

  await t.test('the app writes down his words: the page says so and goes on by itself', async () => {
    const job = enqueue(db, { type: 'takes.transcribe', payload: { contentId: ids.words } });
    await open(ids.words);
    assert.match(await textOf(page, '.mv-row.is-wait'), /Writing down what you say\s+Starts in a moment$/);
    updateOps(db, { paused: { worker: true } }, 'test');
    await open(ids.words);
    assert.deepEqual([(await card()).title, (await card()).black], [M.title.workPaused, ['Open Stop and pause']], 'it does not say that it goes on by itself');
    await look('23-words-paused');
    updateOps(db, { paused: { worker: false } }, 'test');
    db.run("UPDATE jobs SET status = 'running', started_at = ? WHERE id = ?", new Date().toISOString(), job.id);
    await open(ids.words);
    assert.deepEqual([(await card()).title, await textOf(page, '.mv-row.is-now')], [M.title.busy, 'Writing down what you say']);
    await look('17-writes-words');
    db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", job.id);
    await wait(`document.querySelector('#mv-h')?.innerText === ${JSON.stringify(M.title.needs)}`);
  });

  await t.test('the video is ready while he is typing: his words stay, and one press shows it', async () => {
    press(db, ids.typed, { make: 'full' });
    await open(ids.typed, "document.querySelector('[data-facts] input') !== null");
    await evalJs("(() => { const d = document.querySelector('[data-facts]'); d.open = true; d.querySelector('input').focus(); })()");
    await type(page, 'https://example.com/a-page');
    await work.all();
    await wait(`document.querySelector('#mv-h')?.innerText === ${JSON.stringify(M.title.ready)}`);
    assert.deepEqual([await evalJs("document.querySelector('[data-facts] input').value"), await focused(page).then((f) => f.includes('rv-facts-url'))], ['https://example.com/a-page', true]);
    await look('18-ready-while-typing');
    await click(page, '[data-mv-do=go]');
    await wait("document.querySelector('.review-video') !== null");
  });

  await t.test('Home, Videos and Edit name the same step and lead to Check, and none of them says that the video waits for him meanwhile', async () => {
    const title = 'The page for next month';
    const id = await recorded(db, title);
    const mine = `[data-focus="work:${id}"]`; // its line under "The app is working on"
    const home = () => evalJs(`(() => { const row = document.querySelector('${mine}'); return { row: row?.innerText.split('\\n').filter(Boolean) ?? [], href: row?.getAttribute('href') ?? '',
      waits: [...document.querySelectorAll('.hnow, .queue, .plines')].some((list) => list.innerText.includes(${JSON.stringify(title)})) }; })()`);
    const listed = (tab) => evalJs(`[...document.querySelectorAll('.vgrid.${tab} .vc')].filter((v) => v.innerText.includes(${JSON.stringify(title)})).map((v) => [v.querySelector('.chip').innerText.trim(), v.querySelector('.vl').getAttribute('href')])[0] ?? null`);
    await page.go('#/videos?tab=drafts', "document.querySelector('.vgrid.drafts') !== null");
    assert.notEqual(await listed('drafts'), null, 'before "Next: Check" it is one of his drafts');

    press(db, id, { make: 'full' });
    work.begin();
    await page.go('#/home', `document.querySelector('${mine}') !== null`);
    assert.deepEqual(await home(), { row: [title, 'Joining your takes'], href: `#/review/${id}`, waits: false });
    await look('19-home', mine);
    await work.end();
    work.begin();
    await wait(`document.querySelector('${mine}')?.innerText.includes('Making the video')`);
    assert.equal((await home()).waits, false);
    await click(page, mine);
    await rows('done done now next');

    await page.go('#/videos?tab=making', "document.querySelector('.vgrid.making') !== null");
    assert.deepEqual(await listed('making'), ['Making the video', `#/review/${id}`]);
    await look('20-videos');
    await click(page, '[data-tab=drafts]');
    await wait("document.querySelector('.vgrid.drafts') !== null");
    assert.equal(await listed('drafts'), null);

    const inEdit = (ready) => page.go(`#/edit/${id}`, `document.querySelector('.tx .w${ready}') !== null`);
    await inEdit('');
    assert.match(await textOf(page, '#e-bands'), new RegExp(M.edit.now.replaceAll('.', '\\.')));
    await look('21-edit-meanwhile');
    await click(page, '.tx [data-w="4"]');
    await wait("document.querySelector('.tx .w.cut') !== null");
    await click(page, '#e-next');
    await wait(`document.querySelector('#e-bands').innerText.includes(${JSON.stringify(M.edit.notNow)})`);
    assert.equal(await evalJs('location.hash'), `#/edit/${id}`);
    assert.doesNotMatch(await textOf(page, '#view'), /in progress|\bjob\b/i);
    await look('22-edit-not-now');
    await click(page, '#e-bands a.btn');
    await rows('done done now next');

    await inEdit('.cut'); // his change is kept
    await work.end();
    await work.all();
    await wait("!document.querySelector('#e-bands').innerText.includes('See how far it is')"); // the video is ready: the line goes away by itself
    await click(page, '#e-next');
    await rows('done wait next next');
    assert.equal(jobs(id).at(-1), 'takes.join queued', 'and his change makes a new one');
    await work.all();
  });

  await t.test('movement only on the running step, and none with "reduce motion"', async () => {
    const id = await recorded(db, 'The last page of the year');
    press(db, id, { make: 'full' });
    work.begin();
    await open(id);
    const moves = () => evalJs("document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.effect.target.className)");
    assert.deepEqual(await moves(), ['mv-mark']);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.deepEqual(await moves(), []);
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    await work.end();
    await work.all();
  });

  await t.test('only these were sent', () => {
    const sent = [...new Set(page.writes().map(([method, url]) => `${method} ${new URL(url).pathname.replace(/\/(?:cnt|job)_[^/]+/, '/ID')}`))].sort();
    t.diagnostic(sent.join(' | '));
    assert.deepEqual(sent.filter((s) => /approve|publish|schedule|posts/.test(s)), []);
  });
});
