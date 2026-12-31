// Check and Post in a real browser at 1440, 1280 and 390: each state of a video, at most one black button in the first view, nothing
// wider than the screen, and the next step by keyboard. Made-up videos and posts only; nothing is ever sent to a platform.
// Pictures are saved only when ASM_SHOTS_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startKit, skip, count, focused, sleep, textOf, intercept } from './v5-ui3-browser-kit.mjs';
import { seedPostVideo } from './v5-post-seed.mjs';
import { addVideo, packageOf, dayOf } from './seen-seed.mjs';
import { openDatabase } from '../src/db/database.js';
import { paths } from '../src/config.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { drawnClip, speaker, card, screen } from './v5-seen-browser-data.mjs';

const WIDTHS = [1440, 1280, 390];
const OPENING = 'Ye setting abhi band karo warna phone slow hoga';
const DRAWN = [speaker(['Band karo ye', 'setting'], '#E7D9B8', '#12688F'), screen('Battery', '#EAE1CD'), card('3 ghante', 'har hafte bach sakte', '#DCE8F2')];
const WARNINGS = [
  { id: 'critic.word_ends', status: 'warn', label: 'x', detail: 'Speech stops dead at 10.50 s (120 ms of speech, then silence).' },
  { id: 'critic.static_stretch', status: 'warn', label: 'x', detail: 'longest static stretch 6.20 s (16.10 s to 22.30 s).' },
  { id: 'motion.still_run', status: 'warn', label: 'x', detail: 'The longest frozen stretch is 4.2 s (wanted: 3 s or less).' },
];

const clipFor = async (db, id, clip) => db.run('UPDATE renders SET video_path = ?, video_sha256 = ?, duration_s = 24 WHERE content_id = ?', clip.file, clip.sha, id);

