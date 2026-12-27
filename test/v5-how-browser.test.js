// "How it looks" (?ui=3, #/how/<video>) in a real browser with made-up videos (flat shapes drawn by ffmpeg, no person): the
// drawing follows each choice, one press makes one version and one render job, a planned post is not cancelled without a yes,
// an approved video says why, and the phone width has no sideways scroll. ASM_SHOTS_DIR saves pictures of the window.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, sleep, skip as noBrowser, startKit } from './v5-ui3-browser-kit.mjs';
import { planVideo } from './plan-hold-helpers.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { applyPresenter, setBroll } from '../src/content/presenter.js';
import { paths } from '../src/config.js';
import { nowIso } from '../src/core/util.js';

const skip = noBrowser || (!locateFfmpeg() ? 'no ffmpeg' : false);

/** A made-up "recording": a wall, a round head and two shoulders, all flat shapes. */
async function madeClip() {
  const file = path.join(paths.uploads, 'how', 'made-up-clip.mp4');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0xCBB994:s=360x640:r=10:d=3', '-vf',
    'drawbox=x=120:y=170:w=120:h=150:color=0x8A5A3B:t=fill,drawbox=x=60:y=330:w=240:h=310:color=0x2F6B8F:t=fill,drawbox=x=20:y=40:w=70:h=90:color=0xF2D65C:t=fill',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  return file;
}

function makeVideo(db, title, clipFile) {
  const v = planVideo({ db });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', title, v.id);
  const lines = v.pkg().scenes.map((s) => s.id);
  const clip = `ast_cam_${v.id}`;
  const stock = `ast_stock_${v.id}`;
  for (const [id, kind, name] of [[clip, 'presenter_video', 'made-up-recording.mp4'], [stock, 'stock_video', 'made-up-stock.mp4']]) {
    db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, content_id, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owned', ?, ?)", id, kind, clipFile, name, v.id, nowIso());
  }
  const withCard = setBroll(setBroll(v.pkg(), lines[1], { kind: 'motion', motion: { type: 'big', value: '18 July' } }), lines[2], { kind: 'stock', assetId: stock });
  addVersion(db, v.id, applyPresenter(withCard, { mode: 'camera', assetId: clip, focusY: 0.4, background: 'original', look: 'original' }), { createdBy: 'test' });
  return { id: v.id, lines };
}

/** His OK and a YouTube post still planned, after another platform failed for good: the state does not say there is an OK. */
function planAPost(db, contentId) {
  const version = currentVersion(db, contentId);
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_how', ?, ?, 'h', 'approved', 'owner', ?)", contentId, version.id, nowIso());
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('pst_how', ?, 'youtube', ?, 'apr_how', 'scheduled', 'api', ?, ?)", contentId, version.id, nowIso(), nowIso());
  db.run("UPDATE content_items SET state = 'failed', approved_version_id = ? WHERE id = ?", version.id, contentId);
}

async function prepare(db) {
  const clip = await madeClip();
  const videos = { main: makeVideo(db, 'Library laptops', clip), approved: makeVideo(db, 'Library laptops: video approved', clip), planned: makeVideo(db, 'Library laptops: post planned', clip) };
  planAPost(db, videos.planned.id);
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", videos.approved.id);
  return { videos };
}

const q = JSON.stringify;
// the whole choice (its label): the radio itself is a dot of one pixel that lies in the middle of it, so a press there is a press on the choice
const option = (name, value) => `label.hw-opt:has(input[name="${name}"][value="${value}"])`;

