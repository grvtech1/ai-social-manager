// Comment → DM: when someone comments a keyword under a Reel (e.g. "plus"), they get
// his message as an Instagram private reply (DM). One DM per comment, only within 7 days,
// Instagram only. He switches each rule on/off; nothing sends until he does.
import { instagramCommentsPage, instagramPrivateReply, instagramReply, instagramToken } from '../publishing/instagram.js';
import { getAccount } from '../publishing/oauth.js';
import { getOps } from '../core/settings.js';
import { classifyComment } from './comments.js';
import { invalid, notFound, MissingRequirementError } from '../core/errors.js';
import { newId, nowIso, parseJson, truncate } from '../core/util.js';

const COMMENT_SCOPE = 'instagram_business_manage_comments';
// Instagram's 7-day DM window, with a 10-min margin so a comment near the edge is not skipped
// due to clock drift.
const DM_WINDOW_MS = 7 * 86400_000 - 10 * 60_000;
// A 'sending' row older than 10 min means the app stopped mid-send: mark it failed.
const STALE_SENDING_MS = 10 * 60_000;
// Read at most this many comment pages per post in one run (50 comments/page × 10 = 500).
const MAX_PAGES_PER_POST = 10;
// Posts up to 3 days old are always checked; 3–30 days are checked every 30 min.
const ALWAYS_CHECK_MS = 3 * 86400_000;
const PERIODIC_CHECK_MS = 30 * 60_000;
// Instagram takes a DM text of up to 1000 bytes (an emoji or a Hindi letter is 3-4 of them).
const MESSAGE_MAX_BYTES = 1000;
// A keyword comment that carries a link is a bot's, not a viewer asking. ("DM me" is exactly what a viewer asking
// writes, so the comment triage's spam words are not used here; only abuse and links are left out.)
const LINK = /(https?:\/\/|www\.)/i;

// --- normalizeKeywords ---

/** Trim, NFKC-lowercase, deduplicate, and validate 1–5 keywords (2–30 Unicode letters/digits). */
export function normalizeKeywords(list) {
  if (!Array.isArray(list) || list.length === 0) throw invalid('At least one keyword is required');
  if (list.length > 5) throw invalid('At most 5 keywords are allowed');
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const k = String(raw ?? '').normalize('NFKC').trim().toLowerCase();
    if (k.length < 2) throw invalid(`Keyword "${raw}" is too short (minimum 2 characters)`);
    if (k.length > 30) throw invalid(`Keyword "${raw}" is too long (maximum 30 characters)`);
    // Allow Unicode letters, digits (including Devanagari), and hyphens as connectors.
    // Reject anything that is purely punctuation or spaces.
    if (!/[\p{L}\p{N}]/u.test(k)) throw invalid(`Keyword "${raw}" must contain at least one letter or digit`);
    if (!seen.has(k)) { seen.add(k); out.push(k); }
  }
  return out;
}

// --- matchesKeyword ---

/**
 * True when the comment text contains one of the keywords as a whole word.
 * "whole word" means the keyword is not immediately preceded or followed by a Unicode letter or digit.
 * Case-insensitive; handles emoji, punctuation, and mentions naturally.
 */
export function matchesKeyword(text, keywords) {
  if (!keywords.length) return false;
  const t = String(text ?? '').normalize('NFKC').toLowerCase();
  for (const kw of keywords) {
    // Find every occurrence of the keyword, then check its neighbours.
    let i = 0;
    while (i <= t.length - kw.length) {
      const idx = t.indexOf(kw, i);
      if (idx < 0) break;
      const before = idx > 0 ? t[idx - 1] : null;
      const after = idx + kw.length < t.length ? t[idx + kw.length] : null;
      const prevOk = before === null || !/[\p{L}\p{N}]/u.test(before);
      const nextOk = after === null || !/[\p{L}\p{N}]/u.test(after);
      if (prevOk && nextOk) return true;
      i = idx + 1;
    }
  }
  return false;
}

