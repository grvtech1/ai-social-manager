// App v5 "What the app learned" after the last polish: his own questions (press, answer, keep, stop), the folded lines opened, and a
// table he made himself looked at and added. Made-up videos in a scratch database; pictures saved when ASM_SHOTS_DIR is set.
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
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import { openBrowser } from './v5-cdp-page.mjs';
import { click, textOf } from './v5-ui3-browser-kit.mjs';

const skip = !locateBrowser() ? 'no browser installed' : false;
const PRESS = 600; // longer than the press guard's 500 ms
const DAY = 86_400_000;
const READY = 'document.querySelector(".learn-say") && document.querySelector("[data-part=ask] h2") && document.querySelector("[data-part=rules] h2") && document.querySelector("[data-part=tries] h3")';
const COLOURS = ['0xE7C98F', '0x9FC3C9', '0xD9A3A0', '0xB9C99A', '0xC9B48C'];
const TITLES = ['Five free tools for notes', '3 battery settings', 'A shortcut for long emails', 'Your phone can read a bill', '2 ways to find a file', 'Make a timetable fast', 'Clean your inbox today', '7 keys that save time', 'Scan a paper with the camera', 'Stop spam calls', '1 setting for a clear voice', 'Back up your photos', 'Read a QR code safely', '4 free study helpers', 'Rename a hundred photos', 'Read a long page aloud'];

/** 16 videos, 8 a side (fewer is too early to tell): the short ones are watched further through; YouTube views do not go with length, Instagram views do; half go up by day. */
async function seed(db) {
  const settings = settingsFor(db, { production: { durationMaxSeconds: 60 } });
  const base = packageFromIdea(getIdea('agents-explained'), settings);
  for (const [i, title] of TITLES.entries()) {
    const short = i % 2 === 0;
    const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
    const version = addVersion(db, item.id, base, { createdBy: 'test' });
    db.run('UPDATE content_items SET title = ? WHERE id = ?', title, item.id);
    const { renderId } = await fakeRenderAndQc(db, item.id, version.id);
    await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
    const cover = path.join(paths.media, `polish-learned-${i}.jpg`);
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=${COLOURS[i % COLOURS.length]}:size=270x480`, '-vf', 'drawbox=x=30:y=70:w=210:h=26:color=0x16140F:t=fill,drawbox=x=55:y=230:w=160:h=160:color=0xFFFDF6:t=fill', '-frames:v', '1', cover]);
    const scenes = base.scenes.map((s, n) => (n ? s : { ...s, narration: i % 3 === 0 ? 'Is your phone slow? Try this.' : 'This saves you ten minutes.' }));
    const pkg = { ...base, scenes, presenter: { mode: i % 3 ? 'none' : 'camera' }, platforms: { ...base.platforms, youtube: { ...base.platforms.youtube, title } } };
    db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(pkg), version.id);
    db.run('UPDATE renders SET tts_provider = ?, duration_s = ?, cover_path = ? WHERE id = ?', i % 3 ? 'indicf5-clone' : 'upload', short ? 24 + (i % 5) : 48 + (i % 7), cover, renderId);
    const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
    const day = new Date(Date.now() - (i + 5) * DAY).toISOString().slice(0, 10);
    const at = `${day}T${i < 8 ? '06' : '14'}:00:00.000Z`; // 11:30 or 19:30 in India
    for (const [platform, numbers] of [
      ['youtube', { views: 120 + ((i * 37) % 50), averageViewPercentage: short ? 62 + (i % 5) : 34 + (i % 4), averageViewDuration: short ? 14 + (i % 3) : 21 + (i % 3), stayedToWatchPct: 58 + ((i * 7) % 9) }],
      ['instagram', { views: short ? 90 + i * 2 : 300 + i * 4, reels_skip_rate: i % 3 === 0 ? 38 + (i % 6) : 66 + (i % 5) }],
    ]) {
      const id = newId('post');
      db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'published', 'publish', ?, ?, ?, ?, ?)`, id, item.id, platform, approval.version_id, approval.id, `made${platform[0]}${i}`, `https://example.com/made${platform[0]}${i}`, at, at, at);
      for (const [metric, value] of Object.entries(numbers)) {
        db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 72, '72h', 'api')", id, platform, metric, value, new Date(Date.parse(at) + 3 * DAY).toISOString());
      }
    }
  }
  seedPack(db);
  upsertLearning(db, { title: 'Openings with a question keep people', pattern: 'The videos that began with a question were swiped away less.', evidence: [{ key: 'a' }, { key: 'b' }], status: 'supported' });
}

