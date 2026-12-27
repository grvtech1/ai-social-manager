// Settings > Backups and repairs in a real browser, on made-up data only (a scratch database, a test server without a worker, answers made here, never the live
// app): nothing running, two jobs that run and one that did not finish, one row opened, and the same on a phone, at 1440, 1280 and 390 px. Nothing is started.
// Screenshots (JPG) are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { answer, click, count, focused, okJson, skip, sleep, startKit, textOf } from './v5-ui3-browser-kit.mjs';
import { freshState, standIn } from './v5-ops-fixtures.mjs';

const MINUTE = 60_000;
const ago = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
const job = (id, type, status, minutes, more = {}) => ({
  id, type, status, attempts: 1, max_attempts: 3, last_error: null, result: null, about: null,
  run_after: ago(minutes), created_at: ago(minutes), started_at: status === 'queued' ? null : ago(minutes), updated_at: ago(minutes), ...more,
});
const about = (contentId, title) => ({ about: { contentId, title } });
const OVER = [
  job('job_done1', 'planning.autodraft', 'succeeded', 26 * 60),
  job('job_done2', 'export.weekly_bundle', 'succeeded', 50 * 60),
  job('job_done3', 'content.render', 'succeeded', 28 * 60, about('cnt_c', 'The one setting that saves the battery')),
];
const BUSY = [
  job('job_run1', 'content.render', 'running', 12, about('cnt_a', 'Three free AI tools for your notes')),
  job('job_run2', 'content.storyboard', 'running', 3, about('cnt_b', 'What an AI agent does in a day')),
  job('job_wait1', 'content.render', 'queued', 2, about('cnt_b', 'What an AI agent does in a day')),
  job('job_fail1', 'content.render', 'failed', 95, { attempts: 3, last_error: 'HTTP 429 too many requests', ...about('cnt_d', 'Search your own photos with words') }),
];
const WELL = [{ source: 'disk', label: 'Disk', status: 'green', detail: '120.0 GB free' }, { source: 'youtube', label: 'YouTube', status: 'green', detail: 'Signed in' }];
const quiet = () => freshState({ jobs: OVER, health: WELL });
const busy = () => freshState({ jobs: [...BUSY, ...OVER], health: WELL });
const broken = () => freshState({ jobs: OVER });

