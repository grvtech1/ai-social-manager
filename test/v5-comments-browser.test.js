// v5 Comments in a real browser on a throw-away server with invented people: the real buttons and keys at 1440, 1280, 390 and 320 px.
// Every call that could reach a platform (send, fetch, draft, DM check) is answered at the browser's network layer, so nothing leaves.
// Run: node --import ./test/env.mjs --test --test-concurrency=1 test/v5-comments-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths, ROOT } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { enqueue } from '../src/jobs/queue.js';
import { startKit, click, type, intercept, okJson, textOf, count, sleep, skip } from './v5-ui3-browser-kit.mjs';

const HOUR = 3_600_000;
const LONG = 'I tried this on my old phone and it took a long time to open, then the screen stayed white for a while. '.repeat(5);
const PEOPLE = [
  // id, video, platform, author, text, category, status, hours ago, extra
  ['cm_wrong', 0, 'youtube', 'Meera S', 'You said this tool is free. It asked me to pay after three days, so that part is wrong.', 'correction', 'new', 2],
  ['cm_how', 1, 'instagram', 'Ravi Teja', 'Does this work on an old Android phone with 3 GB memory?', 'question', 'drafted', 3, { draft: 'Yes, it works on 3 GB phones. Close other apps first and it stays quick.' }],
  ['cm_hindi', 1, 'youtube', 'सुनीता', 'क्या यह बिना इंटरनेट के भी चलता है?', 'question', 'new', 5],
  ['cm_check', 0, 'youtube', 'Imran', 'Which app did you use to record the screen?', 'question', 'sending', 7, { draft: 'I used the free recorder that comes with the phone.' }],
  ['cm_long', 2, 'youtube', 'Asha', LONG, 'other', 'new', 9],
  ['cm_fire', 2, 'instagram', 'Kabir', '🔥🔥🔥', 'praise', 'new', 11],
  ['cm_nice', 0, 'youtube', 'Neha', 'Very clear video, I set it up in five minutes. Thank you!', 'praise', 'new', 26],
  ['cm_paste', -1, 'youtube', 'Old viewer', 'Please make one more video on photo editing.', 'other', 'new', 30, { pasted: true }],
  ['cm_spam', 2, 'youtube', 'Win Prize', 'You have won. Message me to claim it now!', 'spam', 'flagged', 40],
];
const VIDEOS = [['Free AI tool that writes your emails', 'scr.jpg'], ['Run AI on an old phone', 'd3a.jpg'], ['Rough copy first, then ask AI', 'riso.jpg']];

function prepare(db, seed) {
  const ids = seed.weeks[0].slice(0, 3);
  postOf.length = 0;
  ids.forEach((id, i) => {
    const [title, look] = VIDEOS[i];
    const cover = path.join(paths.media, `cm-cover-${i}.jpg`);
    fs.copyFileSync(path.join(ROOT, 'public', 'v5', 'looks', look), cover);
    db.run('UPDATE content_items SET title = ? WHERE id = ?', title, id);
    db.run('UPDATE renders SET cover_path = ? WHERE content_id = ?', cover, id);
    for (const p of db.all('SELECT id, platform FROM posts WHERE content_id = ?', id)) {
      db.run('UPDATE posts SET remote_id = ?, remote_url = ? WHERE id = ?', `demo_vid${i}xyz`, `https://example.com/watch/${i}`, p.id);
      postOf.push({ video: i, platform: p.platform, id: p.id });
    }
  });
  addPeople(db);
  return { videoIds: ids };
}

const postOf = [];
function addPeople(db) {
  for (const [id, video, platform, author, text, category, status, hours, extra = {}] of PEOPLE) {
    const post = postOf.find((p) => p.video === video && p.platform === platform) ?? postOf.find((p) => p.video === video);
    const at = new Date(Date.now() - hours * HOUR).toISOString();
    db.run(
      'INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source, draft_reply) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      id, platform, post?.id ?? null, extra.pasted ? `manual:${id}` : `rc_${id}`, author, text, at, at, category, status, extra.pasted ? 'manual_import' : 'api', extra.draft ?? null,
    );
  }
}