// --- saveKeywordRule ---

/**
 * Upsert the one rule for this content item (UNIQUE(content_id, 'instagram')).
 * Validates keywords, message length, and publicReply length.
 * Clears any existing `problem` (he fixed it by saving again).
 */
export function saveKeywordRule(db, { contentId, keywords, message, publicReply = null, enabled = false, everyComment = false }) {
  const item = db.get('SELECT id FROM content_items WHERE id = ?', contentId);
  if (!item) throw notFound('Content item');
  // "Every comment": any comment gets the DM, so keywords are optional (kept if he gave some).
  const every = everyComment === true;
  const kws = every && (!Array.isArray(keywords) || keywords.length === 0) ? [] : normalizeKeywords(keywords);
  const msg = String(message ?? '');
  if (msg.length < 2) throw invalid('Message must be at least 2 characters');
  if (msg.length > 900) throw invalid('Message must be at most 900 characters');
  if (Buffer.byteLength(msg, 'utf8') > MESSAGE_MAX_BYTES) throw invalid('Message is too long for an Instagram DM (1000 bytes: emoji and Hindi letters count 3-4 each)');
  const pub = publicReply != null ? String(publicReply) : null;
  if (pub !== null && pub.length > 300) throw invalid('Public reply must be at most 300 characters');
  const now = nowIso();
  const existing = db.get('SELECT id FROM keyword_dm_rules WHERE content_id = ? AND platform = ?', contentId, 'instagram');
  if (existing) {
    db.run(
      `UPDATE keyword_dm_rules SET keywords_json = ?, message = ?, public_reply = ?, enabled = ?, every_comment = ?, problem = NULL, updated_at = ? WHERE id = ?`,
      JSON.stringify(kws), msg, pub, enabled ? 1 : 0, every ? 1 : 0, now, existing.id
    );
    db.audit('owner', 'keyword_dm.rule', contentId, { action: 'update', keywords: kws, enabled, everyComment: every });
    return db.get('SELECT * FROM keyword_dm_rules WHERE id = ?', existing.id);
  }
  const id = newId('kdr');
  db.run(
    `INSERT INTO keyword_dm_rules (id, content_id, platform, keywords_json, message, public_reply, enabled, every_comment, checked_json, created_at, updated_at)
     VALUES (?, ?, 'instagram', ?, ?, ?, ?, ?, '{}', ?, ?)`,
    id, contentId, JSON.stringify(kws), msg, pub, enabled ? 1 : 0, every ? 1 : 0, now, now
  );
  db.audit('owner', 'keyword_dm.rule', contentId, { action: 'create', keywords: kws, enabled, everyComment: every });
  return db.get('SELECT * FROM keyword_dm_rules WHERE id = ?', id);
}

// --- keywordDmView ---

/** Rule, send counts by status, last 20 sends, and this item's published Instagram posts. */
export function keywordDmView(db, contentId) {
  const rule = db.get('SELECT * FROM keyword_dm_rules WHERE content_id = ? AND platform = ?', contentId, 'instagram');
  const counts = rule ? Object.fromEntries(
    db.all('SELECT status, COUNT(*) as n FROM keyword_dm_sends WHERE rule_id = ? GROUP BY status', rule.id).map((r) => [r.status, r.n])
  ) : {};
  const recentSends = rule ? db.all(
    "SELECT commenter_username, sent_at, created_at, status, reason FROM keyword_dm_sends WHERE rule_id = ? ORDER BY created_at DESC LIMIT 20",
    rule.id
  ) : [];
  const posts = db.all(
    "SELECT id, remote_id, published_at FROM posts WHERE content_id = ? AND platform = 'instagram' AND state = 'published' AND remote_id IS NOT NULL",
    contentId
  );
  return { rule, counts, recentSends, posts };
}