test('What the app learned: a question pressed, kept and stopped; the folded parts; his own table looked at and added', { skip, timeout: 600_000 }, async (t) => {
  ensureDataDirs();
  const first = openDatabase(paths.db);
  try { await seed(first); } finally { first.close(); }
  const { startW32Server } = await import('./v5-w32-server-helper.mjs');
  const server = await startW32Server(t);
  assert.notEqual(new URL(server.base).port, '8787', 'never the live app');
  const db = openDatabase(paths.db);
  t.after(() => { try { db.close(); } catch { /* closed */ } });
  const page = await openBrowser(t, server);
  const shot = async (name, full = true) => {
    const dir = process.env.ASM_SHOTS_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 72, captureBeyondViewport: full });
    fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  const said = (text) => page.wait(`document.querySelector("[data-said]").textContent.includes(${JSON.stringify(text)})`);
  const press = async (selector) => { await sleep(PRESS); await click(page, selector); };
  const stored = () => db.all("SELECT status FROM experiments WHERE variable LIKE 'own%'").map((r) => r.status);
  const small = () => page.evalJs('[...document.querySelectorAll(".learned button, .learned a.btn, .learned summary, .learned select, .learned input")].filter((el) => el.getClientRects().length && el.getBoundingClientRect().height < (innerWidth < 640 ? 44 : 40)).map((el) => el.outerHTML.slice(0, 90))');
  const wide = () => page.evalJs('document.documentElement.scrollWidth > innerWidth');

  for (const width of [1440, 1280, 390]) {
    await page.size(width);
    await page.go('#/learned', READY);
    await page.wait('document.querySelectorAll(".learn-print img").length >= 2');
    await shot(`learned-first-${width}`, false);
    const seen = await page.evalJs(`(() => ({
      prints: [...document.querySelectorAll('.learn-print')].map((el) => el.offsetTop),
      head: document.querySelector('[data-part=rules] h2').getBoundingClientRect().bottom + scrollY,
      black: [...document.querySelectorAll('.learned .btn.k, .learned .btn.y')].filter((el) => !el.closest('details:not([open])')).length,
    }))()`);
    assert.equal(new Set(seen.prints).size, 1, `one row of prints at ${width}`);
    assert.equal(seen.prints.length, width === 390 ? 2 : 5, `prints at ${width}`);
    assert.equal(seen.black, 1, `one black button at ${width}`);
    if (width === 1440) assert.ok(seen.head <= 900, `the head of the rules is in the first view: ${seen.head}`);
    if (width === 390) assert.ok(seen.head <= 1688, `the rules come within two phone screens: ${seen.head}`);
    await shot(`learned-${width}`);
    await press('[data-act="ask"][data-id="length"]');
    await page.wait('!!document.querySelector(".ask-slip")');
    await page.evalJs('document.querySelector("[data-part=ask]").scrollIntoView()');
    await shot(`learned-ask-${width}`, false);
    assert.equal(await wide(), false, `no sideways scroll at ${width}`);
    assert.deepEqual(await small(), []);
  }
  assert.deepEqual(page.writes(), [], 'looking writes nothing');

  // A question by keyboard: the answer, keep, stop.
  await page.size(1440);
  await page.go('#/learned', READY);
  await press('[data-act="ask"][data-id="opening"]');
  await page.wait('!!document.querySelector(".ask-slip")');
  assert.match(await textOf(page, '.ask-slip'), /Swiped away in the first 3 seconds/);
  assert.match(await textOf(page, '.ask-slip'), /Stayed to watch, typical video/);
  assert.match(await textOf(page, '.ask-slip'), /First line asks a question/);
  assert.equal(await page.evalJs('document.activeElement.dataset.id'), 'opening', 'the focus stays on the question');
  await press('[data-act="ask"][data-id="length"]');
  const lengths = await textOf(page, '.ask-slip');
  assert.match(lengths, /Longer videos always lose a larger share, so this counts views\./);
  assert.match(lengths, /watched \d+ s on average/);
  assert.match(lengths, /Too early to tell: the two sides are not clearly apart yet\./, 'YouTube: the views do not go with the length');
  assert.match(lengths, /\d+ s or longer is ahead so far/, 'Instagram: the longer ones are seen more');
  await press('[data-act="ask-keep"]');
  await said('Kept.');
  await page.wait('!!document.querySelector("[data-act=ask-stop]")');
  assert.deepEqual(stored(), ['running']);
  await press('[data-line="tries"] > summary');
  assert.match(await textOf(page, '[data-part=tries]'), /Shorter or longer\?/);
  await page.evalJs('document.querySelector("[data-part=ask]").scrollIntoView()');
  await shot('learned-kept-1440', false);
  await press('[data-act="ask-stop"]');
  await said('Stopped watching.');
  await page.wait('!!document.querySelector("[data-act=ask-keep]")');
  assert.deepEqual(stored(), ['stopped']);

  // Every folded part opened.
  for (const name of ['why', 'speak', 'diary', 'judges', 'steer', 'outside']) await press(`[data-line="${name}"] > summary`);
  await page.wait('!!document.querySelector("[data-judges-body] h3")');
  await shot('learned-open-1440');

  // His own table: chosen kind, the help, a look that writes nothing, the add.
  const readings = () => db.get('SELECT COUNT(*) AS n FROM metric_observations').n;
  for (const width of [1440, 390]) {
    await page.size(width);
    await page.go('#/learned/bring', READY);
    await page.wait('document.querySelector("[data-line=bring]").open');
    await page.evalJs('(() => { const s = document.querySelector(\'[data-form="bring"] select\'); s.value = "table"; s.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await page.evalJs('document.querySelector("[data-line=bring]").scrollIntoView()');
    await shot(`learned-table-help-${width}`, false);
  }
  await page.size(1440);
  const file = path.join(paths.data, 'my-table.csv');
  const today = new Date().toLocaleDateString('en-CA'); // a day after today is refused
  fs.writeFileSync(file, `platform,post,metric,value,as_of\ninstagram,https://example.com/madei0,likes,12,${today}\nyoutube,https://example.com/madey1,likes,4,${today}\ninstagram,https://example.com/nobody,views,3,${today}\ninstagram,https://example.com/madei2,views,1,200,${today}\n`);
  await page.go('#/learned/bring', READY);
  await page.wait('document.querySelector("[data-line=bring]").open');
  const had = readings();
  const { root } = await page.send('DOM.getDocument', {});
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-form="bring"] input[type="file"]' });
  await page.send('DOM.setFileInputFiles', { files: [file], nodeId });
  await page.wait('!!document.querySelector("[data-look] .learn-slip")');
  assert.equal(readings(), had, 'the look writes nothing');
  assert.match(await textOf(page, '[data-look]'), /New numbers: 2\. Posts they belong to: 2\./);
  assert.match(await textOf(page, '[data-look]'), /Line 4: No video posted from the app on Instagram has this link\./);
  assert.match(await textOf(page, '[data-look]'), /Line 5: This line has more cells/);
  await page.evalJs('document.querySelector("[data-look]").scrollIntoView()');
  await shot('learned-table-look-1440', false);
  await press('[data-act="bring-add"]');
  await said('Added 2 numbers.');
  assert.equal(readings(), had + 2);
});