/** One browser for the whole file; every part starts from the same comments and an empty Later pile. */
async function fresh(kit) {
  const db = openDatabase(paths.db);
  try {
    db.run('DELETE FROM comments');
    db.run("DELETE FROM jobs WHERE type = 'community.send_reply'");
    addPeople(db);
  } finally { db.close(); }
  await kit.page.evalJs('localStorage.clear()');
}

/** What a platform call would have answered; everything else goes to the throw-away server. */
function fakes(state) {
  return (request) => {
    const url = new URL(request.url);
    const at = `${request.method} ${url.pathname}`;
    if (state.hold?.(at, url)) return 'hold';
    if (at === 'GET /api/accounts') return okJson(state.accounts);
    if (/^POST \/api\/comments\/[^/]+\/send$/.test(at) && state.refuse) return state.refuse;
    if (/^POST \/api\/comments\/[^/]+\/send$/.test(at)) { state.sends.push(at); return okJson({ id: 'job_12345678', status: 'queued' }); }
    if (at === 'GET /api/jobs/job_12345678') return okJson({ job: { id: 'job_12345678', status: 'succeeded' } });
    if (at === 'POST /api/comments/fetch') return okJson({ id: 'job_look0001', status: 'queued' });
    if (at === 'GET /api/jobs/job_look0001') return okJson({ job: { id: 'job_look0001', status: 'succeeded', result: { added: 0 } } });
    if (/^POST \/api\/comments\/[^/]+\/draft$/.test(at)) return okJson({ reply: 'No, it needs the internet the first time. After that the small model works offline.', method: 'ai:gemini' });
    if (/keyword-dm\/check$/.test(at)) return okJson({ wouldSend: [{ username: 'demo_viewer', text: 'guide please' }, { username: 'second_viewer', text: 'guide' }], skipped: 3, checkedPosts: 1, problems: [] });
    if (at === 'GET /api/comments' && url.search === '?waiting=1' && state.list) return state.list;
    return null;
  };
}

const READY = '!!document.querySelector(".cm-sheet") && !document.querySelector(".cm-loading")';
const sheetOf = (id) => `document.querySelector(".cm-sheet")?.dataset.sheet === ${JSON.stringify(id)}`;
const press = async (page, selector) => { await sleep(560); await click(page, selector); };
/** The page shows a change before the server has it: the row is read again until it is there. */
const stored = async (db, sql, value) => {
  for (let i = 0; i < 50 && db(sql)[0].status !== value; i += 1) await sleep(100);
  assert.equal(db(sql)[0].status, value);
};
const slip = (id) => `.cm-slip[data-id="${id}"]`;
const fold = (page) => page.evalJs('(() => { const b = document.querySelector(".cm-main"); const r = b?.getBoundingClientRect(); return r ? Math.round(r.bottom) : null; })()');