/** His recent videos (scripted onwards), each with its Comment → DM rule and Instagram post, newest first. */
export function keywordDmList(db, { limit = 30 } = {}) {
  // A video whose rule is on is always listed (its off switch must stay in reach), however old or cancelled it is.
  const items = db.all("SELECT id, title, state, updated_at FROM content_items WHERE (state NOT IN ('cancelled', 'idea', 'researched') AND id IN (SELECT id FROM content_items WHERE state NOT IN ('cancelled', 'idea', 'researched') ORDER BY updated_at DESC LIMIT ?)) OR id IN (SELECT content_id FROM keyword_dm_rules WHERE enabled = 1) ORDER BY updated_at DESC", limit);
  return items.map((item) => ({ ...item, ...keywordDmView(db, item.id) }));
}

// --- runKeywordDms ---

// Instagram's codes for "this token or app may not do that": the account's problem, not the comment's. The comment
// stays eligible (no row) and the rule waits for him (its `problem` shows until he saves the rule again).
const ACCOUNT_CODES = new Set([3, 10, 190, 200]);
// This many failed DMs in a row stop the run and hold the rule: a cause that hits every DM (a refused link, a
// permission Instagram names another way) must not use up every viewer's one message.
const FAIL_STREAK_STOP = 3;
// No public reply under a pitch (the comment triage's spam) or a comment naming another account: under his name it
// would look like an endorsement. The DM itself still goes (the viewer asked for it).
const MENTION = /(^|\s)@[\w.]{2,}/;
const DAY_MS = 86400_000;

const isAccountError = (err) => err?.name === 'MissingRequirementError' || ACCOUNT_CODES.has(err?.details?.graphCode);

/** Why no DM may go out now (the emergency stop or the publishing pause), else null. */
function heldBy(db) {
  const ops = getOps(db);
  if (ops.emergencyStop) return 'Emergency stop is ON — no DM is sent';
  if (ops.paused.publishing) return 'Publishing is paused — no DM is sent';
  return null;
}

/** The rules a run works on: his enabled rules with no problem waiting for him (a check: that one video's rule). */
function rulesFor(db, contentId, dryRun) {
  if (dryRun && contentId) return db.all("SELECT * FROM keyword_dm_rules WHERE content_id = ? AND platform = 'instagram'", contentId);
  const sql = "SELECT * FROM keyword_dm_rules WHERE platform = 'instagram' AND enabled = 1 AND problem IS NULL";
  return contentId ? db.all(`${sql} AND content_id = ?`, contentId) : db.all(sql);
}

/** DM attempts since `iso`, across every rule: what the hourly and daily limits count.
 * Reads from keyword_dm_attempts so retryable/account failures (whose keyword_dm_sends row is
 * deleted so the comment stays eligible) still use up their slot in the caps. */
const attemptsSince = (db, iso) => db.get('SELECT COUNT(*) AS n FROM keyword_dm_attempts WHERE at >= ?', iso)?.n ?? 0;

/**
 * The job: poll each enabled rule's published Instagram posts for keyword comments and DM the commenters. One DM per
 * comment (UNIQUE comment_id). Every attempt, failed or not, counts towards the run, hour and day limits and is
 * followed by the gap. Before each DM the stop, the publishing pause, the Setup switch (`stillOn`) and the rule itself
 * are read again. Returns { sent, failed, skipped, checkedPosts, problems, wouldSend? }.
 */
