// Parcel H1 in a real browser at 1440 and 390: "Play it" at a check (measured on the player's own clock), what a video claims, a new cover on a
// live post, and a wide copy that is really made. Made-up videos, pages and posts; the cover's request is answered inside the browser, so
// nothing leaves it. Pictures are saved as JPG only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { paths } from '../src/config.js';
import { packageHash } from '../src/content/store.js';
import { renderEditorDelivery } from '../src/content/editor-delivery.js';
import { claimNext, complete } from '../src/jobs/queue.js';
import { probeMp4 } from '../src/media/ffmpeg.js';
import { svgToPngAsync } from '../src/media/slides.js';
import { startKit, skip, click, answer, intercept, okJson, focused, textOf, count, rectOf, sleep } from './v5-ui3-browser-kit.mjs';
import { seedPostVideo, COVER_RUN } from './v5-post-seed.mjs';
import { drawnClip, speaker, card, screen } from './v5-seen-browser-data.mjs';

const CLIP_S = 32;
const PLACE = 10.5; // where the made-up check says that a word is cut off
const saved = (id, publisher, excerpt, note = null) => ({ id, publisher, excerpt, note, url: `https://example.com/${id}` });
const PAGES = [
  saved('h1-report', 'Example report', 'On July 18, during a test, the tool sent a tip to a website. More than 23,000 shops use the tool.'),
  saved('h1-prices', 'Example prices', 'The price went from ₹1,000 to ₹1,500 this year. The basic plan does not cost ₹900 any more.'),
  saved('h1-shop', 'Example shop', '', 'blocked by the site'),
];
const CLAIMS = [
  ['confirmed_fact', 'h1-report', '18 July ko is tool ne ek website ko tip bheji'],
  ['vendor_claim', 'h1-report', '23,000 dukaan ise use karti hain, pichhle saal se 40% zyada'],
  ['confirmed_fact', 'h1-prices', 'Basic plan ₹900 ka hai'],
  ['prediction', 'h1-shop', 'Agle mahine naya plan ₹2,000 ka hoga'],
  ['advice', null, 'Pehle ek chhote kaam par try karo'],
];
const CHECKS = [
  { id: 'critic.word_ends', status: 'warn', label: 'x', detail: `Speech stops dead at ${PLACE.toFixed(2)} s (120 ms of speech, then silence).` },
  { id: 'critic.static_stretch', status: 'warn', label: 'x', detail: 'longest static stretch 6.20 s (16.10 s to 22.30 s).' },
  { id: 'motion.still_run', status: 'warn', label: 'x', detail: 'The longest frozen stretch is 4.2 s (wanted: 3 s or less).' },
  { id: 'later.new_check', status: 'manual', label: 'x', detail: 'Look at the picture at 26.00 s.' },
];

/** The review video says five things, with three saved pages; its report holds sentences that name places. */
function checkVideo(db, id, clip) {
  for (const p of PAGES) {
    db.run("INSERT INTO evidence (id, url, publisher, title, excerpt, retrieved_at, status, last_checked_at, check_note) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)",
      p.id, p.url, p.publisher, `${p.publisher}, the page`, p.excerpt, '2026-12-10T06:00:00.000Z', '2026-12-12T06:00:00.000Z', p.note);
  }
  const row = db.get('SELECT v.id, v.package_json FROM content_versions v JOIN content_items c ON c.current_version_id = v.id WHERE c.id = ?', id);
  const old = JSON.parse(row.package_json);
  const next = {
    ...old,
    sources: PAGES.map((p) => ({ ...(old.sources?.[0] ?? {}), id: p.id, title: `${p.publisher}, the page`, publisher: p.publisher, url: p.url, evidenceId: p.id })),
    claims: CLAIMS.map(([type, page, text], i) => ({ id: `c${i + 1}`, type, text, sourceIds: page ? [page] : [] })),
  };
  db.run('UPDATE content_versions SET package_json = ?, content_hash = ? WHERE id = ?', JSON.stringify(next), packageHash(next), row.id);
  db.run('UPDATE renders SET dir = ?, video_path = ?, video_sha256 = ?, duration_s = ? WHERE content_id = ?', path.dirname(clip.file), clip.file, clip.sha, CLIP_S, id);
  const qc = db.get('SELECT id, checks_json FROM qc_reports WHERE content_id = ?', id);
  db.run('UPDATE qc_reports SET checks_json = ? WHERE id = ?', JSON.stringify([...JSON.parse(qc.checks_json), ...CHECKS]), qc.id);
}