/** The desk: order, keys, the eight seconds, Undo, one send, check, ignore, Later; 1440 and 1280. */
async function desk({ page, shot, db }) {
  const state = { sends: [], accounts: { youtube: { status: 'connected' }, instagram: { status: 'connected' } } };
  const net = await intercept(page, '*/api/*', fakes(state));

  await page.size(1440);
  await page.go('#/comments', READY);
  await page.wait('!!document.querySelector(".cm-print img")?.naturalWidth');
  const order = await page.evalJs('[...document.querySelectorAll(".cm-slip")].map((e) => e.dataset.id)');
  assert.deepEqual(order.slice(0, 4), ['cm_wrong', 'cm_how', 'cm_hindi', 'cm_check']);
  assert.equal(order.at(-1), 'cm_spam');
  assert.equal(await textOf(page, '.cm-line'), '8 people wait for an answer. 1 says something is wrong. 1 is flagged.');
  assert.ok(await fold(page) <= 900, `the main button is in sight without scrolling (${await fold(page)})`);
  await shot('01-desk-1440');
  await page.guards(1440);

  // what a screen reader hears
  const names = await page.evalJs('({ box: document.getElementById("cm-text").labels[0].textContent, tabs: document.querySelector(".cm-tabs").getAttribute("aria-label"), live: document.getElementById("cm-say").getAttribute("role"), h1: document.querySelectorAll("h1").length })');
  assert.deepEqual(names, { box: 'Your answer Your answer to Meera S', tabs: 'Groups of comments', live: 'status', h1: 1 });

  // keyboard: J to the question with a written reply, Enter = Send, U = Undo, nothing sent
  await page.key('j', 'KeyJ', 74);
  await page.wait(sheetOf('cm_how'));
  assert.equal(await textOf(page, '[data-act="main"]'), 'Send this reply');
  await shot('02-written-1440');
  await page.key('Enter', 'Enter', 13);
  await page.wait('!!document.querySelector(".cm-wait")');
  await sleep(1100);
  assert.match(await textOf(page, '.cm-wait-n'), /^Sending in [678] s$/);
  await shot('03-sending-1440');
  await page.key('u', 'KeyU', 85);
  await page.wait('!document.querySelector(".cm-wait")');
  assert.match(await textOf(page, '.cm-note'), /Nothing was sent/);
  assert.equal(state.sends.length, 0);

  // leaving while it waits: asked, and "Leave, do not send" sends nothing
  await press(page, '[data-act="main"]');
  await page.wait('!!document.querySelector(".cm-wait")');
  await press(page, '.top .nav a[href="#/videos"]');
  await page.wait('!!document.querySelector(".cm-ask")');
  await shot('04-leave-1440');
  await press(page, '[data-act="leave-no"]');
  await page.wait('!document.querySelector(".cm-ask")');
  // staying: it goes once, the next comment comes up by itself
  await page.wait(sheetOf('cm_hindi'), 15_000);
  await page.wait('document.querySelector(".cm-note")?.innerText.includes("Sent to Ravi Teja.")');
  assert.equal(state.sends.length, 1);
  assert.equal(db("SELECT draft_reply AS t FROM comments WHERE id = 'cm_how'")[0].t, 'Yes, it works on 3 GB phones. Close other apps first and it stays quick.');

  // Hindi, a written reply by the app
  await press(page, slip('cm_hindi'));
  assert.equal(await page.evalJs('document.querySelector(".cm-said").lang'), 'hi');
  await press(page, '[data-act="main"]');
  await page.wait('document.getElementById("cm-text")?.value.startsWith("No, it needs")');
  await shot('05-hindi-written-1440');

  // too long, typed for real
  await click(page, '#cm-text');
  await page.evalJs('(() => { const b = document.getElementById("cm-text"); b.value = "x".repeat(499); b.dispatchEvent(new Event("input", { bubbles: true })); b.setSelectionRange(499, 499); })()');
  await type(page, 'yz');
  await page.wait('document.querySelector("[data-act=main]").disabled');
  assert.match(await textOf(page, '#cm-help'), /Too long by 1\./);
  assert.equal(await page.evalJs('document.activeElement.id'), 'cm-text', 'typing never loses the box');

  // the check after an uncertain send
  await press(page, slip('cm_check'));
  await page.wait('!!document.querySelector(".cm-check")');
  assert.equal(await count(page, '[data-act="main"]'), 0);
  await shot('06-check-1440');
  await press(page, '[data-act="there"]');
  await page.wait('document.querySelector(".cm-note")?.innerText.includes("Marked as sent to Imran.")');
  await page.wait(sheetOf('cm_fire')); // the next one in the pile comes up
  await stored(db, "SELECT status FROM comments WHERE id = 'cm_check'", 'sent');
  await press(page, slip('cm_long'));
  await page.wait(sheetOf('cm_long'));
  assert.ok(await fold(page) <= 900, `a long comment keeps the button in sight (${await fold(page)})`);
  await shot('07-long-1440');

  // ignore and Undo; Later
  await page.evalJs('document.activeElement.blur()');
  await page.key('i', 'KeyI', 73);
  await page.wait(sheetOf('cm_paste'));
  await press(page, '[data-act="undo"]');
  await page.wait(sheetOf('cm_long'));
  await stored(db, "SELECT status FROM comments WHERE id = 'cm_long'", 'new');
  await press(page, '[data-act="later"]');
  await page.wait('!!document.querySelector(".cm-tab-later")');
  await press(page, '.cm-tab-later');
  await page.wait(sheetOf('cm_long'));
  await press(page, '[data-act="later"]');
  await press(page, '.cm-tab-all');

  // flagged, pasted, a platform that is not connected
  await press(page, slip('cm_spam'));
  assert.equal(await count(page, '.cm-sheet textarea, .cm-main'), 0);
  await shot('08-flagged-1440');
  await press(page, slip('cm_paste'));
  await click(page, '#cm-text');
  await type(page, 'Good idea. I will make one next week.');
  await page.wait('document.querySelector("[data-act=main]").textContent === "Copy this reply"');
  await shot('09-pasted-1440');

  // two versions: this throw-away server has no AI, so it says why
  await press(page, slip('cm_nice'));
  await press(page, '[data-act="compare"]');
  await page.wait('!!document.querySelector(".cm-compare .cm-warn")');
  assert.match(await textOf(page, '.cm-compare'), /Two versions cannot run now/);
  await shot('10-two-versions-1440');

  await page.size(1280);
  await sleep(300);
  await press(page, slip('cm_wrong'));
  await page.wait(sheetOf('cm_wrong'));
  assert.ok(await fold(page) <= 900);
  await shot('01-desk-1280');
  await page.guards(1280);
  assert.equal(state.sends.length, 1, 'one reply was sent in this whole run, after its eight seconds');
  assert.equal(db("SELECT COUNT(*) AS n FROM jobs WHERE type = 'community.send_reply'")[0].n, 0, 'and it never reached the server');
  await net.off();
}