export async function runKeywordDms({ db, secrets, settings, log = () => {}, now = new Date(), dryRun = false, contentId = null, wait = null, stillOn = () => true }) {
  const kdm = settings.community?.keywordDm ?? {};
  if (!dryRun && !kdm.enabled) return { skipped: 'Comment → DM is off (Setup → Advanced)' };
  const held = heldBy(db);
  if (held) return { skipped: held };

  // A check (dry run) only reports: it never writes a problem on a rule.
  const flag = (problem) => {
    if (!dryRun) _setProblemOnEnabledRules(db, contentId, problem);
  };
  const account = getAccount(db, 'instagram');
  if (account.status !== 'connected') {
    flag('Instagram is not connected. Connect it on the Publishing page.');
    return { skipped: 'Instagram is not connected', problems: 1 };
  }
  if (!account.scopes.includes(COMMENT_SCOPE)) {
    flag('Instagram needs the comments permission. Turn on "Comment → DM" in Setup → Advanced, then reconnect Instagram on the Publishing page.');
    return { skipped: 'Instagram account is missing the comments permission', problems: 1 };
  }
  let token;
  try {
    token = (await instagramToken({ db, secrets })).access_token;
  } catch (err) {
    flag(err.message + (err.hint ? ` — ${err.hint}` : ''));
    return { skipped: err.message, problems: 1 };
  }
  if (!dryRun) _recoverStaleSending(db, now);

  const run = {
    db, log, now, dryRun, wait, stillOn, token,
    version: settings.publishing?.instagram?.graphVersion ?? 'v26.0',
    accountId: account.account_id,
    accountName: account.account_name,
    limits: { perRun: kdm.maxPerRun ?? 15, perHour: kdm.maxPerHour ?? 100, perDay: kdm.maxPerDay ?? 300, gapMs: Math.max(1, kdm.gapSeconds ?? 3) * 1000 },
    hourAgo: new Date(now.getTime() - 3600_000).toISOString(),
    dayAgo: new Date(now.getTime() - DAY_MS).toISOString(),
    totals: { sent: 0, failed: 0, skipped: 0, checkedPosts: 0, attempts: 0 },
    streak: 0,
    problems: [],
    wouldSend: [],
    stop: false,
  };
  for (const rule of rulesFor(db, contentId, dryRun)) {
    if (run.stop) break;
    await runRule(run, rule);
  }
  const { sent, failed, skipped, checkedPosts } = run.totals;
  const result = { sent, failed, skipped, checkedPosts, problems: run.problems.length ? run.problems : undefined };
  // Instagram's ids for viewers stay here: the check shows him usernames and comment excerpts only.
  if (dryRun) result.wouldSend = run.wouldSend.map(({ username, text }) => ({ username, text }));
  return result;
}

/** Room for one more DM attempt in this run, this hour and today. */
function budgetLeft(run) {
  const { db, limits, totals } = run;
  return totals.attempts < limits.perRun && attemptsSince(db, run.hourAgo) < limits.perHour && attemptsSince(db, run.dayAgo) < limits.perDay;
}

