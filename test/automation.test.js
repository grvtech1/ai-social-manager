// Phone review (Telegram), weekly bundle, native CSV import, carousel, pruning, reveal timing.
// Telegram is SIMULATED by a fake client: these tests prove the logic, not live delivery.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { getOps } from '../src/core/settings.js';
import { createTelegramService } from '../src/notify/telegram.js';
import { createBotClient } from '../src/notify/telegram-api.js';
import { parseCsv, toCsv } from '../src/core/csv.js';
import { importNativeCsv, detectPlatform } from '../src/analytics/native-import.js';
import { planWeek, buildWeeklyBundle, importPostedUrls } from '../src/publishing/bundle.js';
import { recordManualPost } from '../src/publishing/publisher.js';
import { carouselSlides, writeCarousel } from '../src/media/carousel.js';
import { pruneRenders } from '../src/ops/prune.js';
import { revealTimes } from '../src/media/render.js';
import { redactString } from '../src/core/logger.js';
import { newId, nowIso } from '../src/core/util.js';

function fakeBot() {
  const calls = [];
  return { calls, call: async (method, params = {}) => { calls.push({ method, params }); return method === 'getMe' ? { username: 'my_test_bot' } : { message_id: calls.length }; } };
}
const fakeSecrets = { has: () => true, get: async () => '123456:ABC' };
const log = { info() {}, warn() {}, error() {} };

async function reviewItem(db, settings, idea = 'token-basics') {
  const item = createContentItem(db, { title: getIdea(idea).title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea(idea), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  return { item, v };
}

test('telegram: pairing by code, strangers ignored, version-bound approve, reject with reason, /stop', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const bot = fakeBot();
  const tg = createTelegramService({ db, secrets: fakeSecrets, getSettings: () => settingsFor(db), log, client: bot });
  const st = await tg.pair();
  assert.ok(/^\d{6}$/.test(st.pairing.code));
  const msg = (chatId, text) => ({ update_id: 1, message: { chat: { id: chatId, type: 'private' }, text } });

  await tg.handleUpdate(msg(111, '000000'));
  assert.equal(tg.status().paired, false, 'wrong code does not pair');
  await tg.handleUpdate({ message: { chat: { id: 111, type: 'group' }, text: st.pairing.code } });
  assert.equal(tg.status().paired, false, 'group chats are never paired');
  await tg.handleUpdate(msg(111, `/start ${st.pairing.code}`));
  assert.equal(tg.status().paired, true);
  assert.equal(settingsFor(db).notifications.telegram.chatId, '111');

  const before = bot.calls.length;
  await tg.handleUpdate(msg(999, '/stop'));
  assert.equal(bot.calls.length, before, 'a stranger gets no reply at all');
  assert.equal(getOps(db).emergencyStop, false);

  // Review message → approve button bound to this version and QC report.
  const { item } = await reviewItem(db, settings);
  assert.equal(await tg.sendReview(item.id), true);
  const sent = bot.calls.find((c) => c.method === 'sendVideo');
  assert.match(sent.params.caption, /Ready for review/);
  const [approveBtn] = sent.params.reply_markup.inline_keyboard[0];
  const cb = (data, chat = 111) => ({ callback_query: { id: 'cb', data, message: { message_id: 5, chat: { id: chat } } } });

  await tg.handleUpdate(cb(approveBtn.callback_data, 999));
  assert.equal(getItem(db, item.id).state, 'review_required', 'buttons pressed from another chat are refused');

  // A newer version makes the old button stale.
  const v2 = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings, { method: 'sample' }), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v2.id);
  await tg.handleUpdate(cb(approveBtn.callback_data));
  assert.equal(getItem(db, item.id).state, 'review_required', 'stale button does not approve the new version');
  assert.ok(bot.calls.some((c) => c.method === 'answerCallbackQuery' && /newer version/.test(c.params.text)));

  await tg.sendReview(item.id);
  const fresh = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard[0][0];
  await tg.handleUpdate(cb(fresh.callback_data));
  const approved = getItem(db, item.id);
  assert.equal(approved.state, 'approved');
  assert.equal(approved.approved_version_id, v2.id);
  assert.equal(db.get('SELECT reviewer FROM approvals WHERE content_id = ? AND decision = ?', item.id, 'approved').reviewer, 'owner (Telegram)');
  await tg.handleUpdate(cb(fresh.callback_data));
  assert.ok(bot.calls.some((c) => c.method === 'answerCallbackQuery' && /already used/.test(c.params.text)), 'buttons are single-use');

  // Reject asks for a reason; the next message is used as the reason.
  const second = await reviewItem(db, settings, 'agents-explained');
  await tg.sendReview(second.item.id);
  const rej = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard[0][1];
  await tg.handleUpdate(cb(rej.callback_data));
  await tg.handleUpdate(msg(111, 'Hook is too slow'));
  assert.equal(getItem(db, second.item.id).state, 'rejected');
  assert.equal(db.get("SELECT note FROM approvals WHERE content_id = ? AND decision = 'rejected'", second.item.id).note, 'Hook is too slow');

  await tg.handleUpdate(msg(111, '/stop'));
  assert.equal(getOps(db).emergencyStop, true);
  await tg.handleUpdate(msg(111, '/resume'));
  assert.equal(getOps(db).emergencyStop, true, '/resume only asks for confirmation');
  const confirmBtn = bot.calls.filter((c) => c.method === 'sendMessage').at(-1).params.reply_markup.inline_keyboard[0][0];
  await tg.handleUpdate(cb(confirmBtn.callback_data));
  assert.equal(getOps(db).emergencyStop, false);
});