test('Backups and repairs: what the app is doing, one row for each thing he can start, and its details under it', { skip, timeout: 420_000 }, async (t) => {
  const { page, shot } = await startKit(t);
  const { evalJs: js, wait, send } = page;
  let app = standIn({ state: quiet() });
  // The kit's intercept answers in the same moment; the made-up app answers a moment later, so this test waits for it.
  const pass = (requestId) => send('Fetch.continueRequest', { requestId }).catch(() => {});
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  t.after(page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const at = new URL(request.url);
    if (request.method !== 'GET' || at.pathname === '/api/settings') return pass(requestId); // the page around these sheets needs all of the real settings
    try {
      const { status, json } = okJson(await app.request('GET', `${at.pathname}${at.search}`));
      await send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(json)).toString('base64') });
    } catch { await pass(requestId); } // not one of its addresses: the test server answers
    return undefined;
  }));

  const shoot = async (name, { whole = false } = {}) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    if (whole) { await shot(`${name}-whole`); return; }
    await sleep(300);
    fs.mkdirSync(dir, { recursive: true });
    const image = await send('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  /** Words that are wider than the box they stand in. */
  const cut = () => js('[...document.querySelectorAll("#set-p-operations button, #set-p-operations a, #set-p-operations h3, #set-p-operations h4, #set-p-operations p")].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map((e) => e.textContent.slice(0, 60))');
  const low = (px) => js(`[...document.querySelectorAll('#set-p-operations button, #set-p-operations .btn, #set-p-operations summary')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height < ${px}; }).map((e) => e.textContent.slice(0, 40))`);
  const open = async (state) => {
    app = standIn({ state });
    await page.go('#/settings', 'document.querySelector("#set-find-in")'); // a fresh look at the section, whatever stood there before
    await page.go('#/settings/operations', 'document.querySelector("#ops-card-jobs .ops-jobs, #ops-card-jobs .ops-fold") && document.querySelector("#ops-card-scripts .ops-line") && document.querySelector("#ops-card-backups .ops-line")');
    await js('document.activeElement?.blur?.(); scrollTo(0, 0)');
  };

  for (const width of [1440, 1280, 390]) {
    const phone = width < 600;
    await t.test(`nothing is running, ${width}`, async () => {
      await page.size(width);
      await open(quiet());
      assert.match(await textOf(page, '.ops-headline'), /^Everything works\. The last backup was made \d+\s\w+, /, 'one sentence on how things are');
      assert.match(await textOf(page, '.ops-work'), /^Nothing is running and nothing/);
      assert.deepEqual(await js('[...document.querySelectorAll("#set-p-operations h4")].filter((e) => e.checkVisibility()).length'), 0, 'the long lists are folded');
      assert.equal(await js('[...document.querySelectorAll(".ops-more > summary .set-hint")].filter((e) => e.checkVisibility()).length'), 2, 'each says what is inside');
      assert.equal(await count(page, '#set-p-operations .btn.k'), 0, 'nothing here has to be pressed');
      assert.doesNotMatch(await textOf(page, '#set-p-operations'), /posted_urls\.csv/, 'names of files stand in the details only');
      assert.deepEqual(await cut(), []);
      assert.deepEqual(await low(phone ? 44 : 24), []);
      await page.guards(width);
      await shoot(`ops-quiet-${width}`);
      await shoot(`ops-quiet-${width}`, { whole: true });
    });

    await t.test(`two run, one waits and one did not finish, ${width}`, async () => {
      await open(busy());
      assert.match(await textOf(page, '.ops-headline'), /^1\spiece of work did not finish\.$/);
      assert.match(await textOf(page, '.ops-work'), /^2 run now\. 1 waits\.$/);
      assert.deepEqual(await js('[...document.querySelectorAll("#ops-card-jobs .ops-job")].filter((e) => e.offsetParent).slice(0, 4).map((e) => e.dataset.phase)'), ['failed', 'running', 'running', 'queued']);
      assert.ok(await count(page, '#set-p-operations .btn.k') <= 1, 'at most one black button: the way on for what did not finish');
      assert.deepEqual(await cut(), []);
      assert.deepEqual(await low(phone ? 44 : 24), []);
      await page.guards(width);
      await shoot(`ops-busy-${width}`);
      await shoot(`ops-busy-${width}`, { whole: true });
    });

    await t.test(`one row is opened, and something is broken, ${width}`, async () => {
      await open(broken());
      assert.match(await textOf(page, '.ops-headline'), /^Gemini has no key yet\.$/);
      assert.equal(await js('[...document.querySelectorAll(".ops-needs > .ops-card")].map((e) => e.dataset.part).join()'), 'health', 'the row that needs him came up out of its fold');
      assert.equal(await js('document.querySelector("#ops-h-health").checkVisibility()'), true);
      await shoot(`ops-needs-${width}`);
      await click(page, '#ops-s-start > summary');
      assert.equal(await js('document.querySelector("#ops-h-backups").checkVisibility()'), true);
      const fold = '[data-fid="open:backups"]';
      await answer(page, fold);
      await wait(`document.querySelector('${fold}').getAttribute('aria-expanded') === 'true'`);
      assert.match(await focused(page), /open:backups/, 'the focus stays on what he pressed');
      assert.equal(await js('document.querySelector("#ops-b-backups").offsetParent !== null'), true);
      await js('document.querySelector("#ops-card-backups").scrollIntoView({ block: "start" })');
      await shoot(`ops-row-${width}`);
      assert.deepEqual(await cut(), []);
      assert.deepEqual(await low(phone ? 44 : 24), []);
      await page.guards(width);
      await page.key('Enter', 'Enter', 13);
      await wait(`document.querySelector('${fold}').getAttribute('aria-expanded') === 'false'`);
    });
  }

  await t.test('every row opens; a picture of the page with all of them; and a reader who wants to know more finds the files there', async () => {
    for (const width of [1440, 390]) {
      await page.size(width);
      await open(broken());
      await js('for (const d of document.querySelectorAll(".ops-more")) d.open = true');
      for (const fid of await js('[...document.querySelectorAll("[data-ops=open]")].map((b) => b.dataset.fid)')) await answer(page, `[data-fid="${fid}"]`);
      assert.equal(await count(page, '[data-ops="open"][aria-expanded="false"]'), 0);
      assert.deepEqual(await cut(), []);
      await page.guards(width);
      await shoot(`ops-all-open-${width}`, { whole: true });
    }
  });

  await t.test('a link from another screen lands open on its row', async () => {
    for (const [width, part] of [[1440, 'cloud'], [390, 'run'], [390, 'backups']]) {
      await page.size(width);
      await page.go('#/settings', 'document.querySelector("#set-find-in")');
      await page.go(`#/settings/operations?field=${part}`, `document.querySelector('#ops-card-${part}') && !document.querySelector('#ops-card-${part}').hidden && document.querySelector('#ops-card-${part}').checkVisibility()`);
      await wait(`document.activeElement?.id === 'ops-card-${part}'`);
      assert.equal(await count(page, '.ops-more[open]'), 1, 'only the fold of that row');
    }
  });

  await t.test('320 px: nothing runs out of the page', async () => {
    await page.size(320);
    await open(busy());
    await page.guards(320);
    assert.deepEqual(await cut(), []);
    await click(page, '[data-ops="look"]');
    await wait('document.querySelector(".ops-headline")');
  });
  assert.deepEqual(page.writes(), [], 'looking sends nothing');
});