/** A posted video: YouTube, Facebook and Instagram are out, two covers were made, the first one is chosen. */
async function postedVideo(db) {
  const id = await seedPostVideo(db);
  const clip = await drawnClip(id, [speaker(['Ek kaam', 'khud ho jayega'], '#CFE3D2', '#AF1F1B'), screen('Settings', '#EAE1CD'), card('2 minute', 'ka kaam', '#FFEFB8'), screen('Settings', '#EAE1CD')]);
  const render = db.get('SELECT * FROM renders WHERE content_id = ?', id);
  const covers = path.join(render.dir, 'covers', COVER_RUN);
  fs.writeFileSync(path.join(covers, 'cover-1A-pro.png'), await svgToPngAsync(speaker(['Ek kaam', 'khud ho jayega'], '#CFE3D2', '#AF1F1B')));
  fs.writeFileSync(path.join(covers, 'cover-1B-blast.png'), await svgToPngAsync(card('2 minute', 'ka kaam', '#DCE8F2', '#12688F')));
  const srt = path.join(render.dir, 'captions.srt');
  const vtt = path.join(render.dir, 'captions.vtt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\nEk kaam khud ho jayega\n');
  fs.writeFileSync(vtt, 'WEBVTT\n\n00:00.000 --> 00:02.000\nEk kaam khud ho jayega\n');
  db.run('UPDATE renders SET video_path = ?, video_sha256 = ?, duration_s = ?, srt_path = ?, vtt_path = ? WHERE id = ?', clip.file, clip.sha, CLIP_S, srt, vtt, render.id);
  const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ?', id);
  const at = '2026-12-20T12:00:00.000Z';
  for (const [platform, session] of [['youtube', { thumbnail: 'set', coverId: '1B' }], ['facebook', { cover: 'set', coverId: '1B' }], ['instagram', {}]]) {
    db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, upload_session_json, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'published', 'publish_approved', ?, ?, ?, ?, ?)",
      `pst-h1-${platform}`, id, platform, approval.version_id, approval.id, `made-up-${platform}`, JSON.stringify(session), at, at, at);
  }
  db.run("UPDATE content_items SET state = 'published' WHERE id = ?", id);
  return id;
}

/** Presses a "Play it" button with the mouse and answers what the player did: where it started, where and when it stopped. */
async function played(page, player, button) {
  await page.evalJs(`(() => { const v = document.querySelector(${JSON.stringify(player)}); window.__done?.abort(); window.__done = new AbortController(); window.__log = [];
    for (const n of ['playing', 'pause']) v.addEventListener(n, () => window.__log.push({ n, at: v.currentTime, ms: performance.now() }), { signal: window.__done.signal }); })()`);
  await click(page, button);
  await page.wait('window.__log.some((e) => e.n === "pause")', 15_000);
  await sleep(400); // it stays stopped
  const log = await page.evalJs('window.__log');
  const end = await page.evalJs(`(() => { const v = document.querySelector(${JSON.stringify(player)}); return { paused: v.paused, at: v.currentTime }; })()`);
  const [start] = log.filter((e) => e.n === 'playing');
  const stop = log.at(-1);
  return { from: start.at, to: end.at, paused: end.paused, seconds: (stop.ms - start.ms) / 1000, stops: log.filter((e) => e.n === 'pause').length };
}