test('telegram: alerts are batched once per window and the bot token never appears in errors or logs', async () => {
  const db = freshDb();
  settingsFor(db, { notifications: { telegram: { enabled: true, chatId: '111' } } });
  const bot = fakeBot();
  const tg = createTelegramService({ db, secrets: fakeSecrets, getSettings: () => settingsFor(db), log, client: bot });
  tg.start({ poll: false });
  try {
    db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('telegram_state', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify({ cursor: new Date(Date.now() - 60_000).toISOString(), pairedAt: nowIso() }), nowIso());
    db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, last_error, created_at, updated_at) VALUES (?, 'content.render', '{}', 'failed', ?, 'FFmpeg exited 1', ?, ?)", newId('job'), nowIso(), nowIso(), nowIso());
    await tg.checkAlerts();
    const alert = bot.calls.find((c) => c.method === 'sendMessage');
    assert.match(alert.params.text, /content\.render.*FFmpeg exited 1/s);
    const n = bot.calls.length;
    await tg.checkAlerts();
    assert.equal(bot.calls.length, n, 'the same failure is not sent twice');
  } finally {
    tg.stop();
  }

  const token = '1234567890:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw1';
  const client = createBotClient({ getToken: async () => token, fetchImpl: async () => { throw new Error(`connect ECONNREFUSED https://api.telegram.org/bot${token}/getMe`); } });
  const err = await client.call('getMe').catch((e) => e);
  assert.ok(!err.message.includes(token), 'token scrubbed from errors');
  assert.ok(!redactString(`token ${token}`).includes(token), 'token redacted from logs');
});

test('CSV: quoted fields, embedded commas/newlines, BOM; output neutralises spreadsheet formulas', () => {
  const rows = parseCsv('﻿a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n\r\n1,2,3');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'line1\nline2'], ['1', '2', '3']]);
  const out = toCsv([['=HYPERLINK("http://evil")', 'ok, fine', '-2+3']]);
  assert.equal(out, `"'=HYPERLINK(""http://evil"")","ok, fine",'-2+3\r\n`);
});

