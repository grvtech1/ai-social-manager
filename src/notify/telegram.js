// Phone review and alerts through a Telegram bot the owner creates (long polling: no public URL,
// no inbound port). Security model:
//  - one chat only: it is paired by a 6-digit code typed into the bot within 10 minutes;
//    every update from any other chat is ignored without a reply;
//  - buttons carry random single-use tokens bound to one content version and one QC report,
//    so a stale button can never approve a newer edit;
//  - approving from the phone acknowledges exactly the warnings listed in that message.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createBotClient, MAX_VIDEO_BYTES, tgEscape } from './telegram-api.js';
import { alertText, HELP_TEXT, reviewCaption, statusText } from './messages.js';
import { approve, contentDetail, getItem, latestQc, reject } from '../content/store.js';
import { editWaitsChat, waitingEdit } from '../content/waiting-edit.js';
import { getOps, updateOps, updateSettings } from '../core/settings.js';
import { resumeAllowed } from '../jobs/queue.js';
import { spendSummary } from '../core/costs.js';
import { conflict } from '../core/errors.js';
import { nowIso, parseJson, randomToken } from '../core/util.js';
import { safeEqual } from '../web/session.js';
import { addFeedback } from '../learning/ledger.js';
import { TAGS } from '../learning/registry.js';
import { connectionHealth, sendHealthAlerts } from '../ops/health.js';
import { jobPulse, pulseAlerts, sendPulseAlerts } from '../ops/pulse.js';
import { sendBigStoryAlerts } from './big-story.js';
import { SKIPPED_LABEL } from '../publishing/facebook-switch.js';
import { asideIds } from '../content/set-aside.js';

const STATE_KEY = 'telegram_state';
const PAIRING_MS = 10 * 60_000;
const PAIRING_TRIES = 5;
const TOKEN_TTL_MS = 7 * 24 * 3600_000;
const RESUME_TTL_MS = 10 * 60_000;
const REJECT_REASON_MS = 10 * 60_000;
const ALERT_EVERY_MS = 60_000;
const REVIEWER = 'owner (Telegram)';

