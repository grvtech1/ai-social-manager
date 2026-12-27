// App v5 "What the app learned" in a real browser, on made-up videos in a scratch database (never the live app): the answer for the next
// video, a rule turned on and off, a test stopped and started, an outside post followed and dropped, an export file looked at and added
// once, and the page with no posts, two posts and sixty. Real presses; pictures are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { locateBrowser } from '../src/media/cdp.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId } from '../src/core/util.js';
import { upsertLearning } from '../src/analytics/learning.js';
import { seedPack } from '../src/learning/rules.js';
import { loadSettings } from '../src/core/settings.js';
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import { openBrowser } from './v5-cdp-page.mjs';
import { answer, click, count, rewrite, textOf } from './v5-ui3-browser-kit.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const PRESS = 600; // longer than the press guard's 500 ms
const DAY = 86_400_000;
const daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString();
const READY = 'document.querySelector(".learn-say") && document.querySelector("[data-part=tries] h3") && document.querySelector("[data-part=rules] h3") && document.querySelector("[data-part=ask] h2") && document.querySelector("[data-part=outside] .learn-note")';
const FOLD = (name) => `[data-line="${name}"] > summary`;
const SAID = '[data-said]';

/** Made-up videos: what they are called, who spoke, their cover colour and their numbers. */
const VIDEOS = [
  { title: 'Five free tools for your notes', mode: 'none', tts: 'indicf5-clone', ago: 12, colour: '0xE7C98F', ig: { views: 140, reels_skip_rate: 74, ig_reels_avg_watch_time: 6000 }, yt: { views: 90, stayedToWatchPct: 38 } },
  { title: 'Your phone can read a bill', mode: 'none', tts: 'indicf5-clone', ago: 9, colour: '0x9FC3C9', ig: { views: 88, reels_skip_rate: 69, ig_reels_avg_watch_time: 7000 }, yt: { views: 61 } },
  { title: 'One setting that saves battery', mode: 'camera', tts: 'upload', ago: 7, colour: '0xD9A3A0', ig: { views: 310, reels_skip_rate: 41, ig_reels_avg_watch_time: 21000 }, yt: { views: 205, stayedToWatchPct: 71 } },
  { title: 'A shortcut for long emails', mode: 'none', tts: 'indicf5-clone', ago: 5, colour: '0xB9C99A', ig: { views: 97, reels_skip_rate: 66, ig_reels_avg_watch_time: 5000 }, yt: { views: 44, stayedToWatchPct: 46 } },
  { title: 'Make a timetable in a minute', mode: 'camera', tts: 'upload', ago: 3, colour: '0xC9B48C', ig: { views: 120, reels_skip_rate: 52, ig_reels_avg_watch_time: 6000 }, yt: { views: 77 } },
];

async function seed(db) {
  const settings = settingsFor(db, { production: { durationMaxSeconds: 60 } });
  const ids = [];
  for (const [i, v] of VIDEOS.entries()) {
    const item = createContentItem(db, { title: v.title, series: 'ai-in-30', pillar: 'tutorial' });
    const pkg = packageFromIdea(getIdea('agents-explained'), settings);
    const version = addVersion(db, item.id, pkg, { createdBy: 'test' });
    db.run('UPDATE content_items SET title = ? WHERE id = ?', v.title, item.id);
    const { renderId } = await fakeRenderAndQc(db, item.id, version.id);
    await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
    const cover = path.join(paths.media, `learned-cover-${i}.jpg`);
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=${v.colour}:size=270x480`, '-vf', 'drawbox=x=30:y=70:w=210:h=26:color=0x16140F:t=fill,drawbox=x=30:y=112:w=150:h=26:color=0x16140F:t=fill,drawbox=x=55:y=230:w=160:h=160:color=0xFFFDF6:t=fill', '-frames:v', '1', cover]);
    db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, presenter: { ...(pkg.presenter ?? {}), mode: v.mode } }), version.id);
    db.run('UPDATE renders SET tts_provider = ?, duration_s = 40, cover_path = ? WHERE id = ?', v.tts, cover, renderId);
    const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
    for (const [platform, numbers] of [['instagram', v.ig], ['youtube', v.yt]]) {
      const id = newId('post');
      const at = daysAgo(v.ago);
      const remote = platform === 'youtube' ? `vid000000${i}a` : `ig${i}`;
      db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'published', 'publish', ?, ?, ?, ?, ?)`, id, item.id, platform, approval.version_id, approval.id, remote, `https://example.com/${remote}`, at, at, at);
      for (const [metric, value] of Object.entries(numbers)) {
        db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 24, '24h', 'api')", id, platform, metric, value, daysAgo(Math.max(1, v.ago - 2)));
      }
    }
    ids.push(item.id);
  }
  seedPack(db);
  upsertLearning(db, { title: 'Openings with a question lose people', pattern: 'Three of the last five videos that began with a question were left early.', evidence: [{ key: 'a' }, { key: 'b' }], status: 'supported' });
  upsertLearning(db, { title: 'Evening posts may do better', pattern: 'Two posts after 6 pm had more views. Too few to say.', status: 'hypothesis' });
  return ids;
}