test('native imports: YouTube Studio and Meta exports map to defined metrics; unknown videos are skipped', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { item, v } = await reviewItem(db, settings);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const published = new Date(Date.now() - 3 * 86_400_000).toISOString();
  recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/abcDEF12345' });
  recordManualPost(db, item.id, { platform: 'instagram', url: 'https://www.instagram.com/reel/C9xYz123AbC/' });
  db.run('UPDATE posts SET published_at = ?', published);

  const yt = [
    'Content,Video title,Video publish time,Views,Watch time (hours),Average view duration,Average percentage viewed (%),Likes,Subscribers gained,Impressions',
    'Total,,,"1,700",3.1,0:00:21,71.5,90,4,10000',
    'abcDEF12345,"Tokens, explained",Oct 1 2026,"1,520",2.5,0:00:23,76.4,80,3,9000',
    'zzzOTHER999,Not ours,Sep 2 2026,180,0.6,0:00:12,40,10,1,1000',
  ].join('\n');
  assert.equal(detectPlatform(parseCsv(yt)[0]), 'youtube');
  const r = importNativeCsv(db, { csv: yt });
  assert.equal(r.matchedPosts, 1);
  assert.equal(r.skippedRows, 2);
  assert.ok(r.ignoredColumns.includes('Impressions'));
  const val = (m) => db.get("SELECT value FROM metric_observations WHERE platform = 'youtube' AND metric = ?", m)?.value;
  assert.equal(val('views'), 1520);
  assert.equal(val('estimatedMinutesWatched'), 150);
  assert.equal(val('averageViewDuration'), 23);
  assert.equal(val('averageViewPercentage'), 76.4);

  const ig = 'Post ID,Permalink,Description,Views,Reach,Likes,Shares,Saves,Follows\n1789,https://www.instagram.com/reel/C9xYz123AbC/,"Tokens, explained",2400,1900,120,14,33,5';
  const r2 = importNativeCsv(db, { csv: ig });
  assert.equal(r2.platform, 'instagram');
  assert.equal(r2.matchedPosts, 1);
  assert.equal(db.get("SELECT value FROM metric_observations WHERE platform = 'instagram' AND metric = 'saved'").value, 33);
  assert.throws(() => importNativeCsv(db, { csv: 'foo,bar\n1,2' }), /YouTube Studio or a Meta export/);
});

test('weekly bundle: approved videos get dated folders, a plan and a links sheet that imports back', async () => {
  const days = planWeek([{ id: 'a', plannedDate: '2026-10-07' }, { id: 'b', plannedDate: null }, { id: 'c', plannedDate: '2026-10-07' }], '2026-10-05');
  assert.deepEqual(days.map((d) => [d.id, d.date]), [['b', '2026-10-05'], ['c', '2026-10-06'], ['a', '2026-10-07']]);

  const db = freshDb();
  const settings = settingsFor(db);
  const { item, v } = await reviewItem(db, settings);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const r = await buildWeeklyBundle({ db, settings, actor: 'test' });
  assert.equal(r.videos, 1);
  assert.deepEqual(r.problems, []);
  for (const f of ['WEEK_PLAN.md', 'week_plan.csv', 'posted_urls.csv']) assert.ok(fs.existsSync(path.join(r.dir, f)), f);
  const folder = fs.readdirSync(r.dir).find((f) => /^01_/.test(f));
  assert.ok(fs.existsSync(path.join(r.dir, folder, 'video.mp4')));
  assert.ok(fs.existsSync(path.join(r.dir, folder, 'carousel', '01.png')), 'carousel slides are exported');
  assert.match(fs.readFileSync(path.join(r.dir, 'WEEK_PLAN.md'), 'utf8'), /NOT PUBLISHED/);

  const sheet = fs.readFileSync(path.join(r.dir, 'posted_urls.csv'), 'utf8').replace(/,youtube,\r\n/, ',youtube,https://youtu.be/abcDEF12345\r\n');
  const imp = importPostedUrls(db, sheet);
  assert.equal(imp.recorded, 1);
  assert.equal(imp.skipped, 1);
  assert.equal(getItem(db, item.id).state, 'published');
});