function addPosts(db, id, rows) {
  const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ?', id);
  for (const [platform, state, more = {}] of rows) {
    db.run('INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, published_at, remote_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      `pst-${id}-${platform}`, id, platform, approval.version_id, approval.id, state, 'publish_approved', more.at ?? null, more.published ?? null, more.url ?? null, dayOf(20), dayOf(20));
  }
}

async function prepare(db, seed) {
  db.run("UPDATE posts SET state = 'cancelled'"); // the seed's own posted and queued rows share one script
  const made = async () => {
    const id = await seedPostVideo(db);
    await clipFor(db, id, await drawnClip(id, DRAWN));
    return id;
  };
  const ids = { ready: await made(), scheduled: await made(), posted: await made(), failed: await made(), signIn: await made(), refused: await made(), words: await made(), change: await made(), imported: await made(), presenter: await made(), ended: await made() };
  const clean = seed.review.camera.open;
  const warned = seed.review.avatar.open;
  const never = seed.review.narration.open;
  for (const id of [clean, warned, never]) await clipFor(db, id, await drawnClip(id, DRAWN));
  const qc = db.get('SELECT id, checks_json FROM qc_reports WHERE content_id = ?', warned);
  db.run('UPDATE qc_reports SET checks_json = ? WHERE id = ?', JSON.stringify([...JSON.parse(qc.checks_json), ...WARNINGS]), qc.id);

  const at = '2027-01-05T13:00:00.000Z';
  addPosts(db, ids.scheduled, [['instagram', 'scheduled', { at }], ['youtube', 'scheduled', { at }]]);
  db.run("UPDATE content_items SET state = 'scheduled' WHERE id = ?", ids.scheduled);
  const out = (p) => [p, 'published', { published: dayOf(20), url: `https://example.com/${p}` }];
  addPosts(db, ids.posted, [out('instagram'), out('youtube'), out('facebook')]);
  db.run("UPDATE content_items SET state = 'published' WHERE id = ?", ids.posted);
  for (const [platform, views] of [['instagram', 345], ['youtube', 1208], ['facebook', 41]]) {
    db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 2, ?, ?)',
      `pst-${ids.posted}-${platform}`, platform, 'views', views, new Date(Date.now() - 7_300_000).toISOString(), 'live', 'fixture');
  }
  // three failed posts, one cause each: the day's limit, a sign-in that ran out, and a refusal the app does not know
  // an hour ago, or less in the first hours of the day in India: the page is asked for "It failed today at"
  const sinceMidnight = (Date.now() + 19_800_000) % 86_400_000;
  const anHourAgo = new Date(Date.now() - Math.min(3_600_000, sinceMidnight / 2)).toISOString();
  for (const [id, said] of [
    [ids.failed, 'YouTube upload failed: uploadLimitExceeded \u2014 The channel has uploaded as much as it may today.'], // a rolling day: the same at any hour
    [ids.signIn, 'YouTube access expired'],
    [ids.refused, 'YouTube upload failed: forbiddenPrivacy \u2014 The privacy setting is not allowed for this channel.'],
    [ids.words, 'YouTube upload failed: invalidTitle \u2014 Title is not allowed.'],
  ]) {
    addPosts(db, id, [out('instagram'), ['youtube', 'failed', { at: dayOf(21) }]]);
    db.run('UPDATE posts SET last_error = ?, updated_at = ? WHERE id = ?', said, anHourAgo, `pst-${id}-youtube`);
    db.run("UPDATE content_items SET state = 'published' WHERE id = ?", id); // one platform has it: as the server leaves it
  }
  // refused and not out anywhere: the words can still be changed
  addPosts(db, ids.change, [['youtube', 'failed', { at: dayOf(21) }]]);
  db.run('UPDATE posts SET last_error = ?, updated_at = ? WHERE id = ?', 'YouTube upload failed: invalidTitle \u2014 Title is not allowed.', anHourAgo, `pst-${ids.change}-youtube`);
  db.run("UPDATE content_items SET state = 'failed' WHERE id = ?", ids.change);
  db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'superseded by v2' WHERE content_id = ?", dayOf(22), ids.ended);
  db.run("UPDATE content_items SET state = 'review_required', approved_version_id = NULL WHERE id = ?", ids.ended);

  // a make that failed, of a video brought in as a file and of one by the AI presenter
  for (const id of [ids.imported, ids.presenter]) {
    db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'superseded by v2' WHERE content_id = ?", dayOf(22), id);
    db.run("UPDATE content_items SET state = 'review_required', approved_version_id = NULL WHERE id = ?", id); // a later make failed
    db.run("UPDATE renders SET status = 'failed' WHERE content_id = ?", id);
    db.run('DELETE FROM qc_reports WHERE content_id = ?', id); // nothing was made, so nothing was checked
  }
  db.run("UPDATE content_versions SET created_by = 'import' WHERE content_id = ?", ids.imported);
  const ai = db.get('SELECT v.id, v.package_json FROM content_versions v JOIN content_items c ON c.current_version_id = v.id WHERE c.id = ?', ids.presenter);
  db.run("UPDATE content_versions SET created_by = 'ai', package_json = ? WHERE id = ?", JSON.stringify({ ...JSON.parse(ai.package_json), presenter: { mode: 'animated' } }), ai.id);

  // an older posted video that began with the same words: the repeat finding
  const row = db.get('SELECT v.id, v.package_json FROM content_versions v JOIN content_items c ON c.current_version_id = v.id WHERE c.id = ?', never);
  const pkg = JSON.parse(row.package_json);
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, narration: OPENING })) }), row.id);
  const older = await drawnClip('old-1', [speaker(['Phone slow', 'kyun hai?'], '#CFE3D2', '#AF1F1B'), screen('Storage', '#EAE1CD')]);
  addVideo(db, 'old-1', { posted: dayOf(12), title: 'Phone slow kyun hota hai', video: older.file, pkg: packageOf({ first: OPENING, line: 'Phone slow kyun hai' }) });
  return { ids: { ...ids, clean, warned, never } };
}

/** The black (and yellow-shadow) buttons a person sees without scrolling. */
const BLACK = `[...document.querySelectorAll('#view .btn.k, #view .btn.y')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0 && getComputedStyle(b).visibility !== 'hidden'; }).map((b) => b.innerText.trim())`;

