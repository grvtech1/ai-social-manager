// UI3 Operations in a real browser, on made-up data only (a scratch database and a test server without a worker and without a network, never the live app):
// he starts the scripts of his plan and the folder of a week by hand, reads in the links he posted, and stops a run on Kaggle, at 1440 and 390 px. The test
// itself plays the worker: it runs the app's own handler for the job his press put in the list, and nothing that would come after it (no script is written,
// no video is made, nothing reaches Kaggle). Screenshots (JPG) are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { newId, nowIso } from '../src/core/util.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { enqueue } from '../src/jobs/queue.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { planDays } from '../public/v5/features/settings/ops.routines.model.js';
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import { answer, click, count, focused, skip, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';

const later = () => new Date(Date.now() + 3 * 3_600_000).toISOString();

async function prepare(db) {
  const settings = settingsFor(db, { production: { autoDraftDaysAhead: 2 }, export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '19:00' } });
  const at = nowIso();
  const days = planDays(settings);
  for (const [n, title, date] of [[0, 'Three free tools that read a PDF for you', days.from], [1, 'Why the phone gets hot while it charges', days.to]]) {
    const topic = newId('top');
    db.run("INSERT INTO topics (id, title, pillar, kind, origin, status, created_at, updated_at) VALUES (?, ?, 'tutorial', 'evergreen', 'manual', 'candidate', ?, ?)", topic, title, at, at);
    db.run("INSERT INTO calendar_slots (id, date, slot_index, topic_id, title, pillar, kind, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'tutorial', 'evergreen', 'planned', ?, ?)", newId('slot'), date, n, topic, title, at, at);
  }
  const video = (title) => createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' }).id;
  const ready = video('The one setting that saves the battery');
  const v = addVersion(db, ready, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, ready, v.id);
  await approve(db, ready, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const notYet = video('A video that has no OK yet');
  db.run("INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, 'weekly_bundle', '2026-11-30', '2026-12-06', '', ?, '2026-11-29T13:30:00.000Z')", newId('rep'), JSON.stringify({ dir: 'made-up/exports/week_2026-11-30', videos: 4, spare: 0, problems: [] }));
  db.run("INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES ('acr_madeup1', ?, 'v_made_up', 'ltx', 'made-up', 'running', '[]', ?, ?)", ready, at, at);
  enqueue(db, { type: 'aiclips.poll', payload: { runId: 'acr_madeup1' }, runAfter: later(), maxAttempts: 1 });
  enqueue(db, { type: 'cloud.poll', payload: { batchId: 'cb_madeup1' }, runAfter: later() });
  const making = enqueue(db, { type: 'content.render', payload: { contentId: ready } });
  db.run("UPDATE jobs SET status = 'running', attempts = 1, updated_at = ? WHERE id = ?", nowIso(), making.id);
  enqueue(db, { type: 'report.weekly', runAfter: later() });
  const waiting = db.get("SELECT COUNT(*) AS n FROM content_items WHERE state = 'scripted'").n;
  settingsFor(db, { production: { maxWaitingScripts: waiting + 1 } }); // room for one more script, and two topics
  return { ready, notYet, waiting };
}

/** What the app's worker would do with the job he just started: the app's own handler, on the test's database. The jobs it puts in the list stay there. */
async function work(type) {
  const db = openDatabase(paths.db);
  try {
    let job = null;
    for (let i = 0; i < 100 && !job; i += 1) { job = db.get("SELECT id FROM jobs WHERE type = ? AND status = 'queued'", type) ?? null; if (!job) await sleep(100); }
    assert.ok(job, `${type} was put in the list`);
    db.run("UPDATE jobs SET status = 'running', attempts = 1, updated_at = ? WHERE id = ?", nowIso(), job.id);
    const handlers = createHandlers({ db, secrets: null, getSettings: () => getSettings(db) });
    const result = await handlers[type]({}, { log() {} });
    db.run("UPDATE jobs SET status = 'succeeded', result_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(result), nowIso(), job.id);
    return result;
  } finally { db.close(); }
}

const CARD = (part) => `#ops-card-${part}`;
const KIND = (kind) => `button[data-kind="${kind}"]`;

test('Operations: his scripts, the folder of a week, the links he posted and the Stop of a run, by mouse and keyboard, at 1440 and 390 px', { skip, timeout: 420_000 }, async (t) => {
  const { seed, page, db } = await startKit(t, { prepare });
  const { evalJs: js, wait, send } = page;
  const shoot = async (name, selector = null) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    if (selector) await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start' })`);
    await sleep(250);
    fs.mkdirSync(dir, { recursive: true });
    const image = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  const READY = `document.querySelector('${CARD('scripts')} .ops-line') && document.querySelector('${CARD('week')} .ops-line') && document.querySelector('${CARD('jobs')} .ops-jobs')`;
  /** The details of a row stand under it, one press away. */
  const open = async (part) => { if (await count(page, `[data-fid="open:${part}"][aria-expanded="false"]`)) await answer(page, `[data-fid="open:${part}"]`); await wait(`document.querySelector('[data-fid="open:${part}"]').getAttribute('aria-expanded') === 'true'`); };
  const settled = (part) => wait(`!document.querySelector('${CARD(part)} [aria-busy=true]') && !document.querySelector('.ops-confirm')`);
  const writes = () => page.writes().map(([method, url]) => `${method} ${new URL(url).pathname}`);

  // 1. What he sees first, at both widths: the topics with their days, one button in each row and none of them black, nothing sent.
  for (const width of [390, 1440]) {
    await page.size(width);
    await page.go('#/settings', 'document.querySelector("#set-find-in")');
    await page.go('#/settings/operations?field=scripts', READY); // a link to a row opens the fold it stands in
    await page.guards(width);
    assert.match(await textOf(page, CARD('scripts')), /The next 3 days of your plan, today included, have 2 topics without a video\./);
    for (const [part, kind] of [['scripts', 'scripts-write'], ['week', 'week-make']]) assert.deepEqual([await count(page, `${CARD(part)} ${KIND(kind)}`), await count(page, `${CARD(part)} .btn.k`)], [1, 0], `${part}: one button, an outline`);
    assert.equal(await js(`[...document.querySelectorAll('${CARD('scripts')} .btn, ${CARD('week')} .btn, ${CARD('jobs')} .btn')].filter((b) => b.getBoundingClientRect().height < ${width < 600 ? 44 : 40}).length`), 0, `controls are tall enough at ${width}`);
    await shoot(`operations-first-${width}`, CARD('scripts'));
    await shoot(`operations-week-${width}`, CARD('week'));
    await shoot(`operations-jobs-${width}`, `${CARD('jobs')} .ops-jobs`);
  }
  assert.deepEqual(writes(), [], 'opening sends nothing');

  // 2. The scripts: the number first, Cancel has the focus, Esc closes, and a yes starts one script.
  await click(page, KIND('scripts-write'));
  await wait('document.querySelector(".ops-confirm")');
  assert.match(await textOf(page, '.ops-confirm'), new RegExp(`have 2 topics without a video\\. 1 script is written now: ${seed.waiting || 'none'}`));
  assert.match(await focused(page), /cancel:scripts/);
  await shoot('operations-scripts-question-1440', CARD('scripts'));
  await page.key('Escape', 'Escape', 27);
  await wait('!document.querySelector(".ops-confirm")');
  assert.match(await focused(page), /scripts-write/, 'and the focus is back on the button');
  assert.deepEqual(writes(), []);
  await answer(page, KIND('scripts-write'));
  await wait('document.querySelector(".ops-confirm")');
  await answer(page, '.ops-confirm [data-ops="confirm"]');
  const started = await work('planning.autodraft');
  assert.equal(started.started.length, 1);
  await wait(`document.querySelector('${CARD('scripts')} .ops-msg[data-tone=ok]')`);
  await settled('scripts');
  assert.ok((await textOf(page, CARD('scripts'))).includes(started.started[0]), 'the title that was started');
  assert.deepEqual(writes(), ['POST /api/jobs/run/planning.autodraft']);
  assert.equal(db('SELECT COUNT(*) AS n FROM calendar_slots WHERE title = ? AND content_id IS NOT NULL', started.started[0])[0].n, 1, 'the day of the plan has its video now');
  await shoot('operations-scripts-done-1440', CARD('scripts'));

  // 3. The folder of the week: a question, then the folder itself with its place.
  await answer(page, KIND('week-make'));
  await wait('document.querySelector(".ops-confirm")');
  await shoot('operations-week-question-1440', CARD('week'));
  await answer(page, '.ops-confirm [data-ops="confirm"]');
  const made = await work('export.weekly_bundle');
  await wait(`document.querySelector('${CARD('week')} .ops-msg') && !/working on it now/.test(document.querySelector('${CARD('week')}').innerText)`);
  await settled('week');
  if (/still working on it/.test(await textOf(page, CARD('week')))) await click(page, '[data-ops="look"]'); // the copies took longer than the card looks
  await wait(`document.querySelectorAll('${CARD('week')} .rt-folder').length === 2`);
  assert.match(await textOf(page, CARD('week')), new RegExp(`The folder is made, with ${made.videos} video`));
  await open('week');
  assert.ok((await textOf(page, `${CARD('week')} .rt-path`)).includes(`week_${made.start}`));
  assert.equal(db("SELECT COUNT(*) AS n FROM posts WHERE content_id = ?", seed.ready)[0].n, 0, 'nothing was posted');
  await shoot('operations-week-done-1440', CARD('week'));

  // 4. The links: he fills in the file, chooses it, sees its lines, and one press notes them. A video without his OK is refused by name.
  const file = path.join(paths.data, 'posted_urls.csv');
  fs.writeFileSync(file, ['content_id,title,platform,url', `${seed.ready},The one setting that saves the battery,youtube,https://youtu.be/abcdefghijk`, `${seed.ready},The one setting that saves the battery,instagram,`, `${seed.notYet},A video that has no OK yet,youtube,https://youtu.be/bcdefghijkl`, ''].join('\r\n'));
  const before = writes().length;
  const choose = async () => {
    const { root } = await send('DOM.getDocument', {});
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-ops-pick="links"]' });
    await send('DOM.setFileInputFiles', { nodeId, files: [file] });
    await wait('document.querySelector(".rt-sheet")');
  };
  await choose();
  assert.match(await textOf(page, '.rt-sheet'), /What stands in posted_urls\.csv 2 links, 1 line is empty\./);
  assert.match(await focused(page), /links-head/, 'the lines are read out');
  assert.equal(await count(page, '.rt-sheet a'), 0, 'his links are only text');
  await shoot('operations-links-1440', '.rt-sheet');
  await click(page, '[data-ops="drop-links"]');
  await wait('!document.querySelector(".rt-sheet")');
  assert.equal(writes().length, before, 'nothing was sent');
  await choose();
  await click(page, KIND('links-read'));
  await wait('document.querySelector(\'[data-ops-confirm="links-read"]\')');
  assert.match(await focused(page), /cancel:links/, 'the question starts on Not now');
  await answer(page, '[data-ops="confirm"]');
  await wait(`!document.querySelector(".rt-sheet") && /is noted/.test(document.querySelector('${CARD('links')}').innerText)`);
  await settled('links');
  assert.match(await textOf(page, CARD('links')), /1 link is noted\. 1 line was empty\. 1 line was not taken:\s*Line 4 A video that has no OK yet, YouTube: This video does not have your OK/);
  assert.deepEqual(writes().slice(before), ['POST /api/bundles/posted-urls']);
  assert.deepEqual(db("SELECT platform, state, mode FROM posts WHERE content_id = ?", seed.ready).map((p) => ({ ...p })), [{ platform: 'youtube', state: 'published', mode: 'manual' }]);
  await shoot('operations-links-done-1440', CARD('links'));

  // 5. The Stop: the run itself ends, and its row says so. What cannot be stopped says that.
  await page.size(390);
  await page.go('#/settings/operations?field=jobs', READY);
  assert.match(await textOf(page, CARD('jobs')), /This cannot be stopped\. It ends by itself\./);
  await click(page, KIND('job-stop'));
  await wait('document.querySelector(".ops-confirm")');
  assert.match(await textOf(page, '.ops-confirm'), /The GPU minutes it has used stay used/);
  await shoot('operations-stop-question-390', '.ops-confirm');
  await answer(page, '.ops-confirm [data-ops="confirm"]');
  await settled('jobs');
  await wait('/You stopped this/.test(document.querySelector("#ops-card-jobs").innerText)');
  assert.equal(db("SELECT status FROM ai_clip_runs WHERE id = 'acr_madeup1'")[0].status, 'cancelled', 'the run, not only the job that looks at it');
  assert.equal(await count(page, KIND('job-stop')), 0);
  await shoot('operations-stop-done-390', `${CARD('jobs')} .ops-msg`);
  await page.guards(390);
});