test('carousel: cover + body slides + save slide, every slide fits', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const pkg = packageFromIdea(getIdea('token-basics'), settings);
  const slides = carouselSlides(pkg);
  assert.equal(slides[0].visual.headline, pkg.cover.text);
  assert.equal(slides.at(-1).visual.kicker, 'Save this');
  assert.ok(slides.length >= 3 && slides.length <= 10);
  const dir = path.join(paths.tmp, `car-${Date.now()}`);
  const { files, issues } = writeCarousel({ pkg, settings, dir });
  assert.equal(files.length, slides.length);
  assert.deepEqual(issues, []);
});

test('pruning removes only render folders nobody can use', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { item, v } = await reviewItem(db, settings);
  const oldDir = path.join(paths.media, item.id, 'old');
  fs.mkdirSync(oldDir, { recursive: true });
  fs.writeFileSync(path.join(oldDir, 'final.mp4'), 'x'.repeat(1000));
  const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const v0 = newId('ver');
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 0, '{}', 'h', 'test', ?)", v0, item.id, old);
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?)", newId('rnd'), item.id, v0, oldDir, old);
  db.run('UPDATE renders SET created_at = ? WHERE version_id = ?', old, v.id); // current version: kept even though old
  const r = pruneRenders(db, { olderThanDays: 14 });
  assert.equal(r.removedRenders, 1);
  assert.ok(!fs.existsSync(oldDir));
  assert.ok(fs.existsSync(db.get('SELECT video_path FROM renders WHERE version_id = ?', v.id).video_path), 'current render kept');
});

test('reveal timing: the first point never waits, filler words are not keys, gaps are capped', () => {
  const t = revealTimes({ type: 'flow', heading: 'How AI reads your text', steps: ['Your text', 'Split into tokens', 'Model reads the tokens'] },
    'Language models split your text into small pieces called tokens. A token can be part of a word, and the model reads the tokens.', 9, 4);
  assert.equal(t[0], 0);
  assert.ok(t[1] <= 0.8, `first step at ${t[1]}`);
  for (let i = 1; i < t.length; i += 1) assert.ok(t[i] - t[i - 1] <= 3.01 && t[i] > t[i - 1]);
});

test('approval records production minutes', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { item, v } = await reviewItem(db, settings);
  const a = await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'], minutesSpent: 17.4 });
  assert.equal(a.minutes_spent, 17);
});

test('security hardening: escaped titles, phone approval only for fully shown checks, resume buttons die on /stop, tokens redacted in URLs', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { notifications: { telegram: { enabled: true, chatId: '111' } } });
  const bot = fakeBot();
  const tg = createTelegramService({ db, secrets: fakeSecrets, getSettings: () => settingsFor(db), log, client: bot });
  const cb = (data) => ({ callback_query: { id: 'cb', data, message: { message_id: 5, chat: { id: 111 } } } });
  const msg = (text, chat = 111) => ({ message: { chat: { id: chat, type: 'private' }, text } });

  const { item } = await reviewItem(db, settings);
  db.run('UPDATE content_items SET title = ? WHERE id = ?', '<a href="https://evil.example">re-pair now</a>', item.id);
  await tg.sendReview(item.id);
  const sent = bot.calls.find((c) => c.method === 'sendVideo');
  assert.ok(!sent.params.caption.includes('<a href'), 'titles are escaped in HTML captions');
  await tg.handleUpdate(cb(sent.params.reply_markup.inline_keyboard[0][0].callback_data));
  const confirm = bot.calls.filter((c) => c.method === 'sendMessage').at(-1);
  assert.ok(!confirm.params.text.includes('<a href'), 'and in confirmations');

  // A check that needs links (sources.verified) → no Approve button on the phone.
  const second = await reviewItem(db, settings, 'agents-explained');
  db.run('UPDATE qc_reports SET checks_json = ? WHERE content_id = ?', JSON.stringify([{ id: 'sources.verified', status: 'manual', label: 'Confirm sources', group: 'g', detail: 'open s1' }]), second.item.id);
  await tg.sendReview(second.item.id);
  const kb = bot.calls.filter((c) => c.method === 'sendVideo').at(-1).params.reply_markup.inline_keyboard[0];
  assert.deepEqual(kb.map((b) => b.text), ['✖ Reject']);

  // Resume buttons: dead after a new /stop.
  await tg.handleUpdate(msg('/stop'));
  await tg.handleUpdate(msg('/resume'));
  const oldResume = bot.calls.filter((c) => c.method === 'sendMessage').at(-1).params.reply_markup.inline_keyboard[0][0].callback_data;
  await tg.handleUpdate(msg('/stop'));
  await tg.handleUpdate(cb(oldResume));
  assert.equal(getOps(db).emergencyStop, true, 'an old resume button cannot lift a newer stop');

  // Strangers cannot burn pairing tries with chatter.
  await tg.pair();
  for (let i = 0; i < 6; i += 1) await tg.handleUpdate(msg('hi', 999));
  assert.ok(tg.status().pairing, 'pairing survives non-code messages from strangers');

  const token = '7412345678:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw1';
  assert.ok(!redactString(`GET https://api.telegram.org/bot${token}/getUpdates`).includes(token));
  assert.ok(!redactString('key=AIzaSyA-1234567890abcdefghijklmnopqrst-').includes('AIzaSyA-1234567890abcdefghijklmnopqrst-'));
});