/** Phone 390 and 320: the pile, the sheet as the next page, Back, targets, no sideways scroll; the calm, loading and failed pages. */
async function phone({ page, shot, db }) {
  const state = { sends: [], accounts: { youtube: { status: 'connected' }, instagram: { status: 'disconnected' } } };
  const net = await intercept(page, '*/api/*', fakes(state));
  const small = () => page.evalJs('[...document.querySelectorAll(".cm-page button, .cm-page a, .cm-page input, .cm-page select, .cm-page summary, .cm-page textarea")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height > 0 && e.type !== "checkbox" && e.type !== "radio" && e.getBoundingClientRect().height < 43.5).map((e) => e.className + ":" + e.textContent.trim().slice(0, 30) + ":" + Math.round(e.getBoundingClientRect().height))');

  await page.size(390);
  await page.go('#/comments', '!!document.querySelector(".cm-slip")');
  assert.equal(await page.evalJs('getComputedStyle(document.querySelector(".cm-right")).display'), 'none');
  await shot('01-pile-390');
  assert.deepEqual(await small(), [], 'every target is 44 px');
  await page.guards(390);
  await press(page, slip('cm_how'));
  await page.wait('!!document.querySelector(".cm-reading")');
  assert.equal(await page.evalJs('history.state?.id'), 'cm_how', 'its own step in the history, so Back returns to the pile');
  await page.wait('document.querySelector(".cm-warn")?.innerText.includes("Instagram is not connected")'); // the accounts are read after the comments
  await shot('02-sheet-390');
  assert.deepEqual(await small(), [], 'every target is 44 px');
  await page.guards(390);
  await page.evalJs('history.back()');
  await page.wait('!document.querySelector(".cm-reading") && !!document.querySelector(".cm-slip")');

  await press(page, slip('cm_wrong'));
  await page.wait('!!document.querySelector(".cm-reading")');
  await press(page, '[data-act="main"]');
  await page.wait('document.getElementById("cm-text")?.value.length > 0');
  await shot('03-written-390');
  assert.ok(await fold(page) <= 844, `the main button stays in reach (${await fold(page)})`);
  await press(page, '[data-act="main"]');
  await page.wait('!!document.querySelector(".cm-wait")');
  await shot('04-sending-390');
  await press(page, '[data-act="undo-send"]');
  await press(page, '[data-act="back"]');
  await page.wait('!document.querySelector(".cm-reading")');
  await press(page, slip('cm_long'));
  await page.wait('!!document.querySelector(".cm-reading")');
  await shot('07-long-390');
  await press(page, '[data-act="back"]');
  await press(page, slip('cm_check'));
  await page.wait('!!document.querySelector(".cm-check")');
  await shot('06-check-390');
  await press(page, '[data-act="back"]');

  await page.size(320);
  await sleep(300);
  await page.guards(320);
  await shot('pile-320');
  await press(page, slip('cm_hindi'));
  await page.wait('!!document.querySelector(".cm-reading")');
  await page.guards(320);
  await shot('sheet-320');

  // nothing waits: the calm page, with the Later pile and what is not connected
  db("UPDATE comments SET status = 'ignored' WHERE id != 'cm_nice'");
  await page.size(1440);
  await page.go('#/comments', READY);
  await press(page, '[data-act="later"]');
  await page.wait('!!document.querySelector(".cm-calm")');
  assert.equal(await count(page, '.cm-line'), 0, 'the calm card says it once, not the heading too');
  await shot('11-calm-1440');
  await page.guards(1440);
  await press(page, '[data-act="look"]');
  await page.wait('document.querySelector(".cm-calm-note")?.textContent === "No new comments."', 15_000);
  assert.equal(await page.evalJs('document.querySelector(".cm-calm-when")'), null, 'one true thing about the look, not two');
  await page.size(390);
  await sleep(300);
  await shot('11-calm-390');
  await page.guards(390);

  // loading (the list held) and a failed reading
  // only the screen's own reading is held: the top bar reads /api/comments too, and must not be failed by this test
  state.hold = (at, url) => at === 'GET /api/comments' && url.search === '?waiting=1';
  await page.size(1440);
  await page.go('#/comments', '!!document.querySelector(".cm-loading")');
  await shot('12-loading-1440');
  await page.size(390);
  await sleep(200);
  await shot('12-loading-390');
  state.hold = null;
  state.list = { status: 503, json: { ok: false, data: null, error: { code: 'unavailable', message: 'The app is busy. Try again in a moment' } } };
  await net.release(state.list);
  await page.wait('!!document.querySelector(".cm-failed")');
  await shot('13-failed-390');
  await page.size(1440);
  await sleep(200);
  await shot('13-failed-1440');
  assert.equal(state.sends.length, 0);
  await net.off();
}