/** One rule: its published Instagram posts, newest first (with the budget short, the post people comment on now). */
async function runRule(run, rule) {
  const { db, now, dryRun } = run;
  const posts = db.all(
    "SELECT * FROM posts WHERE content_id = ? AND platform = 'instagram' AND state = 'published' AND remote_id IS NOT NULL ORDER BY published_at DESC, created_at DESC",
    rule.content_id,
  ).filter((p) => /^\d+$/.test(p.remote_id));
  let checked = parseJson(rule.checked_json, {});
  for (const post of posts) {
    if (run.stop || (!dryRun && !budgetLeft(run))) {
      run.stop = true;
      return;
    }
    const age = now.getTime() - new Date(post.published_at ?? post.created_at).getTime();
    // Posts up to 3 days old every run; 3-30 days old every 30 min; older never.
    if (age > 30 * DAY_MS) continue;
    const lastCheck = checked[post.remote_id] ? new Date(checked[post.remote_id]).getTime() : 0;
    if (age > ALWAYS_CHECK_MS && now.getTime() - lastCheck < PERIODIC_CHECK_MS) continue;
    run.totals.checkedPosts += 1;
    try {
      await runPost(run, rule, post);
      // This post's last check, kept with the other posts' of the same rule.
      if (!dryRun) {
        checked = { ...checked, [post.remote_id]: nowIso() };
        db.run('UPDATE keyword_dm_rules SET checked_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(checked), nowIso(), rule.id);
      }
    } catch (err) {
      run.log(`keyword-dm: error checking ${post.remote_id}: ${err.message}`, null, 'warn');
      // Surface every fetch failure so the job result and "Check now" dry run show it rather
      // than looking like a clean empty check.
      run.problems.push({ postId: post.remote_id, problem: err.message });
      if (isAccountError(err)) {
        // Token expired or permission revoked: hold the rule exactly as a DM account error does
        // so the Community tab shows it; the comment stays eligible for the next run.
        // A "Check now" dry run only reports: it never changes the rule (it can run from the phone).
        if (!run.dryRun) holdRule(run, rule, `Instagram could not read comments: ${truncate(err.message, 160)}. Reconnect Instagram on the Publishing page, then save this rule again.`);
        run.stop = true;
      } else if (err.retryable) {
        // Instagram asked to wait (or did not answer): the other posts would ask the same account again.
        run.stop = true;
      }
    }
  }
}

/** One post: up to MAX_PAGES_PER_POST pages of comments, each matching comment decided and maybe DMed. */
async function runPost(run, rule, post) {
  const keywords = parseJson(rule.keywords_json, []);
  // "Every comment": no keyword needed; onComment still leaves out links, his own comments and repeat commenters.
  const everyComment = rule.every_comment === 1;
  let after = null;
  for (let page = 1; !run.stop && page <= MAX_PAGES_PER_POST; page += 1) {
    const got = await instagramCommentsPage({ token: run.token, version: run.version, mediaId: post.remote_id, after });
    for (const c of got.comments) {
      if (run.stop) return;
      if (everyComment || matchesKeyword(c.text, keywords)) await onComment(run, rule, post, c);
    }
    if (!got.after) return;
    if (page === MAX_PAGES_PER_POST) run.log(`keyword-dm: ${post.remote_id} has more than ${MAX_PAGES_PER_POST * 50} comments; each run reads the first ${MAX_PAGES_PER_POST} pages only`, null, 'warn');
    after = got.after;
  }
}

/** Why this matching comment gets no DM (its row's reason), or null when it should get one. */
function whyNot(run, rule, post, c) {
  const { db, now } = run;
  if (now.getTime() - new Date(c.publishedAt).getTime() > DM_WINDOW_MS) return 'older than 7 days';
  // Abuse or a link (see LINK).
  const kind = classifyComment(c.text);
  if (kind === 'sensitive') return 'flagged:sensitive';
  if (LINK.test(c.text)) return 'flagged:link';
  // With a keyword, "plus dm me" is a viewer asking. With "every comment" no keyword shows intent, so a pitch ("DM me",
  // crypto, "whatsapp me") is what it looks like: no DM, and it uses up none of the caps.
  if (rule.every_comment === 1 && kind === 'spam') return 'flagged:spam';
  // A reply under a pitch, an abusive comment or a link is part of that thread, not a viewer asking under his video.
  if (rule.every_comment === 1 && c.parentId && (LINK.test(c.parentText ?? '') || ['spam', 'sensitive'].includes(classifyComment(c.parentText ?? '')))) return 'flagged:thread';
  // Someone Instagram names neither by id nor by username could be DMed again on every comment.
  if (!c.fromId && !c.username) return 'commenter not identified';
  // This commenter already got this rule's DM on this media: by Instagram's id for them, or by their username when
  // Instagram did not give the id (so three "plus" comments never make three DMs).
  // Also count "interrupted" failed rows: the DM may have reached Instagram but the app crashed before the row
  // was updated, so the delivery is uncertain — one message per person is the rule.
  const already = c.fromId
    ? db.get("SELECT id FROM keyword_dm_sends WHERE rule_id = ? AND media_id = ? AND commenter_id = ? AND (status IN ('sent', 'sending') OR (status = 'failed' AND reason LIKE 'interrupted%'))", rule.id, post.remote_id, c.fromId)
    : db.get("SELECT id FROM keyword_dm_sends WHERE rule_id = ? AND media_id = ? AND lower(commenter_username) = lower(?) AND (status IN ('sent', 'sending') OR (status = 'failed' AND reason LIKE 'interrupted%'))", rule.id, post.remote_id, c.username);
  const listed = run.dryRun && run.wouldSend.some((w) => (c.fromId && w.fromId === c.fromId) || (w.username && w.username.toLowerCase() === c.username.toLowerCase()));
  return already || listed ? 'already sent to this person' : null;
}

/** A matching comment: ignored, skipped with its reason, listed (a check) or DMed. */
async function onComment(run, rule, post, c) {
  const { db, dryRun } = run;
  // His own comments (also his handle in another case), the app's own public replies (they now come back as replies),
  // and comments already decided (each keeps its row).
  const own = (c.fromId && c.fromId === run.accountId) || (c.username && run.accountName && c.username.toLowerCase() === String(run.accountName).toLowerCase());
  if (own) return;
  if (db.get('SELECT id FROM keyword_dm_sends WHERE public_reply_id = ?', c.remoteId)) return;
  if (db.get('SELECT id FROM keyword_dm_sends WHERE comment_id = ?', c.remoteId)) return;
  const reason = whyNot(run, rule, post, c);
  if (reason) {
    if (!dryRun) addRow(db, rule, post, c, 'skipped', reason);
    run.totals.skipped += 1;
    return;
  }
  if (dryRun) {
    run.wouldSend.push({ username: c.username, fromId: c.fromId, text: truncate(c.text, 80) });
    return;
  }
  if (!budgetLeft(run)) {
    run.stop = true;
    return;
  }
  // He may have pressed the stop, paused publishing, switched the rule or Comment → DM off, or changed the message
  // while this run was going: every DM goes by what is true now.
  const live = db.get('SELECT enabled, message, public_reply, problem, every_comment FROM keyword_dm_rules WHERE id = ?', rule.id);
  const held = heldBy(db);
  // "Every comment" unticked meanwhile: this comment was picked by the old setting, so the run stops here.
  if (held || !run.stillOn() || !live?.enabled || live.problem || live.every_comment !== rule.every_comment) {
    if (held) run.log(`keyword-dm: ${held}`);
    run.stop = true;
    return;
  }
  await sendDm(run, rule, post, c, live);
}

/** One DM (and its public reply), then the gap, whatever happened. */
async function sendDm(run, rule, post, c, live) {
  const sendId = addRow(run.db, rule, post, c, 'sending', null);
  run.totals.attempts += 1;
  // Record every attempt in keyword_dm_attempts so the hourly/daily caps count it even when
  // failedDm later deletes the keyword_dm_sends row (retryable/account errors do that so the
  // comment stays eligible for the next run, but the slot in the cap must still be used up).
  run.db.run('INSERT INTO keyword_dm_attempts (id, rule_id, at, outcome) VALUES (?, ?, ?, ?)',
    newId('kda'), rule.id, nowIso(), 'attempt');
  try {
    const { messageId } = await instagramPrivateReply({ token: run.token, version: run.version, userId: run.accountId, commentId: c.remoteId, text: live.message });
    run.db.run("UPDATE keyword_dm_sends SET status = 'sent', message_id = ?, sent_at = ? WHERE id = ?", messageId, nowIso(), sendId);
    run.totals.sent += 1;
    run.streak = 0;
    // Re-read the stop, the pause, and the rule before the public reply: the DM already went (that is fine),
    // but the public reply is his name on the post — skip it if anything says stop now.
    const freshRule = run.db.get('SELECT enabled, problem FROM keyword_dm_rules WHERE id = ?', rule.id);
    // Never inside a thread (c.parentId): his name would appear under someone else's comment the app never judged.
    if (live.public_reply && !c.parentId && !heldBy(run.db) && run.stillOn() && freshRule?.enabled && !freshRule?.problem
      && classifyComment(c.text) !== 'spam' && !MENTION.test(c.text)) {
      await publicReply(run, c, live.public_reply, sendId);
    }
  } catch (err) {
    failedDm(run, rule, sendId, err);
  }
  if (run.wait && !run.stop) await run.wait(run.limits.gapMs + Math.random() * 500);
}

/** His public reply under the comment. Best effort: a failure only logs, the DM row stays as it is. */
async function publicReply(run, c, text, sendId) {
  try {
    const replyId = await instagramReply({ token: run.token, version: run.version, commentId: c.remoteId, text });
    if (replyId) run.db.run('UPDATE keyword_dm_sends SET public_reply_id = ? WHERE id = ?', replyId, sendId);
  } catch (err) {
    run.log(`public reply failed for ${c.remoteId}: ${err.message}`, null, 'warn');
  }
}

/**
 * A DM Instagram refused. Asked to wait: the comment is tried in a later run. The account's problem (token,
 * permission): the comment stays eligible and the rule waits for him. Anything else: that comment's DM failed, and
 * FAIL_STREAK_STOP failures in a row hold the rule too.
 */
function failedDm(run, rule, sendId, err) {
  const short = truncate(err.message, 160);
  if (err.retryable || isAccountError(err)) {
    run.db.run('DELETE FROM keyword_dm_sends WHERE id = ?', sendId);
    run.stop = true;
    if (!err.retryable) holdRule(run, rule, `Instagram did not allow the DM: ${short}. Reconnect Instagram on the Publishing page, then save this rule again.`);
    return;
  }
  run.db.run("UPDATE keyword_dm_sends SET status = 'failed', reason = ? WHERE id = ?", short, sendId);
  run.totals.failed += 1;
  run.streak += 1;
  if (run.streak >= FAIL_STREAK_STOP) {
    run.stop = true;
    holdRule(run, rule, `${FAIL_STREAK_STOP} DMs in a row failed (last: ${short}). Check the message and Instagram, then save this rule again.`);
  }
}

/** The rule waits for him: the job leaves it alone until he saves it again (saving clears the problem). */
function holdRule(run, rule, problem) {
  run.db.run('UPDATE keyword_dm_rules SET problem = ?, updated_at = ? WHERE id = ?', problem, nowIso(), rule.id);
  run.problems.push({ ruleId: rule.id, problem });
}

/** A matching comment's row: what happened to it (only comments with the keyword are kept). */
function addRow(db, rule, post, c, status, reason) {
  const id = newId('kds');
  db.run(
    `INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, rule.id, post.id, post.remote_id, c.remoteId, c.fromId ?? '', c.username ?? '', status, reason, nowIso(),
  );
  return id;
}

/** Rows older than any post the job still reads (30 days) plus the 7-day DM window: viewers' ids are not kept on. */
export function pruneKeywordDmSends(db, { now = new Date() } = {}) {
  const before = new Date(now.getTime() - 40 * DAY_MS).toISOString();
  // keyword_dm_attempts is pruned on the same schedule: attempts older than 40 days no longer affect any cap window.
  db.run('DELETE FROM keyword_dm_attempts WHERE at < ?', before);
  return Number(db.run("DELETE FROM keyword_dm_sends WHERE created_at < ? AND status != 'sending'", before).changes ?? 0);
}

// --- internal helpers ---

function _setProblemOnEnabledRules(db, contentId, problem) {
  if (contentId) {
    db.run("UPDATE keyword_dm_rules SET problem = ?, updated_at = ? WHERE content_id = ? AND platform = 'instagram' AND enabled = 1", problem, nowIso(), contentId);
  } else {
    db.run("UPDATE keyword_dm_rules SET problem = ?, updated_at = ? WHERE platform = 'instagram' AND enabled = 1", problem, nowIso());
  }
}

function _recoverStaleSending(db, now) {
  const cutoff = new Date(now.getTime() - STALE_SENDING_MS).toISOString();
  db.run(
    "UPDATE keyword_dm_sends SET status = 'failed', reason = 'interrupted: not sent again (one message per comment)' WHERE status = 'sending' AND created_at < ?",
    cutoff
  );
}