test('Check and Post: play a place, read the claims, a new cover, a wide copy', { skip, timeout: 400_000 }, async (t) => {
  const { seed, page, db } = await startKit(t, {
    prepare: async (database, s) => {
      database.run("UPDATE posts SET state = 'cancelled'"); // the seed's own rows are not part of this
      return { me: s.review.camera.open, live: await postedVideo(database) };
    },
  });
  const { me, live } = seed;
  const clip = await drawnClip(me, [speaker(['Band karo ye', 'setting'], '#E7D9B8', '#12688F'), screen('Battery', '#EAE1CD'), card('3 ghante', 'har hafte bach sakte', '#DCE8F2'), screen('Apps', '#D3EFD9')]);
  const write = openDatabase(paths.db);
  try { checkVideo(write, me, clip); } finally { write.close(); }
  /** The whole page; { see } = the screen as he has it, with that element in the middle; { only } = just that element. */
  const jpg = async (name, { see = '', only = '' } = {}) => {
    if (!process.env.ASM_SHOTS_DIR) return;
    await page.evalJs(see ? `document.querySelector(${JSON.stringify(see)}).scrollIntoView({ block: 'center' })` : 'window.scrollTo(0, 0)');
    await sleep(350);
    const r = only ? await rectOf(page, only) : null;
    const clip = r ? { clip: { x: Math.max(0, r.x - 14), y: r.y - 14, width: r.w + 28, height: r.h + 28, scale: 1 } } : {};
    const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: !see, ...clip });
    fs.writeFileSync(path.join(process.env.ASM_SHOTS_DIR, `${name}.jpg`), Buffer.from(image.data, 'base64'));
  };
  const starts = (p, place) => {
    t.diagnostic(`${JSON.stringify(p)} for the place ${place}`);
    assert.ok(Math.abs(p.from - (place - 0.5)) < 0.15, `starts half a second before ${place}: ${p.from}`);
    assert.ok(p.to - (place - 0.5) >= 1.95 && p.to - (place - 0.5) < 2.4, `stops after two seconds of the video: ${p.to}`);
    assert.ok(p.seconds > 1.6 && p.seconds < 3.2, `about two seconds by the clock: ${p.seconds}`);
    assert.deepEqual([p.paused, p.stops], [true, 1]);
  };
  const row = (id) => `.rv-list [data-check="${id}"]`;
  const openCheck = async (width) => {
    await page.size(width);
    await page.go(`#/review/${me}`, `document.querySelector('${row('critic.word_ends')} [data-play]') !== null && document.querySelector('#rv-slot-0 [data-go]') !== null`);
    await page.wait('document.querySelector(".review-video").readyState >= 1');
  };

  for (const width of [1440, 390]) {
    await t.test(`Check at ${width}: a place plays its two seconds`, async () => {
      await openCheck(width);
      await page.guards(width);
      assert.equal(await count(page, `${row('critic.static_stretch')} [data-play]`), 1, 'a stretch is played from its start');
      assert.equal(await count(page, `${row('motion.still_run')} [data-play]`), 0, 'a length is not a place');
      assert.equal(await count(page, '#rv-slot-0 .ap-played [data-play="26"]'), 1, 'the Approve box has one at a check this app does not know');
      const size = await rectOf(page, `${row('critic.word_ends')} [data-play]`);
      assert.ok(size.h >= 44, `44 px high: ${size.h}`);
      starts(await played(page, '.review-video', `${row('critic.word_ends')} [data-play]`), PLACE);
      assert.equal(await focused(page), `button[data-play=${PLACE}]`, 'the same press plays it again');
      starts(await played(page, '.review-video', `${row('critic.word_ends')} [data-play]`), PLACE);
      const ticks = await count(page, '#rv-slot-0 input:checked');
      starts(await played(page, '.review-video', '#rv-slot-0 .ap-played [data-play="26"]'), 26);
      assert.equal(await count(page, '#rv-slot-0 input:checked'), ticks, 'playing ticks nothing');
      await jpg(`check-play-${width}`, { see: row('critic.static_stretch') });
    });
    await t.test(`Check at ${width}: what it claims`, async () => {
      assert.equal(page.calls.filter(([, url]) => url.endsWith(`/api/content/${me}/storyboard`)).length, width === 1440 ? 0 : 1, 'not read before he opens it');
      await click(page, '.rv-claims summary');
      await page.wait('document.querySelectorAll("[data-claim]").length === 5');
      const texts = await page.evalJs('[...document.querySelectorAll("[data-claim]")].map((e) => [e.dataset.claim, e.querySelector(".cl-word > span").textContent])');
      assert.deepEqual(texts, [['c2', 'One number is missing'], ['c3', 'Look yourself'], ['c4', 'Not checked'], ['c1', 'Found on the page'], ['c5', 'Needs no proof']]);
      assert.match(await textOf(page, '[data-claim="c1"]'), /On July 18, during a test, the tool sent a tip to a website\./);
      assert.equal(await page.evalJs('document.querySelector(\'[data-claim="c1"] a\').href'), 'https://example.com/h1-report');
      assert.equal(await count(page, '.rv-claims :is(input, button)'), 0, 'for reading only');
      await page.guards(width);
      await jpg(`check-claims-${width}`, { only: '.rv-claims' });
    });
  }
  await t.test('a video file that is gone: no "Play it" that does nothing', async () => {
    await page.evalJs('document.querySelector(".review-video").dispatchEvent(new Event("error"))');
    assert.equal(await page.evalJs('[...document.querySelectorAll(".rv-plays")].filter((e) => e.getClientRects().length).length'), 0);
  });
  await t.test('the Approve box on Post plays the preview, which loads nothing before that', async () => {
    // Post draws that box only for a video whose OK ended.
    const db2 = openDatabase(paths.db);
    try {
      const row = db2.get('SELECT c.current_version_id AS v, r.id AS r FROM content_items c JOIN renders r ON r.content_id = c.id WHERE c.id = ?', me);
      db2.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at, revoked_at, revoked_reason) VALUES ('apr-ended', ?, ?, ?, 'made-up', 'made-up', 'approved', 'fixture', ?, ?, 'superseded by v9')",
        me, row.v, row.r, '2026-12-10T06:00:00.000Z', '2026-12-11T06:00:00.000Z');
    } finally { db2.close(); }
    await page.size(1440);
    await page.go(`#/post/${me}`, 'document.querySelector(".ap-played [data-play]") !== null');
    starts(await played(page, '#p-preview video', '.ap-played [data-play="26"]'), 26);
  });
  assert.deepEqual(page.writes(), [], 'playing and reading send nothing');

  const covers = () => page.writes().filter(([, url]) => /\/api\/posts\/[^/]+\/cover$/.test(url));
  const lists = () => page.calls.filter(([, url]) => url.endsWith('/api/posts')).length;
  const openPost = async (width) => { await page.size(width); await page.go(`#/post/${live}`, 'document.querySelector(\'[data-live="open"]\') !== null'); };
  const YOUTUBE = '[data-live="open"][data-post="pst-h1-youtube"]';
  const PICTURE = 'document.querySelector(".live-pic")?.complete && document.querySelector(".live-pic").naturalWidth > 0';

  await t.test('Post: a new cover on the live YouTube post, one press after the question', async () => {
    const net = await intercept(page, '*/api/posts/*/cover', () => 'hold');
    await openPost(1440);
    assert.equal(lists(), 0, 'no picture is read before he asks');
    assert.match(await textOf(page, '#p-states'), /Instagram lets you change the cover only in its own app\./, 'small print in the Instagram row');
    assert.deepEqual(await page.evalJs('[...document.querySelectorAll("#p-live [data-post]")].map((e) => e.dataset.post)'), ['pst-h1-youtube', 'pst-h1-facebook'], 'in the order of "Your posts"');
    await jpg('post-live-1440');
    await click(page, YOUTUBE);
    await page.wait(PICTURE);
    assert.equal(lists(), 1);
    assert.equal(await focused(page), 'button[data-live=no]');
    assert.match(await textOf(page, '.live-ask'), /Put this cover on YouTube\?[\s\S]*Everyone on YouTube sees it at once\./);
    await page.guards(1440);
    await jpg('post-cover-question-1440');
    assert.deepEqual(covers(), []);
    await answer(page, '[data-live="go"]');
    await page.wait('document.querySelector(\'[data-live="go"]\')?.getAttribute("aria-busy") === "true"');
    await click(page, '[data-live="go"]').catch(() => {});
    await sleep(300);
    assert.equal(net.held.length, 1, 'one request, held inside the browser');
    await net.release(okJson({ postId: 'pst-h1-youtube', platform: 'youtube', cover: { run: COVER_RUN, id: '1A', look: 'pro' } }));
    await page.wait('document.querySelector("#p-live-say").textContent === "The new cover is on YouTube."');
    assert.deepEqual(covers().map(([method, url, body]) => [method, new URL(url).pathname, JSON.parse(body)]), [['POST', '/api/posts/pst-h1-youtube/cover', { cover: `${COVER_RUN}/1A` }]]);
    assert.equal(db("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'post.cover'")[0].n, 0, 'the server never saw it');
    await net.off();
  });
  await t.test('Post at 390: another cover first; everything is posted, so there is no question about a held post', async () => {
    await openPost(390);
    await click(page, YOUTUBE);
    await page.wait(PICTURE);
    await page.guards(390);
    await jpg('post-cover-question-390', { see: '.live-ask' });
    await answer(page, '[data-live="pick"]');
    await page.wait('document.activeElement?.classList.contains("cv")');
    await click(page, '.cv[data-id="1B"]');
    await page.wait('/The live post still has its old one/.test(document.querySelector("#p-live-say").textContent)');
    assert.equal(await focused(page), 'button[data-live=open][data-post=pst-h1-youtube]');
    assert.equal(db('SELECT cover_choice_json AS c FROM renders WHERE content_id = ?', live).map((r) => JSON.parse(r.c).id)[0], '1B');
    await jpg('post-cover-chosen-390', { see: '#p-live' });
    await sleep(600);
    await click(page, YOUTUBE);
    await page.wait('/cover-1B/.test(document.querySelector(".live-pic")?.src ?? "")');
    assert.match(await textOf(page, '.live-ask'), /It may be the cover that is there now/);
    await page.key('Escape', 'Escape', 27);
    assert.equal(await count(page, '.live-ask'), 0);
    assert.equal(covers().length, 1, 'nothing more was sent');
  });
  await t.test('Post: a wide copy is made, then it can be downloaded with its captions', async () => {
    await openPost(1440);
    await click(page, '#p-shapes summary');
    await page.wait('document.querySelectorAll("[data-shape]").length === 2');
    await click(page, '[data-shape="16:9"]');
    await page.wait('/Waiting for its turn/.test(document.querySelector("#p-shapes").textContent)');
    await page.guards(1440);
    await jpg('post-shapes-1440', { only: '#p-shapes' });
    const worker = openDatabase(paths.db);
    let made;
    try {
      const job = claimNext(worker, 'test', 120_000, new Date(), { types: ['editor.delivery'] });
      made = await renderEditorDelivery({ db: worker, ...(job.payload ?? JSON.parse(job.payload_json)) });
      complete(worker, job.id, made);
    } finally { worker.close(); }
    await page.wait('document.querySelectorAll(".shape-files a").length === 3', 12_000);
    assert.equal(await textOf(page, '#p-shapes-say'), 'Wide copy: ready to download.');
    const links = await page.evalJs('Promise.all([...document.querySelectorAll(".shape-files a")].map(async (a) => { const r = await fetch(a.href); return [a.textContent, a.download, r.status, (await r.arrayBuffer()).byteLength > 20]; }))');
    assert.deepEqual(links.map(([text, , status, full]) => [text, status, full]), [['Video', 200, true], ['Captions (SRT)', 200, true], ['Captions (VTT)', 200, true]]);
    assert.match(links[0][1], / wide\.mp4$/);
    const file = path.join(paths.exports, live, made.deliveryId, 'delivery.mp4');
    const stream = (await probeMp4(file)).streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([stream.width, stream.height], [1920, 1080]);
    await jpg('post-shapes-ready-1440');
    await page.size(390);
    await sleep(300);
    await page.guards(390);
    await jpg('post-shapes-ready-390', { only: '#p-shapes' });
    assert.equal(db("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state <> 'published'", live)[0].n, 0, 'a copy is no post');
  });
});