async function shooter(page) {
  return async (name) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 72, captureBeyondViewport: true });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
}

/** Sixty (or two, or no) made-up videos, as /api/analytics/why-views would answer. */
function manyVideos(n) {
  const keys = ['middle', 'middle', 'opening', 'mixed', 'good', 'early'];
  const videos = Array.from({ length: n }, (_, i) => ({
    contentId: `c${i}`, title: `Made-up video number ${i + 1}`, publishedAt: daysAgo(i + 2), durationS: 40, speaker: i % 3 === 0 ? 'face' : 'ai',
    platforms: { instagram: { postId: `none${i}`, at: daysAgo(1), watchAt: daysAgo((i % 9) + 1), views: 50 + i, skip: 40 + (i % 40), share: 0.2 } },
    verdict: { key: n === 2 ? 'opening' : keys[i % keys.length], text: '' },
  }));
  const kind = (k) => { const of = videos.filter((v) => v.speaker === k).length; return { kind: k, videos: of, early: of < 3, igSkip: 55, igAvgS: 9, ytViews: null, igViews: 80 }; };
  return { videos, median: {}, bySpeaker: n ? [kind('face'), kind('ai')] : [], speakers: {}, rules: { minGroup: 3 } };
}

test('What the app learned: the answer, the presses that write, the file looked at before it is added, and the page with 0, 2 and 60 videos', { skip, timeout: 600_000 }, async (t) => {
  ensureDataDirs();
  const first = openDatabase(paths.db);
  try { await seed(first); } finally { first.close(); }
  const readings = () => db.get('SELECT COUNT(*) AS n FROM metric_observations').n;
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787', 'never the live app');
  const db = openDatabase(paths.db);
  t.after(() => { try { db.close(); } catch { /* closed */ } });
  const page = await openBrowser(t, server);
  const shot = await shooter(page);
  const said = (text) => page.wait(`document.querySelector(${JSON.stringify(SAID)}).textContent.includes(${JSON.stringify(text)})`);
  const press = async (selector) => { await sleep(PRESS); await click(page, selector); };
  const small = () => page.evalJs('[...document.querySelectorAll(".learned button, .learned a.btn, .learned summary, .learned a.tlink, .learned select, .learned input")].filter((el) => el.getClientRects().length && el.getBoundingClientRect().height < (innerWidth < 640 ? 44 : 40)).map((el) => el.outerHTML.slice(0, 90))');

  // 1. Opening only reads; the answer is in sight without scrolling.
  await page.size(1440);
  await page.go('#/learned', READY);
  await page.wait('document.querySelectorAll(".learn-print img").length >= 2');
  assert.match(await textOf(page, '.learn-say'), /3 of your 5 videos with numbers lost people in the first seconds\./);
  assert.match(await textOf(page, '[data-part=lead]'), /The oldest of these numbers was read \d+ days ago/);
  assert.equal(await page.evalJs('document.querySelector("[data-part=lead] .btn").getBoundingClientRect().bottom < innerHeight'), true, 'the main button is in the first screen');
  assert.equal(await page.evalJs('document.title'), 'What the app learned · AI PopUp');
  await shot('learned-first-view-1440');
  const [card, head, high] = await page.evalJs('[document.querySelector("[data-part=lead]").getBoundingClientRect().bottom, document.querySelector("[data-part=rules] h2").getBoundingClientRect().bottom, innerHeight]');
  assert.ok(card < high && head < high, `first view: the first card ends at ${card}, the head of the rules at ${head}, of ${high}`);
  assert.equal(await page.evalJs('[...document.querySelectorAll(".learned .btn.k, .learned .btn.y")].filter((b) => b.getClientRects().length && b.getBoundingClientRect().top < innerHeight).length'), 1, 'one black button in the first view');
  assert.match(await textOf(page, '[data-line=why] > summary'), /most in the first seconds/);
  assert.match(await textOf(page, '[data-line=tries] > summary'), /\d running/);
  await page.guards(1440);
  assert.deepEqual(page.writes(), [], 'looking writes nothing');
  assert.deepEqual(await small(), []);
  await shot('learned-1440');

  // 2. A rule that changes a setting says both values, changes it on the press, and puts it back.
  const longest = () => loadSettings(db).settings.production.durationMaxSeconds;
  const before = longest();
  assert.match(await textOf(page, '[data-part=rules]'), new RegExp(`changes the setting "Longest video, in seconds" from ${before} to 88\\.`));
  await press('[data-act="rule-on"][data-id="length.max_88"]');
  await said('Turned on.');
  await shot('learned-rule-on-1440');
  await page.wait('!!document.querySelector(\'[data-act="rule-off"][data-id="length.max_88"]\')');
  assert.equal(longest(), 88);
  await press('[data-part=rules] [data-fold="on"] > summary');
  await press('[data-act="rule-off"][data-id="length.max_88"]');
  await said('Turned off.');
  assert.equal(longest(), before);

  // 3. Stop a test; it says it stays stopped, and Start again starts it.
  const running = () => db.get("SELECT COUNT(*) AS n FROM experiments WHERE status = 'stopped'").n;
  await press(FOLD('tries'));
  await press('[data-act="try-stop"]');
  await said('Stopped.');
  await page.wait('!!document.querySelector("[data-act=try-start]")');
  assert.equal(running(), 1);
  await press('[data-act="try-start"]');
  await said('Started again.');
  assert.equal(running(), 0);

  // 4. A post made outside the app: the day is asked for; followed, numbers typed, then dropped after one question.
  await press(FOLD('outside'));
  await page.evalJs('document.querySelector(\'[data-form="follow"] [name="url"]\').value = "https://www.instagram.com/reel/MadeUp123/"; document.querySelector(\'[data-form="follow"] [name="platform"]\').value = "instagram"');
  await press('[data-form="follow"] button[type="submit"]');
  await page.wait('document.querySelector("[data-problem]").textContent.includes("day")');
  await page.evalJs(`document.querySelector('[data-form="follow"] [name="day"]').value = ${JSON.stringify(daysAgo(6).slice(0, 10))}; document.querySelector('[data-form="follow"] [name="title"]').value = "A post from my phone"`);
  await press('[data-form="follow"] button[type="submit"]');
  await said('Now following this post.');
  await page.wait('!!document.querySelector("[data-link]")');
  await press('[data-link] details summary');
  await page.evalJs('document.querySelector(\'[data-form="numbers"] [name="views"]\').value = "230"; document.querySelector(\'[data-form="numbers"] [name="skipRate"]\').value = "58"');
  await press('[data-form="numbers"] button[type="submit"]');
  await said('Saved 2 numbers.');
  await page.wait('document.querySelector("[data-link]").innerText.includes("Views: 230, read less than a day ago")');
  await shot('learned-outside-1440');
  await press('[data-act="stop-ask"]');
  assert.equal(await page.evalJs('document.activeElement.dataset.act'), 'stop-no', 'the question starts on the safe answer');
  await sleep(PRESS);
  await answer(page, '[data-act="stop-yes"]');
  await said('No longer followed.');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM tracked_links').n, 0);

  // 5. An export file: a look that writes nothing, one press that adds, and the same file again has nothing new.
  const file = path.join(paths.data, 'studio-export.csv');
  fs.writeFileSync(file, 'Content,Video title,Views,Likes,Impressions\nTotal,,900,20,100\nvid0000000a,Five free tools,120,9,50\nvid0000002a,One setting,260,14,50\nnotmineAAAA,Someone else,5,0,1\n');
  const choose = async () => {
    const { root } = await page.send('DOM.getDocument', {});
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-form="bring"] input[type="file"]' });
    await page.send('DOM.setFileInputFiles', { files: [file], nodeId });
    await page.wait('!!document.querySelector("[data-look] .learn-slip")');
  };
  const had = readings();
  await press(FOLD('bring'));
  await choose();
  assert.equal(readings(), had, 'the look writes nothing');
  assert.match(await textOf(page, '[data-look]'), /New numbers: 4\. Posts they belong to: 2\./);
  assert.match(await textOf(page, '[data-look]'), /not posts made by this app \(a totals row counts too\): 2\./);
  await shot('learned-bring-1440');
  await press('[data-act="bring-add"]');
  await said('Added 4 numbers.');
  assert.equal(readings(), had + 4);
  await choose();
  assert.match(await textOf(page, '[data-look]'), /Nothing new to add/);
  assert.equal(await count(page, '[data-act="bring-add"]'), 0);
  await press('[data-act="bring-cancel"]');

  // 6. "How you judge" reads when opened, and says "you".
  assert.equal(page.calls.filter(([, url]) => url.includes('how-he-judges')).length, 0);
  await press(FOLD('judges'));
  await page.wait('document.querySelector("[data-judges-body] h3") !== null');
  assert.doesNotMatch(await textOf(page, '[data-judges-body]'), /\bHis\b|[A-Z]:\\/);

  // 7. A phone.
  await page.size(390);
  await page.go('#/learned', READY);
  await page.wait('document.querySelectorAll(".learn-print img").length >= 2');
  await page.guards(390);
  assert.deepEqual(await small(), []);
  await shot('learned-390');

  // 8. No posts, two, sixty: only the numbers' answer is made up, everything else is the server's.
  for (const n of [0, 2, 60]) {
    const made = await rewrite(page, '*/api/analytics/why-views*', () => manyVideos(n));
    for (const width of [1440, 390]) {
      await page.size(width);
      await page.go('#/learned', READY);
      await page.guards(width);
      await shot(`learned-${n}-videos-${width}`);
    }
    const words = await textOf(page, '.learn-say');
    if (n === 0) assert.match(words, /No video has been posted from the app yet/);
    if (n === 2) assert.match(words, /2 of your videos have watching numbers\. 3 are needed, so 1 more\./);
    if (n === 60) assert.match(words, /20 of your 50 videos with numbers were watched less than a quarter through\./);
    await made.off();
  }

  // An address with a part's name opens that part.
  await page.go('#/learned/outside', READY);
  await page.wait('document.querySelector("[data-line=outside]").open && document.activeElement === document.querySelector("[data-part=outside]")');

  // 9. The way in: one link at the end of Results.
  await page.size(1440);
  await page.go('#/results', 'document.querySelector(\'a[href="#/learned"]\') !== null');
  await click(page, 'a[href="#/learned"]');
  await page.wait(READY);
  assert.deepEqual(page.writes().filter(([, url]) => !/\/api\/(learning\/rules|experiments|tracked-links|analytics\/import-native)/.test(url)), [], 'only the presses made wrote');
});