test('Check and Post: each state says itself, with at most one black button in the first view', { skip, timeout: 600_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t, { prepare });
  const { ids } = seed;
  const black = () => page.evalJs(BLACK);
  const settle = async () => {
    await page.wait('[...document.images].every((i) => i.complete || i.loading === "lazy")'); // a lazy picture out of view never loads
    await sleep(700);
  };
  const check = async (id, width) => {
    await page.size(width);
    await page.go(`#/review/${id}`, 'document.querySelector(".review-video") !== null && document.querySelector(".rv-head") !== null');
    await settle();
  };
  const post = async (id, width) => {
    await page.size(width);
    await page.go(`#/post/${id}`, 'document.querySelector(".phead h2") !== null');
    await settle();
  };
  const h2 = () => textOf(page, '.phead h2');
  const each = async (open, name, id, then) => {
    for (const width of WIDTHS) {
      await open(id, width);
      assert.ok((await black()).length <= 1, `${name} ${width}: ${JSON.stringify(await black())}`);
      await then(width);
      await page.guards(width);
      await shot(`${name}-${width}`);
    }
  };

  await each(check, 'check-clean', ids.clean, async () => {
    assert.equal(await count(page, '.rv-problems'), 0);
  });
  await each(check, 'check-warnings', ids.warned, async (width) => {
    assert.equal(await count(page, '.rv-problems li[data-check]'), 3);
    const top = await page.evalJs('document.querySelector(".rv-problems").getBoundingClientRect().top');
    if (width > 390) assert.ok(top < 900, 'the warnings are in the first view');
  });
  await each(check, 'check-repeat', ids.never, async () => {
    await page.wait('document.querySelector(".rv-seen .seen-item") !== null');
  });
  for (const [name, id, says, link] of [
    ['check-make-imported', ids.imported, 'Making this video failed. Make it again where you made it, then import it.', 0],
    ['check-make-presenter', ids.presenter, 'Making this video failed. Make it again on the Make screen. Open Make', 1],
  ]) {
    const failedMake = async (same, width) => { // no player on a video that was never made
      await page.size(width);
      await page.go(`#/review/${same}`, 'document.querySelector("#view .rv-head") !== null && document.querySelector("#view p.say.bad") !== null');
      await settle();
    };
    await each(failedMake, name, id, async () => {
      assert.equal(await textOf(page, '#view p.say.bad:not([hidden])'), says);
      assert.equal(await count(page, `#view p.say.bad a[href="#/make/${id}"]`), link);
      assert.equal(await count(page, '#view .rv-slot'), 0, 'no Approve box on a video that was not made');
    });
  }
  await each(check, 'check-approved', ids.ready, async () => {
    assert.deepEqual(await black(), ['Open the Post screen']);
  });
  await check(ids.clean, 390);
  assert.match((await black())[0], /^Tick your \d+ checks$/, 'on the phone the black button leads to the boxes');

  // with things to look at the phone's button names them first; after they were on the screen it counts the ticks
  const tick = () => textOf(page, '.rv-tick');
  await check(ids.warned, 390);
  assert.equal(await tick(), 'See 3 things to look at');
  await page.evalJs('document.querySelector(".rv-tick").focus()');
  await page.key('Enter', 'Enter', 13);
  await page.wait('/^Tick your \\d+ checks$/.test(document.querySelector(".rv-tick").textContent)');
  assert.ok(await page.evalJs('(() => { const r = [...document.querySelectorAll(".rv-problems li")].at(-1).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()'), 'the press lands on them');
  await check(ids.warned, 390); // and by scrolling alone, with no press
  await page.evalJs('window.scrollTo(0, 0)');
  await page.evalJs('[...document.querySelectorAll(".rv-problems li")].at(-1).scrollIntoView({ block: "center" })');
  await page.wait('/^Tick your \\d+ checks$/.test(document.querySelector(".rv-tick").textContent)');

  await each(post, 'post-never', ids.never, async () => {
    assert.equal(await h2(), 'Check this video first');
    assert.deepEqual(await black(), ['Open Check']);
    assert.equal(await count(page, '#post-go, #p-approve'), 0);
  });
  await each(post, 'post-ready', ids.ready, async () => {
    assert.equal(await h2(), 'Ready to post');
    assert.deepEqual(await black(), ['Schedule']);
  });
  await each(post, 'post-scheduled', ids.scheduled, async () => {
    assert.match(await h2(), /^Goes out /);
    assert.deepEqual(await black(), []);
    assert.equal(await page.evalJs('document.querySelector("#p-where").hidden'), true);
    assert.match(await textOf(page, '.phead .p-off'), /Facebook is not connected/);
  });
  await each(post, 'post-posted', ids.posted, async () => {
    assert.equal(await h2(), 'Posted on Instagram, YouTube and Facebook');
    assert.match(await textOf(page, '#p-states'), /1,208 views, 2 h ago/);
    assert.equal(await count(page, '#p-states a[target="_blank"]'), 3);
    assert.deepEqual(await black(), []);
    assert.equal(await textOf(page, '#p-before h3'), 'How it went out');
    assert.equal(await count(page, '#p-before [data-bg="toggle"]'), 0, 'nothing to press on a video every platform has');
    assert.match(await textOf(page, '#p-states'), /Instagram lets you change the cover only in its own app\./);
  });
  const failed = async (name, id, says, lead) => each(post, name, id, async () => {
    // before any scrolling, the bar at the foot of a phone is not on top of the failed post's button
    if (lead && lead !== 'Schedule') assert.equal(await page.evalJs('(() => { const b = [...document.querySelectorAll("#p-states .pl")].at(-1).querySelector(".pa-btn"); const r = b.getBoundingClientRect(); return r.bottom > innerHeight || b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()'), true, 'the post button is not covered');
    assert.match(await h2(), /^YouTube did not post\./);
    assert.match(await textOf(page, '#p-states .pl-why'), says);
    assert.deepEqual(await black(), [lead], 'one black button, the way that works');
    for (const [key, word] of [['caption', 'words stay'], ['cover', 'cover stays']]) {
      assert.match(await textOf(page, `#ph-${key}`), new RegExp(`already out on Instagram, so its ${word}`));
      assert.equal(await count(page, `#ph-${key} [data-plan]`), 0, `${key} is locked`);
      assert.equal(await page.evalJs(`getComputedStyle(document.querySelector('#ph-${key} .pr-t')).paddingLeft`), '0px', `${key} stands in line with the other rows`);
    }
    assert.match(await textOf(page, '#p-before'), /This video is already out on Instagram, so these stay as they are\./);
    assert.doesNotMatch(await textOf(page, '#p-before'), /Facebook: marked/, 'a platform this video does not go to is not named');
    assert.equal(await page.evalJs('document.querySelector("#p-states details.pa-more").open'), false);
  });
  await failed('post-failed-limit', ids.failed, /limit for posting is used up for today\. It failed today at /, 'Schedule');
  assert.match(await textOf(page, '#ph-when'), /after YouTube\u2019s daily limit/);
  assert.doesNotMatch(await textOf(page, '#post-line'), /today/);
  await failed('post-failed-signin', ids.signIn, /The YouTube sign-in ran out\./, 'Connect again');
  await failed('post-failed-refused', ids.refused, /YouTube said: "The privacy setting is not allowed for this channel\."/, 'Try again');
  assert.match(await textOf(page, '#p-states'), /Press Try again to send it now\./);
  await failed('post-failed-words', ids.words, /YouTube refused the title or caption\./, 'I posted it myself');
  assert.equal(await count(page, '#post-go'), 0, 'nothing offers to send the same words');
  assert.ok(await page.evalJs('document.querySelector("#ph-caption .pr-t").getBoundingClientRect().height') <= 60, 'a locked caption is two lines');
  assert.equal(await page.evalJs('document.querySelector("#p-where").hidden'), true);
  assert.match(await textOf(page, '#p-before [data-bg="toggle"]'), /^See them/);
  // posting by hand: one folded line, opened by keyboard
  await page.evalJs('document.querySelector("#p-states .pa-hand summary").focus()');
  await page.key('Enter', 'Enter', 13);
  await page.wait('document.querySelector("#p-states .pa-hand").open');
  assert.match(await textOf(page, '#p-states .pa-hand'), /I posted it on Facebook myself|Export for a manual upload/);
  await shot('post-by-hand-open-390');
  await post(ids.words, 1440);
  await page.evalJs('document.querySelector("#p-states .pa-hand summary").click()');
  await page.guards(1440);
  await shot('post-by-hand-open-1440');
  assert.match(await textOf(page, '#p-states'), /Upload the video on YouTube yourself and write the words there\. Then press "I posted it myself"\./);

  // refused and still changeable: the button is the change, and it lands him in the caption
  await each(post, 'post-failed-change', ids.change, async () => {
    assert.deepEqual(await black(), ['Change the caption']);
    assert.equal(await page.evalJs('document.querySelector("#p-states .pa-hand")?.open ?? false'), false);
  });
  await page.evalJs('document.querySelector("#p-states [data-go=caption]").click()');
  await page.wait('document.activeElement?.dataset.tab === "youtube" && !document.querySelector("#pb-caption").hidden');
  await shot('post-failed-change-caption');

  // the list of accounts could not be read: nothing is said about the sign-in
  const off = await intercept(page, '*/api/accounts*', () => ({ status: 500, json: { error: 'no' } }));
  await each(post, 'post-accounts-unread', ids.scheduled, async () => {
    assert.doesNotMatch(await h2(), /cannot go out/);
    assert.doesNotMatch(await textOf(page, '.phead'), /not connected/);
  });
  await off.off();

  // the other buttons of a failed post: under More, opened by keyboard, and it stays open while one of them asks
  await post(ids.failed, 390);
  await page.evalJs('document.querySelector("#p-states details.pa-more summary").focus()');
  await page.key('Enter', 'Enter', 13);
  await page.wait('document.querySelector("#p-states details.pa-more").open');
  const low = await page.evalJs('[...document.querySelectorAll("#p-states details.pa-more summary, #p-states details.pa-more .pa-btn")].filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.textContent)');
  assert.deepEqual(low, [], 'controls under 44 px');
  await page.evalJs('document.querySelector(\'#p-states [data-after="cancelPost"]\').click()');
  await page.wait('document.activeElement?.dataset.after === "no"');
  assert.equal(await page.evalJs('document.querySelector("#p-states details.pa-more").open'), true);
  await shot('post-failed-more-390');
  await page.key('Enter', 'Enter', 13); // the safe answer
  await page.wait('document.activeElement?.dataset.after === "cancelPost"');
  await each(post, 'post-ended', ids.ended, async () => {
    assert.equal(await h2(), 'Approve this video again');
    assert.match(await textOf(page, '.phead .line'), /changed after your approval/);
    assert.ok((await page.evalJs('document.querySelector("#p-approve").getBoundingClientRect().top')) < 900, 'the box is under the head');
  });

  // by keyboard: the one button of a video that was never approved leads to Check
  await post(ids.never, 1440);
  await page.evalJs('document.querySelector(".phead a.btn").focus()');
  await page.key('Enter', 'Enter', 13);
  await page.wait(`location.hash === "#/review/${ids.never}"`);

  // Reject and Cancel video: one folded line at the end, opened by keyboard
  await post(ids.ready, 390);
  assert.equal(await page.evalJs('document.querySelector("#p-decide details").open'), false);
  await page.evalJs('document.querySelector("#p-decide summary").focus()');
  await page.key('Enter', 'Enter', 13);
  await page.wait('document.querySelector("#p-decide details").open && document.querySelector("#p-decide [data-pd=\\"cancel\\"]").getBoundingClientRect().height >= 44');
  assert.match(await focused(page), /^summary/);
  await shot('post-this-video-open-390');
  // no account connected: the head says so once, and the one button leads to Settings
  const db = openDatabase(paths.db);
  try { for (const p of ['youtube', 'instagram']) saveAccount(db, p, { status: 'not_connected' }); } finally { db.close(); }
  await each(post, 'post-nothing-connected', ids.ready, async () => {
    assert.equal(await h2(), 'No platform can take this video yet');
    assert.deepEqual(await black(), ['Open Settings']);
    assert.match(await textOf(page, '.phead .p-off'), /are not connected\./);
    assert.equal(await count(page, '#post-go'), 0);
  });
  assert.deepEqual(page.writes(), [], 'nothing was changed');
});