export function createTelegramService({ db, secrets, getSettings, log, client = null, alertEveryMs = ALERT_EVERY_MS, workerStatus = null, phoneUrl = () => null }) {
  const bot = client ?? createBotClient({ getToken: () => secrets.get('telegram_bot_token') });
  let running = false;
  let abort = null;
  let wakeUp = null;
  let alertTimer = null;

  const readState = () => parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', STATE_KEY)?.value_json, {}) ?? {};
  function writeState(patch) {
    const next = { ...readState(), ...patch };
    db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', STATE_KEY, JSON.stringify(next), nowIso());
    return next;
  }
  const chatId = () => getSettings().notifications.telegram.chatId;
  const paired = () => Boolean(chatId());
  const pairingActive = (st = readState()) => Boolean(st.pairing && new Date(st.pairing.expiresAt).getTime() > Date.now());
  const send = (text, extra = {}) => bot.call('sendMessage', { chat_id: chatId(), text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });

  function sleep(ms) {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      wakeUp = () => {
        clearTimeout(t);
        resolve();
      };
    });
  }

  function newAction(action, contentId = '-', versionId = '-', qcId = null) {
    const token = randomToken(12);
    db.run('INSERT INTO telegram_actions (token, action, content_id, version_id, qc_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', token, action, contentId, versionId, qcId, nowIso());
    return token;
  }

  /** Claim a button token once. Returns the row, or a reason it cannot be used. */
  function claim(token, action) {
    const row = db.get('SELECT * FROM telegram_actions WHERE token = ? AND action = ?', token, action);
    if (!row) return { error: 'This button is not valid any more.' };
    if (row.used_at) return { error: 'This button was already used.' };
    const ttl = action === 'resume' ? RESUME_TTL_MS : TOKEN_TTL_MS;
    if (Date.now() - new Date(row.created_at).getTime() > ttl) return { error: action === 'resume' ? 'This button expired — send /resume again.' : 'This button expired (7 days). Use /queue for a fresh one.' };
    return { row };
  }
  const useAllButtonsFor = (row) => db.run('UPDATE telegram_actions SET used_at = ? WHERE content_id = ? AND version_id = ? AND used_at IS NULL', nowIso(), row.content_id, row.version_id);
  const sendFailures = new Map(); // qcId → failed attempts (stop retrying after 3)

  // ---- outbound -------------------------------------------------------------------------

  async function sendReview(contentId) {
    const d = contentDetail(db, contentId);
    if (d.item.state !== 'review_required' || !d.render?.video_path || !d.qc || d.qc.result === 'fail' || d.qc.render_id !== d.render.id) return false;
    const { caption, phoneApprovable } = reviewCaption(d);
    const rejectButton = { text: '✖ Reject', callback_data: `r:${newAction('reject', contentId, d.version.id, d.qc.id)}` };
    // A second row: his words about the video, kept for learning (src/learning/ledger.js), never sent to any AI.
    const feedbackButton = { text: '💬 Feedback', callback_data: `f:${newAction('feedback', contentId, d.version.id, d.qc.id)}` };
    const reply_markup = { inline_keyboard: [phoneApprovable ? [{ text: '✅ Approve', callback_data: `a:${newAction('approve', contentId, d.version.id, d.qc.id)}` }, rejectButton] : [rejectButton], [feedbackButton]] };
    const size = fs.existsSync(d.render.video_path) ? fs.statSync(d.render.video_path).size : Infinity;
    if (size <= MAX_VIDEO_BYTES) {
      await bot.call('sendVideo', { chat_id: chatId(), caption, parse_mode: 'HTML', supports_streaming: true, width: 1080, height: 1920, duration: Math.round(d.render.duration_s), reply_markup }, { files: { video: { path: d.render.video_path, type: 'video/mp4', name: 'review.mp4' } }, timeoutMs: 180_000 });
    } else {
      await bot.call('sendPhoto', { chat_id: chatId(), caption: `${caption}\n\n(The video is ${(size / 1e6).toFixed(0)} MB, over Telegram's 50 MB limit: watch it on the PC.)`.slice(0, 1024), parse_mode: 'HTML', reply_markup }, { files: { photo: { path: d.render.cover_path, type: 'image/png', name: 'cover.png' } }, timeoutMs: 60_000 });
    }
    return true;
  }

  // Also kept here: a cursor that cannot be written (a full disk) must not send the same news every minute.
  let sentUntil = null;
  let sendFailing = false;

  /** True when the news is dealt with. A text Telegram refuses (400) would fail for ever: one short line stands in. */
  async function deliver(events) {
    try {
      await send(alertText(events));
    } catch (err) {
      if (!sendFailing) log.warn('telegram alert failed', { error: err.message });
      sendFailing = true;
      if (err.httpStatus !== 400) return false;
      const line = events.length === 1 ? '1 thing happened. Open the app to see it.' : `${events.length} things happened. Open the app to see them.`;
      return send(line).then(() => true, (again) => again.httpStatus === 400);
    }
    sendFailing = false;
    return true;
  }

  async function checkAlerts() {
    const s = getSettings();
    if (!running || !paired() || !s.notifications.telegram.enabled) return;
    const st = readState();
    const since = [st.cursor, sentUntil].filter(Boolean).sort().at(-1) ?? nowIso();
    const until = nowIso();
    const n = s.notifications;
    if (n.notifyOnReview) {
      // Not cursor-based: a send that failed (network) is retried on the next tick, up to 3 times.
      const ready = db.all(
        `SELECT q.id, q.content_id FROM content_items c
         JOIN qc_reports q ON q.id = (SELECT id FROM qc_reports WHERE version_id = c.current_version_id ORDER BY created_at DESC LIMIT 1)
         WHERE c.state = 'review_required' AND q.result != 'fail' AND q.created_at > ?
           AND NOT EXISTS (SELECT 1 FROM telegram_actions t WHERE t.qc_id = q.id)`, st.pairedAt ?? until);
      for (const r of ready.filter((x) => (sendFailures.get(x.id) ?? 0) < 3)) {
        await sendReview(r.content_id).catch((err) => {
          sendFailures.set(r.id, (sendFailures.get(r.id) ?? 0) + 1);
          log.warn('telegram review send failed', { error: err.message });
        });
      }
    }
    const events = [];
    if (n.notifyOnFailure) {
      // Fetch all failures in the window (no cap) so nothing is silently dropped.
      // Show the first 8 individually; add a one-line summary for any overflow so the
      // message stays readable and under Telegram's 4096-char limit.
      const MAX_JOB_LINES = 8;
      const allJobs = db.all("SELECT type, status, last_error FROM jobs WHERE status IN ('failed', 'paused') AND updated_at > ? AND updated_at <= ?", since, until);
      for (const j of allJobs.slice(0, MAX_JOB_LINES)) events.push({ kind: 'job', type: j.type, status: j.status, error: j.last_error });
      if (allJobs.length > MAX_JOB_LINES) events.push({ kind: 'more', text: `…and ${allJobs.length - MAX_JOB_LINES} more failed jobs (Operations → Jobs)` });

      const MAX_QC_LINES = 4;
      const allQc = db.all("SELECT c.title, q.checks_json FROM qc_reports q JOIN content_items c ON c.id = q.content_id WHERE q.result = 'fail' AND q.created_at > ? AND q.created_at <= ?", since, until);
      for (const q of allQc.slice(0, MAX_QC_LINES)) {
        events.push({ kind: 'qc_fail', title: q.title, reasons: JSON.parse(q.checks_json).filter((c) => c.status === 'fail').map((c) => c.label).join('; ') });
      }
      if (allQc.length > MAX_QC_LINES) events.push({ kind: 'more', text: `…and ${allQc.length - MAX_QC_LINES} more QC-blocked videos` });

      const MAX_POST_LINES = 8;
      const allPosts = db.all("SELECT p.platform, p.state, p.last_error, c.title FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.state IN ('failed', 'needs_reconciliation', 'held_for_review', 'missed') AND p.updated_at > ? AND p.updated_at <= ? AND COALESCE(p.last_error, '') NOT LIKE ?", since, until, `${SKIPPED_LABEL}%`); // a post skipped on purpose (Facebook switch off) is not a problem
      for (const p of allPosts.slice(0, MAX_POST_LINES)) events.push({ kind: 'post', platform: p.platform, state: p.state, error: p.last_error, title: p.title });
      if (allPosts.length > MAX_POST_LINES) events.push({ kind: 'more', text: `…and ${allPosts.length - MAX_POST_LINES} more post problems` });
    }
    // The second backup copy (Google Drive / OneDrive folder) failed: the laptop copy is fine, but a copy that keeps
    // failing quietly would leave him with no off-laptop backup without knowing it. On purpose NOT behind
    // notifyOnFailure: switching off job-failure alerts must not silence a broken backup.
    for (const r of db.all("SELECT data_json FROM reports WHERE kind = 'backup_copy_failed' AND created_at > ? AND created_at <= ?", since, until)) {
      events.push({ kind: 'backup_copy', ...parseJson(r.data_json, {}) });
    }
    for (const r of db.all("SELECT data_json FROM reports WHERE kind = 'numbers_due' AND created_at > ? AND created_at <= ?", since, until)) {
      events.push({ kind: 'numbers_due', items: parseJson(r.data_json, {}).items ?? [] });
    }
    // "Aaj ka plan" each morning (src/planning/brief.js), while he keeps it on (Setup → notifications).
    if (n.dailyBrief) {
      for (const r of db.all("SELECT data_json FROM reports WHERE kind = 'daily_brief' AND created_at > ? AND created_at <= ?", since, until)) {
        events.push({ kind: 'daily_brief', brief: parseJson(r.data_json, {}) });
      }
    }
    for (const b of db.all("SELECT data_json FROM reports WHERE kind = 'weekly_bundle' AND created_at > ? AND created_at <= ?", since, until)) {
      events.push({ kind: 'bundle', ...parseJson(b.data_json, {}) });
    }
    // AI Edit stopped while processing an uploaded take: lines he has not decided are in no take.
    // Not behind notifyOnFailure — this is a decision prompt, not a failure alert.
    for (const r of db.all("SELECT data_json FROM reports WHERE kind = 'aiedit_waiting' AND created_at > ? AND created_at <= ?", since, until)) {
      events.push({ kind: 'aiedit_waiting', ...parseJson(r.data_json, {}) });
    }
    if (n.notifyOnPublish) {
      for (const p of db.all("SELECT p.platform, p.remote_url, c.title FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.state = 'published' AND p.published_at > ? AND p.published_at <= ? LIMIT 10", since, until)) {
        events.push({ kind: 'published', platform: p.platform, title: p.title, url: p.remote_url });
      }
    }
    // The cursor moves only past news that reached him: a send that failed comes again at the next check.
    if (!events.length || await deliver(events)) {
      sentUntil = until;
      try {
        writeState({ cursor: until });
      } catch (err) {
        log.warn('telegram: how far the news went could not be saved', { error: err.message });
      }
    }
    // Each block is isolated: one failure must not prevent the others from running.
    // Failures are suppressed here (already logged inside sendHealthAlerts/sendPulseAlerts or below)
    // so the recurring setInterval does not fill the log with the same error 1,440 times a day.
    try {
      const health = connectionHealth(db, secrets, getSettings(), { workerStatus });
      await sendHealthAlerts(db, health, (text) => send(text), { base: phoneUrl() });
    } catch (err) {
      log.warn('health alerts failed', { error: err.message });
    }
    try {
      const pulse = jobPulse(db);
      await sendPulseAlerts(db, pulseAlerts(pulse), (text) => send(text));
    } catch (err) {
      log.warn('pulse alerts failed', { error: err.message });
    }
    // A story that just entered the Ideas "Badi khabar" lane: one message per story (src/notify/big-story.js).
    try {
      await sendBigStoryAlerts(db, (text) => send(text), { log });
    } catch (err) {
      log.warn('badi khabar alerts failed', { error: err.message });
    }
  }

  // ---- inbound --------------------------------------------------------------------------

  async function handlePairing(msg) {
    const st = readState();
    if (!pairingActive(st)) return;
    const code = String(msg.text ?? '').replace(/^\/start\s*/i, '').trim();
    if (!safeEqual(code, st.pairing.code)) {
      const tries = (st.pairing.tries ?? 0) + 1;
      writeState({ pairing: tries >= PAIRING_TRIES ? null : { ...st.pairing, tries } });
      await bot.call('sendMessage', { chat_id: msg.chat.id, text: tries >= PAIRING_TRIES ? 'Too many wrong codes. Start pairing again from the dashboard.' : 'That code does not match. Check Setup → Publishing (Phone review).' });
      return;
    }
    updateSettings(db, { notifications: { telegram: { enabled: true, chatId: String(msg.chat.id) } } }, REVIEWER);
    writeState({ pairing: null, cursor: nowIso(), pairedAt: nowIso(), pendingReject: null, pendingFeedback: null });
    db.audit(REVIEWER, 'telegram.paired', null, { chat: chatHint(String(msg.chat.id)) });
    await send(`Paired ✓ This chat now gets videos to review and alerts.\n\n${HELP_TEXT}`);
  }

  async function handleCommand(text) {
    const cmd = text.split(/[\s@]/)[0].toLowerCase();
    if (cmd === '/status') return send(statusText(statusData()));
    if (cmd === '/queue') {
      const aside = asideIds(db);
      const items = db.all("SELECT id, title FROM content_items WHERE state = 'review_required' ORDER BY updated_at ASC").filter((i) => !aside.has(i.id)).slice(0, 5);
      if (!items.length) return send('Nothing is waiting for review.');
      const rows = items.map((i) => [{ text: `▶ ${i.title.slice(0, 50)}`, callback_data: `s:${newAction('send', i.id)}` }]);
      return send(`${items.length} waiting for review. Tap one to get the video:`, { reply_markup: { inline_keyboard: rows } });
    }
    if (cmd === '/stop') {
      updateOps(db, { emergencyStop: true }, REVIEWER);
      db.run("UPDATE telegram_actions SET used_at = ? WHERE action = 'resume' AND used_at IS NULL", nowIso()); // old "resume" buttons die
      log.warn('emergency stop ON (from Telegram)');
      return send('⛔ Emergency stop is ON. Nothing will be published until you /resume (or turn it off in Operations).');
    }
    if (cmd === '/resume') {
      if (!getOps(db).emergencyStop) return send('The emergency stop is already off.');
      return send('Lift the emergency stop? Scheduled, approved posts will publish again.', { reply_markup: { inline_keyboard: [[{ text: 'Yes, resume publishing', callback_data: `R:${newAction('resume')}` }]] } });
    }
    return send(HELP_TEXT);
  }

  async function handleMessage(msg) {
    if (msg.chat?.type !== 'private') return;
    const looksLikeCode = /^(\/start\s+)?\d{6}$/i.test(String(msg.text ?? '').trim());
    if (pairingActive() && looksLikeCode) return handlePairing(msg); // also re-pairing the same chat
    if (!paired() || String(msg.chat.id) !== chatId()) return; // strangers: no reply, no pairing tries used
    const text = String(msg.text ?? '').trim();
    const st = readState();
    const pending = st.pendingReject && new Date(st.pendingReject.until).getTime() > Date.now() ? st.pendingReject : null;
    if (pending && (!text.startsWith('/') || text === '/skip')) {
      writeState({ pendingReject: null });
      const item = getItem(db, pending.contentId);
      if (item.current_version_id !== pending.versionId) return send('A newer version exists, so nothing was rejected.');
      // Spend the buttons first: a crash after this can never leave a live button behind.
      useAllButtonsFor({ content_id: pending.contentId, version_id: pending.versionId });
      reject(db, pending.contentId, { reason: text === '/skip' || !text ? 'Rejected from phone (no reason given)' : text.slice(0, 500), reviewer: REVIEWER });
      return send(`Rejected: ${tgEscape(item.title)}. The reason is kept for the next draft.`);
    }
    const pendingFb = st.pendingFeedback && new Date(st.pendingFeedback.until).getTime() > Date.now() ? st.pendingFeedback : null;
    if (pendingFb && (!text.startsWith('/') || text === '/skip')) {
      writeState({ pendingFeedback: null });
      if (text === '/skip' || !text) return send('OK, nothing saved.');
      const fb = addFeedback(db, { source: 'telegram', contentId: pendingFb.contentId, versionId: pendingFb.versionId, text: text.slice(0, 2000) });
      const understood = fb.tags.filter((t) => t.tag !== 'pace_unsure').map((t) => TAGS[t.tag]).filter(Boolean).join(', ');
      return send(fb.ask
        ? `Saved${understood ? ` (${tgEscape(understood)})` : ''}. Could not fully interpret it: open 💬 Feedback on that video in the dashboard to pick a tag.`
        : `Saved${understood ? `: ${tgEscape(understood)}` : ''}. Rules are in the dashboard → Reports & learning → Rules.`);
    }
    return handleCommand(text);
  }

  async function handleCallback(cq) {
    const answer = (text) => bot.call('answerCallbackQuery', { callback_query_id: cq.id, text: text.slice(0, 190) }).catch(() => {});
    if (!paired() || String(cq.message?.chat?.id) !== chatId()) return answer('Not allowed.');
    const [kind, token] = String(cq.data ?? '').split(':');
    const action = { a: 'approve', r: 'reject', s: 'send', R: 'resume', f: 'feedback' }[kind];
    const { row, error } = action ? claim(token, action) : { error: 'Unknown button.' };
    if (error) return answer(error);
    const clearButtons = () => bot.call('editMessageReplyMarkup', { chat_id: chatId(), message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});

    if (action === 'resume') {
      db.run('UPDATE telegram_actions SET used_at = ? WHERE token = ?', nowIso(), token);
      resumeAllowed(db, updateOps(db, { emergencyStop: false }, REVIEWER), ['publishing']);
      log.warn('emergency stop off (from Telegram)');
      await clearButtons();
      await answer('Publishing resumed');
      return send('▶ Emergency stop lifted. Approved, scheduled posts will publish.');
    }
    if (action === 'send') {
      db.run('UPDATE telegram_actions SET used_at = ? WHERE token = ?', nowIso(), token);
      await answer('Sending…');
      return (await sendReview(row.content_id)) ? null : send('That video is no longer waiting for review (or QC is still running).');
    }
    if (action === 'feedback') {
      // Feedback is about the video he watched, so a newer version does not stop it; the button works once.
      db.run('UPDATE telegram_actions SET used_at = ? WHERE token = ?', nowIso(), token);
      const watched = getItem(db, row.content_id);
      // One question open at a time: this cancels a reject question still waiting for its reason, so his feedback can
      // never be taken as a reason to reject (security review, 18 Oct).
      writeState({ pendingFeedback: { contentId: row.content_id, versionId: row.version_id, until: new Date(Date.now() + REJECT_REASON_MS).toISOString() }, pendingReject: null });
      await answer('Write your thoughts…');
      return send(`What did you think of “${tgEscape(watched.title)}”? Write in your own words (this does not go to any AI), or /skip.`, { reply_markup: { force_reply: true } });
    }
    const item = getItem(db, row.content_id);
    if (item.current_version_id !== row.version_id) return answer('A newer version exists — use the latest message.');
    const qc = latestQc(db, row.version_id);
    if (!qc || qc.id !== row.qc_id) return answer('QC ran again since this message — a fresh one will follow.');

    if (action === 'reject') {
      // One question open at a time: asking why to reject cancels a feedback question still open (and the reverse).
      writeState({ pendingReject: { contentId: row.content_id, versionId: row.version_id, until: new Date(Date.now() + REJECT_REASON_MS).toISOString() }, pendingFeedback: null });
      await answer('Why?');
      return send(`Why reject “${tgEscape(item.title)}”? Reply with a short reason (it improves the next draft), or /skip.`, { reply_markup: { force_reply: true } });
    }
    try {
      const d = contentDetail(db, row.content_id);
      if (!reviewCaption(d).phoneApprovable) return answer("Some checks need the dashboard — approve in the app (on the laptop or in the phone's browser).");
      const waits = waitingEdit(db, row.content_id);
      if (waits) return answer(editWaitsChat(waits)); // his buttons stay: the same press works once nothing waits
      const acknowledged = qc.checks.filter((c) => c.status === 'warn' || c.status === 'manual').map((c) => c.id);
      // Spend every button for this version first, so a crash mid-approval can never leave a
      // live Reject button on an approved video. If approval fails, /queue sends fresh ones.
      useAllButtonsFor(row);
      await approve(db, row.content_id, { versionId: row.version_id, acknowledged, reviewer: REVIEWER, note: 'Approved from phone' });
      await clearButtons();
      await answer('Approved ✓');
      return send(`✅ Approved: ${tgEscape(item.title)}. It goes into the next weekly bundle, or schedule it from the dashboard.`);
    } catch (err) {
      return answer(`Not approved: ${err.message} — use /queue for fresh buttons`);
    }
  }

  async function handleUpdate(u) {
    if (u.message) await handleMessage(u.message);
    else if (u.callback_query) await handleCallback(u.callback_query);
  }

  async function pollLoop() {
    let backoff = 5_000;
    while (running) {
      const st = readState();
      if (!secrets.has('telegram_bot_token') || (!paired() && !pairingActive(st))) {
        await sleep(15_000);
        continue;
      }
      abort = new AbortController();
      try {
        const updates = await bot.call('getUpdates', { offset: st.offset ?? 0, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { signal: abort.signal, timeoutMs: 40_000 });
        for (const u of updates) {
          writeState({ offset: u.update_id + 1 }); // at-most-once: a crash never replays a button
          await handleUpdate(u).catch((err) => log.warn('telegram update failed', { error: err.message }));
        }
        if (st.lastError) writeState({ lastError: null });
        backoff = 5_000;
      } catch (err) {
        if (!running) break;
        try {
          writeState({ lastError: `${err.message}${err.hint ? ` — ${err.hint}` : ''}` });
        } catch {
          // a write that fails (a full disk) must not end this loop
        }
        if (err.httpStatus === 409) await bot.call('deleteWebhook', {}).catch(() => {});
        await sleep(err.httpStatus === 401 ? 5 * 60_000 : backoff);
        backoff = Math.min(backoff * 2, 120_000);
      }
    }
  }

  function statusData() {
    const s = getSettings();
    const n = (sql) => db.get(sql).n;
    const aside = asideIds(db); // what he set aside is in no number, as on Home
    const inState = (state) => db.all('SELECT id FROM content_items WHERE state = ?', state).filter((r) => !aside.has(r.id)).length;
    return {
      ops: getOps(db),
      counts: {
        review: inState('review_required'),
        approved: inState('approved'),
        scheduled: n("SELECT COUNT(*) AS n FROM posts WHERE state IN ('scheduled', 'scheduled_remote', 'pending')"),
      },
      next: db.get("SELECT p.platform, p.scheduled_at, c.title FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.state IN ('scheduled', 'scheduled_remote', 'pending') AND p.scheduled_at IS NOT NULL ORDER BY p.scheduled_at LIMIT 1"),
      failed24h: db.get("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('failed', 'paused') AND updated_at > ?", new Date(Date.now() - 24 * 3600_000).toISOString()).n,
      spend: spendSummary(db, s.publishing.timezone),
      tz: s.publishing.timezone,
    };
  }

  return {
    start({ poll = true } = {}) {
      if (running) return;
      running = true;
      if (poll) pollLoop().catch((err) => log.error('telegram loop stopped', { error: err.message }));
      alertTimer = setInterval(() => checkAlerts().catch((err) => log.warn('telegram alerts failed', { error: err.message })), alertEveryMs);
    },
    stop() {
      running = false;
      abort?.abort();
      wakeUp?.();
      clearInterval(alertTimer);
    },
    status() {
      const st = readState();
      return {
        tokenConfigured: secrets.has('telegram_bot_token'),
        botUsername: st.botUsername ?? null,
        paired: paired(),
        chatHint: paired() ? chatHint(chatId()) : null,
        pairing: pairingActive(st) ? { code: st.pairing.code, expiresAt: st.pairing.expiresAt } : null,
        lastError: st.lastError ?? null,
        polling: running,
      };
    },
    async pair() {
      if (!secrets.has('telegram_bot_token')) throw conflict('Paste the bot token first', 'Setup → Secrets → Telegram bot token.');
      const me = await bot.call('getMe');
      await bot.call('deleteWebhook', {}).catch(() => {});
      const code = String(crypto.randomInt(100000, 1000000));
      writeState({ botUsername: me.username, pairing: { code, expiresAt: new Date(Date.now() + PAIRING_MS).toISOString(), tries: 0 }, lastError: null });
      db.audit('owner', 'telegram.pairing_started', null, { bot: me.username });
      wakeUp?.();
      return this.status();
    },
    unpair() {
      updateSettings(db, { notifications: { telegram: { enabled: false, chatId: '' } } }, 'owner');
      db.run('UPDATE telegram_actions SET used_at = ? WHERE used_at IS NULL', nowIso());
      writeState({ pairing: null, pendingReject: null, pendingFeedback: null });
      db.audit('owner', 'telegram.unpaired', null);
      return this.status();
    },
    async test() {
      if (!paired()) throw conflict('Pair your phone first');
      await send('Test from AI Social Manager ✓ Notifications are working.');
      return { sent: true };
    },
    sendReview,
    checkAlerts,
    handleUpdate, // exported for tests
  };
}

function chatHint(id) {
  const s = String(id);
  return s.length > 4 ? `…${s.slice(-4)}` : s;
}