test('native import: a look first writes nothing and names what it found; the same file again adds nothing', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { item, v } = await reviewItem(db, settings);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/abcDEF12345' });
  db.run('UPDATE posts SET published_at = ?', new Date(Date.now() - 3 * 86_400_000).toISOString());
  const count = () => db.get('SELECT COUNT(*) AS n FROM metric_observations').n;
  const audits = () => db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'analytics.native_import'").n;
  const csv = 'Content,Video title,Views,Likes\nTotal,,200,9\nabcDEF12345,Tokens,120,8\nzzzOTHER999,Not ours,80,1';
  const asOf = new Date(Date.now() - 3_600_000).toISOString();
  const before = count();

  const look = importNativeCsv(db, { csv, asOf, dryRun: true });
  assert.equal(count(), before, 'a look writes nothing');
  assert.equal(audits(), 0);
  const title = db.get('SELECT title FROM content_items WHERE id = ?', item.id).title;
  assert.deepEqual([look.matchedPosts, look.observations, look.alreadyThere, look.skippedRows], [1, 2, 0, 2]);
  assert.deepEqual(look.found, [{ title, platform: 'youtube', add: 2, already: 0 }]);

  const added = importNativeCsv(db, { csv, asOf });
  assert.equal(count(), before + 2);
  assert.equal(added.observations, 2);
  const again = importNativeCsv(db, { csv, asOf });
  assert.equal(count(), before + 2, 'the same file does not add a reading twice');
  assert.deepEqual([again.observations, again.alreadyThere], [0, 2]);
  assert.deepEqual(importNativeCsv(db, { csv, asOf, dryRun: true }).found, [{ title, platform: 'youtube', add: 0, already: 2 }]);

  const grown = importNativeCsv(db, { csv: csv.replace('120,8', '150,8'), asOf });
  assert.deepEqual([grown.observations, grown.alreadyThere], [1, 1], 'a number that moved is a new reading');
  const repeated = importNativeCsv(db, { csv: 'Content,Views\nabcDEF12345,900\nabcDEF12345,900', asOf, dryRun: true });
  assert.deepEqual([repeated.observations, repeated.alreadyThere], [1, 1], 'a row twice in one file counts once, in the look too');

  const old = importNativeCsv(db, { csv, asOf: new Date(Date.now() - 30 * 86_400_000).toISOString(), dryRun: true });
  assert.deepEqual([old.observations, old.beforePost, old.skippedRows], [0, 1, 3], 'a day before the post went up is said apart');
});