/** The three smaller tools, the line on Home and the link on Results. */
async function tools({ page, shot, db, seed }) {
  const state = { sends: [], accounts: { youtube: { status: 'connected' }, instagram: { status: 'connected' } } };
  const net = await intercept(page, '*/api/*', fakes(state));
  const both = async (name) => {
    await page.size(1440);
    await sleep(250);
    await shot(`${name}-1440`);
    await page.guards(1440);
    await page.size(390);
    await sleep(250);
    await shot(`${name}-390`);
    await page.guards(390);
    await page.size(1440);
    await sleep(250);
  };
  await page.size(1440);
  await page.go('#/home', '!!document.querySelector(".cm-homeline")');
  assert.match(await textOf(page, '.cm-homeline'), /8 comments wait for an answer\. 1 says something is wrong\./);
  await both('14-home');
  await press(page, '.cm-homeline a');
  await page.wait(READY);
  assert.equal(await page.evalJs('document.querySelector(".top .nav a[aria-current=page]").textContent'), 'Results');
  await page.go('#/results', '!!document.querySelector(".labels a[href=\'#/comments\']")'); // the link on Results became a label (polish round)
  await both('15-results');

  await page.go('#/comments?view=paste', '!!document.querySelector("#cm-paste")');
  await click(page, '#cm-paste textarea');
  await type(page, 'Asha: Which phone is this?\nRavi: Nice video');
  await press(page, '#cm-paste button[type="submit"]');
  await page.wait('document.getElementById("cm-paste-out").innerText.includes("2 comments added.")');
  await both('16-paste');

  await page.go('#/comments?view=corrections&id=cm_wrong', '!!document.querySelector("#cm-fix .cm-fix-quote blockquote")');
  assert.equal(await page.evalJs('document.querySelector("#cm-fix textarea[name=reason]").value'), '', 'their words are a quote, never the text of the correction');
  await click(page, '#cm-fix textarea[name="claimText"]');
  await type(page, 'free');
  await click(page, '#cm-fix textarea[name="reason"]');
  await type(page, 'It is free for seven days. After that it asks for money.');
  await press(page, '#cm-fix button[type="submit"]');
  await page.wait('!!document.querySelector(".cm-fix")');
  await both('17-corrections');
  await press(page, '.cm-fix [data-to="applied"]');
  await page.wait('!!document.querySelector(".cm-fix-applied")');

  await page.go(`#/comments?view=dm&id=${seed.videoIds[0]}`, '!!document.querySelector("#cm-dm")');
  assert.equal(await page.evalJs('document.querySelector("#cm-dm input[name=enabled]").checked'), false, 'off by default');
  await click(page, '#cm-dm input[name="words"]');
  await type(page, 'guide');
  await click(page, '#cm-dm textarea');
  await type(page, 'Here is the guide you asked for.');
  await click(page, '#cm-dm input[name="link"]');
  await type(page, 'https://example.com/guide');
  await press(page, '#cm-dm input[name="enabled"]');
  await press(page, '#cm-dm button[type="submit"]');
  await page.wait('!!document.querySelector("#cm-dm-ask .cm-ask")');
  await both('18-comment-to-dm');
  assert.equal(db('SELECT COUNT(*) AS n FROM keyword_dm_rules')[0].n, 0, 'nothing is saved before he says yes');
  await click(page, '#cm-dm textarea');
  await type(page, ' Enjoy.');
  await page.wait('!document.querySelector("#cm-dm-ask .cm-ask")'); // the question was about the message as it was before
  await press(page, '#cm-dm button[type="submit"]');
  await page.wait('!!document.querySelector("#cm-dm-ask .cm-ask")');
  await press(page, '[data-dm="no"]');
  await press(page, '#cm-dm input[name="enabled"]');
  await press(page, '#cm-dm button[type="submit"]');
  await page.wait('document.getElementById("cm-dm-out")?.innerText.includes("It is off")');
  assert.equal(db('SELECT enabled FROM keyword_dm_rules')[0].enabled, 0);
  await press(page, '#cm-dm-check');
  await page.wait('document.getElementById("cm-dm-out").innerText.includes("would get the message")');
  assert.match(await textOf(page, '#cm-dm-out'), /demo_viewer[\s\S]*second_viewer/, 'who would get it, though three others are passed over');
  await both('21-dm-check');
  assert.equal(state.sends.length, 0);
  await net.off();
}

