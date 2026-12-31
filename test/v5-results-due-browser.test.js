// Results (ui=3) in a real browser: the numbers that are due, where viewers left and the weekly report. A throw-away server with made-up
// data; the platform is never asked: the account, the collect press and its job are answered at the browser's network layer.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { startKit, skip, click, intercept, okJson, textOf, count, rectOf, type, focused } from './v5-ui3-browser-kit.mjs';
import { getSettings } from '../src/core/settings.js';
import { weeklyReport } from '../src/analytics/learning.js';

const HOUR = 3_600_000;
const TITLES = ['How an AI agent plans a task', 'Why your prompt gets long answers', 'One free tool for clean notes', 'What a token really is',
  'Turn a rough idea into a list', 'The setting that saves battery', 'Three ways to check a fact', 'A shortcut for long emails',
  'Small model or big model', 'Read a chart in ten seconds', 'Make a backup that works', 'Stop copy paste mistakes', 'What changed in search this week'];
const WATCH = { youtube: 'averageViewPercentage', instagram: 'ig_reels_avg_watch_time', facebook: 'fb_reels_avg_watch_time' };
const CURVE = [1.12, 0.96, 0.82, 0.79, 0.77, 0.55, 0.53, 0.52, 0.5, 0.49, 0.47, 0.46, 0.38, 0.37, 0.36, 0.35, 0.34, 0.33, 0.31, 0.28, 0.22];

/** Three posts keep waiting for their 7 day numbers; the newest YouTube video gets a line, where its views came from, and a timeline. */
function prepare(db) {
  const now = Date.now();
  db.all('SELECT id FROM content_items ORDER BY rowid').forEach((row, i) => db.run('UPDATE content_items SET title = ? WHERE id = ?', TITLES[i % TITLES.length], row.id));
  const posts = db.all("SELECT id, platform, content_id, version_id, published_at FROM posts WHERE state = 'published' AND published_at IS NOT NULL ORDER BY published_at");
  const add = (p, metric, value, age, label, raw = null) => db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    p.id, p.platform, metric, value, new Date(Date.parse(p.published_at) + age * HOUR).toISOString(), age, label, 'fixture', raw);
  const waiting = [];
  for (const platform of ['youtube', 'instagram', 'facebook']) {
    waiting.push(posts.find((p) => p.platform === platform && !waiting.some((w) => w.content_id === p.content_id)));
  }
  // Facebook answers 0 before it has counted the watch time: the weekly report must not rank that.
  const watched = { youtube: 70, instagram: 3000, facebook: 0 };
  for (const p of posts) {
    if ((now - Date.parse(p.published_at)) / HOUR < 168 || waiting.includes(p)) continue;
    add(p, 'views', 400, 168, '168h');
    add(p, WATCH[p.platform], watched[p.platform], 168, '168h');
    add(p, WATCH[p.platform], watched[p.platform], 72, '72h');
  }
  const [shown, bare] = posts.filter((p) => p.platform === 'youtube').reverse();
  add(shown, 'retention_curve', CURVE.length, 72, '72h', JSON.stringify(CURVE.map((r, i) => ({ ratio: i / (CURVE.length - 1), audienceWatchRatio: r }))));
  for (const [place, views] of [['SHORTS_FEED', 1460], ['SEARCH', 420], ['WATCH', 160], ['BROWSE', 60]]) add(shown, `traffic_${place}`, views, 72, '72h');
  const scenes = JSON.parse(db.get('SELECT package_json FROM content_versions WHERE id = ?', shown.version_id).package_json).scenes;
  const starts = [0, 10, 24, 33];
  db.run('UPDATE renders SET duration_s = 40, timings_json = ? WHERE version_id = ?',
    JSON.stringify({ scenes: starts.map((start, i) => ({ sceneId: scenes[i]?.id ?? `s${i}`, start, end: starts[i + 1] ?? 40 })) }), shown.version_id);
  weeklyReport(db, getSettings(db), new Date(now - 7 * 24 * HOUR));
  weeklyReport(db, getSettings(db), new Date(now));
  return { waiting: waiting.map((p) => p.id), shown: shown.content_id, bare: bare.content_id };
}

const said = (page) => textOf(page, '#res-due [data-said]');
const slipTitle = '#res-due-title';
const field = (name) => `#res-due [name="${name}"]`;
const rowButton = (contentId) => `.res-where-btn[data-where="${contentId}"]`;