test('how it looks: the drawing follows each choice and one press saves them all', { skip, timeout: 600_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  const { page } = kit;
  const { videos } = kit.seed;
  const versions = () => kit.db('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', videos.main.id)[0].n;
  const renders = () => kit.db("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'")[0].n;
  const latest = () => JSON.parse(kit.db('SELECT package_json FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', videos.main.id)[0].package_json);
  const open = (id) => page.go(`#/how/${id}?from=plan`, "!!document.querySelector('.hw-head h2') && !!document.querySelector('.vt')?.textContent");
  const sees = (js) => page.wait(`!!(${js})`);
  const says = (words) => sees(`document.querySelector('.hw-say')?.textContent.includes(${q(words)})`);
  const sentence = () => page.evalJs("document.querySelector('.hw-board figcaption p')?.textContent ?? ''");
  const sideways = () => page.evalJs('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  /** What he sees without scrolling: the window only, as a JPG. */
  const picture = async (name) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    fs.mkdirSync(process.env.ASM_SHOTS_DIR, { recursive: true });
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  await page.size(1440);

  await t.test('opening only reads; his picture is in the drawing and nothing is to press', async () => {
    const before = versions();
    await open(videos.main.id);
    await sees("document.querySelector('.hs-frame image')");
    assert.match(await sentence(), /Line 2: You on top, the card below\./);
    await says('Nothing changed yet.');
    assert.match(await page.evalJs("document.querySelector('.hw-s-mode').textContent"), /File: made-up-recording[.]mp4/);
    assert.equal(await page.evalJs("document.querySelector('[data-act=\"use\"]')"), null, 'nothing changed: no grey button');
    assert.equal(versions(), before);
    await picture('open-1440');
  });

  await t.test('each choice is in the drawing at once', async () => {
    await click(page, option('cardStyle', 'neo'));
    await sees("document.querySelector('.hs-frame .hs-part.hs-c-neo')");
    await click(page, option('splitOrder', 'clipTop'));
    await sees("document.querySelector('.hw-board figcaption p').textContent.includes('The card on top, you below.')");
    await click(page, option(`line:${videos.main.lines[1]}`, 'full'));
    await sees("!document.querySelector('.hs-frame image')");
    assert.match(await sentence(), /Your face is hidden there\./);
    await says('This makes one new version and makes the video again.');
    await picture('full-card-1440');
    await click(page, option('look', 'depth'));
    await sees("document.querySelector('.hs-frame image.hs-soft')");
    await click(page, option('background', 'studio'));
    await sees("document.querySelector('.hs-frame .hs-wall') && !document.querySelector('input[name=\"look\"]')");
    await picture('studio-1440');
  });

  await t.test('"Nobody" says before the press what happens to his voice; undo puts the video back', async () => {
    await click(page, option('mode', 'none'));
    await says("The app's voice will speak the words, not you.");
    await sleep(600);
    await click(page, '[data-act="reset"]');
    await says('Nothing changed yet.');
    assert.equal(await sideways(), 0);
  });

  await t.test('one press: one new version, one render job', async () => {
    const before = [versions(), renders()];
    await click(page, option('cardStyle', 'pink'));
    await click(page, option('splitOrder', 'clipTop'));
    await click(page, option('coldOpen', 'off'));
    await says('This makes one new version');
    await sleep(600);
    await click(page, '[data-act="use"]');
    await says('The video is being made again.');
    assert.deepEqual([versions(), renders()], [before[0] + 1, before[1] + 1]);
    const pkg = latest();
    assert.deepEqual([pkg.cardStyle, pkg.presenter.splitOrder, pkg.coldOpen], ['pink', 'clipTop', null]);
    await picture('saved-1440');
  });

  await t.test('a planned post is not cancelled without a yes', async () => {
    const post = () => kit.db("SELECT state FROM posts WHERE id = 'pst_how'")[0].state;
    await open(videos.planned.id);
    await click(page, option('cardStyle', 'pink'));
    await says('Your OK on this video ends and the waiting posts are cancelled.');
    await sleep(600);
    await click(page, '[data-act="use"]');
    await sees("document.querySelector('.hw-ask button.y')");
    assert.equal(post(), 'scheduled');
    await picture('ask-1440');
    await click(page, '[data-act="anyway"]');
    await says('The video is being made again.');
    assert.equal(post(), 'cancelled');
  });

  await t.test('an approved video says to take the OK back, with the way to Check', async () => {
    await open(videos.approved.id);
    await sees("document.querySelector('.hw-wide')");
    assert.match(await page.evalJs("document.querySelector('.hw-wide').textContent"), /Take the OK back on Check first\./);
    assert.equal(await page.evalJs("document.querySelector('.hw-wide a').getAttribute('href')"), `#/review/${videos.approved.id}`);
    assert.equal(await page.evalJs("document.querySelector('.hw-desk').offsetParent"), null);
  });

  await t.test('1280 x 720: the whole drawing and its sentence are above the press, and the drawing has its edge', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await open(videos.main.id);
    await sees("document.querySelector('.hs-frame image')");
    const seen = await page.evalJs("(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(); const f = box('.hs-frame'); return { foot: box('.hw-board figcaption').bottom, press: box('.hw-press').top, shape: f.width / f.height, edge: getComputedStyle(document.querySelector('.hs-frame')).outlineStyle }; })()");
    assert.ok(seen.foot <= seen.press, `the sentence ends at ${Math.round(seen.foot)} px, the press begins at ${Math.round(seen.press)} px`);
    assert.ok(Math.abs(seen.shape - 9 / 16) < 0.01, `the drawing has the shape of the video (${seen.shape.toFixed(3)})`);
    assert.equal(seen.edge, 'solid');
    await picture('open-1280');
  });

  await t.test('390: no sideways scroll, the drawing stays in sight, the press is at the foot', async () => {
    await page.size(390, 844);
    await open(videos.main.id);
    await sees("document.querySelector('.hs-frame image')");
    await picture('open-390');
    assert.equal(await sideways(), 0);
    const seen = await page.evalJs("(() => { const box = (s, n = 0) => document.querySelectorAll(s)[n].getBoundingClientRect(); return { second: box('.hw-strip', 1).bottom, press: box('.hw-press').top, tall: box('.hs-frame').height }; })()");
    assert.ok(seen.second <= seen.press, `the first two choices are in sight at once (${Math.round(seen.second)} px, the press begins at ${Math.round(seen.press)} px)`);
    assert.ok(seen.tall >= 130, `the drawing can still be read (${Math.round(seen.tall)} px)`);
    await click(page, option('cardStyle', 'blue'));
    await says('This makes one new version');
    assert.equal(await sideways(), 0);
    const board = await page.evalJs("document.querySelector('.hw-board').getBoundingClientRect().bottom");
    const foot = await page.evalJs("document.querySelector('.hw-press').getBoundingClientRect().top");
    assert.ok(foot - board > 250, `room to choose between the drawing and the press (${Math.round(foot - board)} px)`);
    const print = await page.evalJs(`(() => { const s = getComputedStyle(document.querySelector('input[name="cardStyle"][value="blue"] + svg')); return [s.width, s.borderStyle, s.transform !== 'none']; })()`);
    assert.deepEqual(print, ['60px', 'solid', true], 'a card style is a small print, and the chosen one stands out');
    await picture('choosing-390');
  });
});