/** Two hundred waiting comments, and a reply the platform refuses. */
async function many({ page, shot }) {
  const db = openDatabase(paths.db);
  try {
    for (let i = 0; i < 200; i += 1) {
      const at = new Date(Date.now() - (48 + i) * HOUR).toISOString();
      db.run('INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        `cm_more_${i}`, 'youtube', postOf[0].id, `rc_more_${i}`, `Viewer ${i + 1}`, `Which phone did you use for part ${i + 1}?`, at, at, 'question', 'new', 'api');
    }
  } finally { db.close(); }
  const state = { sends: [], accounts: { youtube: { status: 'connected' }, instagram: { status: 'connected' } } };
  state.refuse = { status: 400, json: { ok: false, data: null, error: { code: 'validation_failed', message: 'Comments are turned off on this video. Turn them on in YouTube, then send again' } } };
  const net = await intercept(page, '*/api/*', fakes(state));
  await page.size(1440);
  await page.go('#/comments', READY);
  assert.equal(await count(page, '.cm-slip'), 30, 'the pile is drawn in parts');
  assert.equal(await textOf(page, '.cm-line'), '208 comments wait for an answer. 1 says something is wrong. The newest 200 are here; older ones come in as you answer these.');
  await shot('19-many-1440');
  await page.guards(1440);
  await press(page, '[data-act="show-more"]');
  assert.equal(await count(page, '.cm-slip'), 60);

  // refused: the reason in the app's own words, his text kept, one press back to it
  await press(page, slip('cm_how'));
  await press(page, '[data-act="main"]');
  await page.wait('document.querySelector(".cm-note")?.innerText.includes("Comments are turned off")', 20_000).catch(async (err) => {
    console.log('DIAG', await page.evalJs('JSON.stringify([document.querySelector(".cm-note")?.innerText, document.querySelector("#cm-text")?.value, document.querySelector("[data-act=main]")?.innerText, document.querySelector(".cm-sheet")?.innerText.slice(0, 600)])'), JSON.stringify(state.sends));
    throw err;
  });
  await press(page, '[data-act="show"]');
  await page.wait(sheetOf('cm_how'));
  assert.match(await page.evalJs('document.getElementById("cm-text").value'), /^Yes, it works on 3 GB phones/);
  await shot('20-refused-1440');
  await page.size(390);
  await sleep(300);
  await shot('20-refused-390');
  await page.guards(390);
  assert.equal(state.sends.length, 0);
  await net.off();
}

/** A reply held because publishing is paused, and what he ignored: both stay in reach. */
async function reach({ page, shot, db }) {
  const write = openDatabase(paths.db);
  let jobId;
  try {
    write.run("UPDATE comments SET status = 'approved', draft_reply = 'Yes, it works on 3 GB phones.' WHERE id = 'cm_how'");
    jobId = enqueue(write, { type: 'community.send_reply', payload: { commentId: 'cm_how' }, idempotencyKey: 'reply:cm_how', maxAttempts: 1 }).id;
    write.run("UPDATE jobs SET status = 'paused' WHERE id = ?", jobId);
    write.run("UPDATE comments SET status = 'ignored' WHERE id = 'cm_fire'");
  } finally { write.close(); }
  const state = { sends: [], accounts: { youtube: { status: 'connected' }, instagram: { status: 'connected' } } };
  const net = await intercept(page, '*/api/*', fakes(state));
  await page.size(1440);
  await page.go('#/comments', '!!document.querySelector(".cm-held")');
  assert.match(await textOf(page, '.cm-held'), /Ravi Teja[\s\S]*Yes, it works on 3 GB phones\.[\s\S]*Publishing is paused/);
  await sleep(300); // the sheet fades in
  await shot('22-held-1440');
  await page.guards(1440);
  await press(page, '[data-act="aside"]');
  await page.wait('!!document.querySelector(".cm-aside [data-act=put-back]")');
  await shot('23-ignored-1440');
  await page.size(390);
  await sleep(300);
  await shot('22-held-390');
  await page.guards(390);
  await press(page, '[data-act="do-not-send"]');
  await page.wait('!document.querySelector(".cm-held")');
  assert.equal(db(`SELECT status FROM jobs WHERE id = '${jobId}'`)[0].status, 'cancelled');
  await press(page, '.cm-aside [data-act="put-back"]');
  await page.wait('document.querySelector(".cm-aside")?.innerText.includes("Nothing here.")');
  assert.equal(db("SELECT status FROM comments WHERE id = 'cm_fire'")[0].status, 'new');
  assert.equal(state.sends.length, 0);
  await net.off();
}

test('the Comments screen in a real browser, on a throw-away server with made-up people', { skip, timeout: 800_000 }, async (t) => {
  const kit = await startKit(t, { prepare });
  await t.test('the desk: order, keys, the eight seconds, Undo, one send, check, ignore, Later; 1440 and 1280', () => desk(kit));
  await fresh(kit);
  await t.test('phone 390 and 320: the pile, the sheet as the next page, Back, targets, no sideways scroll; the calm, loading and failed pages', () => phone(kit));
  await fresh(kit);
  await t.test('the three smaller tools, the line on Home and the link on Results', () => tools(kit));
  await fresh(kit);
  await t.test('two hundred comments, and a refused reply', () => many(kit));
  await fresh(kit);
  await t.test('a held reply and the ignored ones stay in reach', () => reach(kit));
});