test('Results: numbers due, where viewers left and the weekly report, in a real browser', { skip, timeout: 420_000 }, async (t) => {
  const { page, shot, seed, db } = await startKit(t, { prepare });
  const net = await intercept(page, '*/api/*', (request) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/accounts') return okJson({ youtube: { status: 'connected' }, instagram: { status: 'disconnected' }, facebook: { status: 'disconnected' } });
    if (/^\/api\/posts\/[^/]+\/collect$/.test(path)) return okJson({ id: 'job_fake' });
    if (path === '/api/jobs/job_fake') return okJson({ job: { id: 'job_fake', status: 'succeeded', result: { metrics: 5 } } });
    return null;
  });
  t.after(() => net.off().catch(() => {}));
  const posted = () => page.writes().map(([method, url, body]) => [method, new URL(url).pathname, body && JSON.parse(body)]);
  const open = async (ready = '#res-due .res-due') => {
    await page.go('#/results', `!!document.querySelector('${ready}') && !!document.querySelector('#res-report .res-page')`);
    // Polish round (27 Dec): the form is one line until he asks, and the later parts are folded.
    await page.evalJs('document.querySelectorAll(".res-fold").forEach((d) => { d.open = true; })');
    if (await count(page, '[data-due-open]')) await click(page, '[data-due-open]');
  };

  await t.test('1440: the slip is on top, its one main button is in sight without scrolling', async () => {
    await page.size(1440);
    await open();
    assert.equal(await textOf(page, slipTitle), '3 posts wait for their numbers');
    assert.equal(await count(page, '.res-due-prints button'), 2);
    assert.match(await textOf(page, '.res-due-sheet'), /numbers after 7 days/);
    const save = await rectOf(page, '.res-due-sheet form button[type="submit"]');
    assert.ok(save.y + save.h <= 900, `Save is in sight (${Math.round(save.y + save.h)} px)`);
    assert.equal(await count(page, '[data-due-unsaved]:not([hidden])'), 0, 'nothing typed: no "not saved" line');
    await page.guards(1440);
    await shot('due-open-1440');
  });

  await t.test('a wrong box is refused with words and nothing is sent', async () => {
    await click(page, field('views'));
    await type(page, '1.2K');
    await page.key('Tab', 'Tab', 9);
    assert.equal(await focused(page), 'input', 'Tab goes to the next box');
    await click(page, '.res-due-sheet form button[type="submit"]');
    await page.wait("!!document.querySelector('#res-due .res-err')");
    assert.match(await textOf(page, '.res-due-sheet'), /Views: type the full number/);
    assert.deepEqual(posted(), []);
    await shot('due-refused-1440');
  });

  await t.test('leaving Results and coming back keeps what he typed and says it is not saved', async () => {
    await page.go('#/videos', "!document.querySelector('#res-due')");
    await open();
    assert.equal(await page.evalJs(`document.querySelector('${field('views')}').value`), '1.2K');
    assert.match(await textOf(page, '[data-due-unsaved]:not([hidden])'), /^Typed at \d\d:\d\d\. Not saved yet\.$/);
    await shot('due-unsaved-1440');
  });

  await t.test('typed with Indian grouping, Enter saves; the answer says what changed and the next post opens', async () => {
    const first = await textOf(page, '.res-due-what b');
    const platform = await textOf(page, '.res-due-what .res-name');
    const watch = await count(page, field('averageViewPercentage')) ? 'averageViewPercentage' : 'avgWatchSeconds';
    await page.evalJs(`document.querySelector('${field('views')}').select()`);
    await click(page, field('views'));
    await page.evalJs(`document.querySelector('${field('views')}').select()`);
    await type(page, '1,20,000');
    await click(page, field(watch));
    await type(page, '64');
    await page.key('Enter', 'Enter', 13);
    await page.wait(`document.querySelector('${slipTitle}')?.textContent === '2 posts wait for their numbers'`);
    // The 7 day check-in of an older post: the line also says how late the numbers were read.
    assert.match(await said(page), new RegExp(`^Saved 2 numbers for “${first}” on ${platform}\\. Read \\d+ days after posting\\.$`));
    assert.equal(posted().length, 1);
    assert.equal(posted()[0][2].values.views, 120000);
    assert.deepEqual(db("SELECT value FROM metric_observations WHERE source = 'manual_form' AND metric = 'views'").map((r) => r.value), [120000]);
    assert.equal(await focused(page), 'input', 'the first box of the next post has the focus');
    await shot('due-saved-1440');
  });

  await t.test('ask YouTube: one press, then the answer in words', async () => {
    if (!(await count(page, '[data-due-ask]'))) {
      for (const id of seed.waiting) {
        if (await count(page, `[data-due-pick="${id}"]`)) await click(page, `[data-due-pick="${id}"]`);
        if (await count(page, '[data-due-ask]')) break;
      }
    }
    const before = posted().length;
    if (await count(page, '[data-due-ask]')) {
      await click(page, '[data-due-ask]');
      await page.wait("/sent 5 numbers/.test(document.querySelector('#res-due [data-said]').textContent)");
      assert.equal(posted().length, before + 1);
    }
  });

  await t.test('where viewers left: the line, three moments in words, the sources; close gives the button back', async () => {
    await click(page, rowButton(seed.shown));
    await page.wait("!!document.querySelector('.res-where .res-curve')");
    assert.equal(await count(page, '.res-moments li'), 3);
    assert.equal(await count(page, '.res-mark'), 3);
    const words = await textOf(page, '.res-where');
    assert.match(words, /What happened then:/);
    assert.match(words, /Shorts feed[\s\S]*70 of 100 views/);
    const plot = await rectOf(page, '.res-plot');
    assert.ok(plot.w > 500 && plot.h > 180, `the line has room (${plot.w} x ${plot.h})`);
    await page.guards(1440);
    await shot('where-line-1440');
    await click(page, '[data-where-close]');
    assert.equal(await count(page, '.res-where'), 0);
    await click(page, rowButton(seed.bare));
    await page.wait("!!document.querySelector('.res-where-none')");
    assert.match(await textOf(page, '.res-where-none'), /No line yet/);
    await shot('where-none-1440');
    await click(page, '[data-where-close]');
  });

  await t.test('the weekly report reads as a page; another week opens on a press', async () => {
    const title = await textOf(page, '.res-page h3');
    assert.match(title, /^Week of /);
    assert.match(await textOf(page, '.res-page'), /What appears to be working[\s\S]*Three recommended actions/);
    assert.match(await textOf(page, '.res-page'), /Too early to tell which series holds people better/, 'every series was watched the same');
    assert.doesNotMatch(await textOf(page, '.res-page'), /On Facebook|0\.0%|Highest median|youtube ·/);
    assert.doesNotMatch(await textOf(page, '.res-report'), /[—–]|\*\*/);
    await shot('report-1440');
    await click(page, '.res-weeks button');
    await page.wait(`document.querySelector('.res-page h3').textContent !== ${JSON.stringify(title)}`);
    await page.guards(1440);
  });

  await t.test('390: stacked boxes with the number keyboard, 44 px targets, no sideways scroll', async () => {
    await page.size(390);
    await open();
    const boxes = await page.evalJs(`[...document.querySelectorAll('.res-due-sheet .res-due-row input')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), h: r.height, mode: e.inputMode }; })`);
    assert.ok(boxes.length >= 5);
    assert.equal(new Set(boxes.map((b) => b.x)).size, 1, 'one under the other');
    assert.ok(boxes.every((b) => b.h >= 44 && ['numeric', 'decimal'].includes(b.mode)), JSON.stringify(boxes));
    await page.guards(390);
    await shot('due-open-390');
    await click(page, rowButton(seed.shown));
    await page.wait("!!document.querySelector('.res-where .res-curve')");
    const small = await page.evalJs(`[...document.querySelectorAll('#res-due button, #res-due input, #res-due a, #res-due summary, .res-where button, .res-where-btn, #res-report button, #res-report a, #res-report summary')]
      .filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 43.5).map((e) => e.outerHTML.slice(0, 80))`);
    assert.deepEqual(small, [], 'every target is 44 px high');
    await page.guards(390);
    await shot('where-report-390');
  });

  await t.test('nothing due: the slip is not there at all', async () => {
    await net.off();
    for (const id of seed.waiting) {
      for (const metric of ['views', 'averageViewPercentage', 'ig_reels_avg_watch_time', 'fb_reels_avg_watch_time']) {
        db("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) SELECT id, platform, ?, 1, ?, 168, '168h', 'fixture' FROM posts WHERE id = ? RETURNING id", metric, new Date().toISOString(), id);
      }
    }
    await page.size(1440);
    await open('#res-report');
    await page.wait("!!document.querySelector('#res-all-title')");
    assert.equal(await count(page, '.res-due'), 0);
    assert.equal(await said(page), '');
    await shot('due-none-1440');
  });
});
