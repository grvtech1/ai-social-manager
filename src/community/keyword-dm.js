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
export function saveKeywordRule(db, { contentId, keywords, message, publicReply = null, enabled = false }) {
  const item = db.get('SELECT id FROM content_items WHERE id = ?', contentId);
  if (!item) throw notFound('Content item');
  const kws = normalizeKeywords(keywords);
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
      `UPDATE keyword_dm_rules SET keywords_json = ?, message = ?, public_reply = ?, enabled = ?, problem = NULL, updated_at = ? WHERE id = ?`,
      JSON.stringify(kws), msg, pub, enabled ? 1 : 0, now, existing.id
    );
    db.audit('owner', 'keyword_dm.rule', contentId, { action: 'update', keywords: kws, enabled });
    return db.get('SELECT * FROM keyword_dm_rules WHERE id = ?', existing.id);
  }
  const id = newId('kdr');
  db.run(
    `INSERT INTO keyword_dm_rules (id, content_id, platform, keywords_json, message, public_reply, enabled, checked_json, created_at, updated_at)
     VALUES (?, ?, 'instagram', ?, ?, ?, ?, '{}', ?, ?)`,
    id, contentId, JSON.stringify(kws), msg, pub, enabled ? 1 : 0, now, now
  );
  db.audit('owner', 'keyword_dm.rule', contentId, { action: 'create', keywords: kws, enabled });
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
  const items = db.all("SELECT id, title, state, updated_at FROM content_items WHERE state NOT IN ('cancelled', 'idea', 'researched') ORDER BY updated_at DESC LIMIT ?", limit);
  return items.map((item) => ({ ...item, ...keywordDmView(db, item.id) }));
}

// --- runKeywordDms ---

/**
 * Poll each enabled rule's published Instagram posts for keyword comments and send DMs.
 * Idempotent per comment (UNIQUE comment_id in keyword_dm_sends).
 * Returns { sent, failed, skipped, checkedPosts, problems, wouldSend? }.
 */
export async function runKeywordDms({ db, secrets, settings, log = () => {}, now = new Date(), dryRun = false, contentId = null, wait }) {
  const kdm = settings.community?.keywordDm ?? {};
  if (!dryRun && !kdm.enabled) return { skipped: 'Comment → DM is off (Setup → Advanced)' };

  // Emergency stop or publishing paused: a DM goes out like a post.
  const ops = getOps(db);
  if (ops.emergencyStop) return { skipped: 'Emergency stop is ON — no DM is sent' };
  if (ops.paused.publishing) return { skipped: 'Publishing is paused — no DM is sent' };

  // Instagram account must be connected with the comments scope.
  // A check (dry run) only reports: it never writes a problem on a rule.
  const flag = (problem) => {
    if (!dryRun) _setProblemOnEnabledRules(db, contentId, problem);
  };
  const account = getAccount(db, 'instagram');
  if (account.status !== 'connected') {
    // Set problem on every enabled rule so the UI explains what to do.
    flag('Instagram is not connected. Connect it on the Publishing page.');
    return { skipped: 'Instagram is not connected', problems: 1 };
  }
  if (!account.scopes.includes(COMMENT_SCOPE)) {
    flag('Instagram needs the comments permission. Turn on "Comment → DM" in Setup → Advanced, then reconnect Instagram on the Publishing page.');
    return { skipped: 'Instagram account is missing the comments permission', problems: 1 };
  }

  // Load the token (may throw MissingRequirementError if expired).
  let tokenData;
  try {
    tokenData = await instagramToken({ db, secrets });
  } catch (err) {
    flag(err.message + (err.hint ? ` — ${err.hint}` : ''));
    return { skipped: err.message, problems: 1 };
  }
  const { access_token: token } = tokenData;
  const version = settings.publishing?.instagram?.graphVersion ?? 'v26.0';
  const accountId = account.account_id;
  const accountName = account.account_name;

  // Recover stale 'sending' rows (app stopped mid-send > 10 min ago) — mark them failed.
  if (!dryRun) _recoverStaleSending(db, now);

  const maxPerRun = kdm.maxPerRun ?? 15;
  const maxPerHour = kdm.maxPerHour ?? 100;
  const gapSeconds = kdm.gapSeconds ?? 3;

  let sentTotal = 0;
  let failedTotal = 0;
  let skippedTotal = 0;
  let checkedPosts = 0;
  const problems = [];
  const wouldSend = dryRun ? [] : null;

  // Hours budget: DMs sent in the last hour across all rules.
  const hourAgo = new Date(now.getTime() - 3600_000).toISOString();
  const sentThisHour = () => db.get("SELECT COUNT(*) AS n FROM keyword_dm_sends WHERE status = 'sent' AND sent_at >= ?", hourAgo)?.n ?? 0;

  // Load enabled rules (or just the one for contentId). His "Check now" on one video works before he switches its rule
  // on: that is when he wants to see who would get the DM.
  const ruleRows = contentId
    ? db.all(`SELECT * FROM keyword_dm_rules WHERE content_id = ? AND platform = 'instagram'${dryRun ? '' : ' AND enabled = 1'}`, contentId)
    : db.all("SELECT * FROM keyword_dm_rules WHERE platform = 'instagram' AND enabled = 1");

  for (const rule of ruleRows) {
    const keywords = parseJson(rule.keywords_json, []);
    const checked = parseJson(rule.checked_json, {});

    // Find this rule's published Instagram posts.
    const posts = db.all(
      "SELECT * FROM posts WHERE content_id = ? AND platform = 'instagram' AND state = 'published' AND remote_id IS NOT NULL",
      rule.content_id
    ).filter((p) => /^\d+$/.test(p.remote_id));

    for (const post of posts) {
      const mediaId = post.remote_id;
      const postAgeMs = now.getTime() - new Date(post.published_at ?? post.created_at).getTime();

      // Schedule: always check posts ≤ 3 days old; check 3–30 days every 30 min; older: skip.
      if (postAgeMs > 30 * 86400_000) continue;
      if (postAgeMs > ALWAYS_CHECK_MS) {
        const lastCheck = checked[mediaId] ? new Date(checked[mediaId]).getTime() : 0;
        if (now.getTime() - lastCheck < PERIODIC_CHECK_MS) continue;
      }

      checkedPosts += 1;
      let after = null;
      let pagesDone = 0;
      let runBudgetHit = false;

      try {
        while (pagesDone < MAX_PAGES_PER_POST) {
          const page = await instagramCommentsPage({ token, version, mediaId, after });
          pagesDone += 1;

          for (const c of page.comments) {
            // Ignore non-matching.
            if (!matchesKeyword(c.text, keywords)) continue;
            // Ignore his own comment.
            if (c.fromId === accountId || c.username === accountName) continue;
            // Already have a row for this comment_id → done.
            if (db.get('SELECT id FROM keyword_dm_sends WHERE comment_id = ?', c.remoteId)) continue;

            const commentAge = now.getTime() - new Date(c.publishedAt).getTime();
            if (commentAge > DM_WINDOW_MS) {
              if (!dryRun) {
                db.run(
                  `INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, reason, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 'skipped', 'older than 7 days', ?)`,
                  newId('kds'), rule.id, post.id, mediaId, c.remoteId, c.fromId ?? '', c.username, nowIso()
                );
              }
              skippedTotal += 1;
              continue;
            }

            // Abuse or a link → skip (see LINK).
            const flagged = classifyComment(c.text) === 'sensitive' ? 'sensitive' : LINK.test(c.text) ? 'link' : null;
            if (flagged) {
              if (!dryRun) {
                db.run(
                  `INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, reason, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 'skipped', ?, ?)`,
                  newId('kds'), rule.id, post.id, mediaId, c.remoteId, c.fromId ?? '', c.username, `flagged:${flagged}`, nowIso()
                );
              }
              skippedTotal += 1;
              continue;
            }

            // This commenter already got this rule's DM on this media: by Instagram's id for them, or by their
            // username when Instagram did not give the id (so three "plus" comments never make three DMs).
            const already = c.fromId
              ? db.get("SELECT id FROM keyword_dm_sends WHERE rule_id = ? AND media_id = ? AND commenter_id = ? AND status IN ('sent','sending')", rule.id, mediaId, c.fromId)
              : c.username && db.get("SELECT id FROM keyword_dm_sends WHERE rule_id = ? AND media_id = ? AND lower(commenter_username) = lower(?) AND status IN ('sent','sending')", rule.id, mediaId, c.username);
            if (already || (dryRun && wouldSend.some((w) => w.username && w.username === c.username))) {
              if (!dryRun) {
                db.run(
                  `INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, reason, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 'skipped', 'already sent to this person', ?)`,
                  newId('kds'), rule.id, post.id, mediaId, c.remoteId, c.fromId ?? '', c.username, nowIso()
                );
              }
              skippedTotal += 1;
              continue;
            }

            // Check budgets.
            if (sentTotal >= maxPerRun || sentThisHour() >= maxPerHour) {
              runBudgetHit = true;
              break;
            }

            if (dryRun) {
              wouldSend.push({ username: c.username, text: truncate(c.text, 80) });
              continue;
            }

            // --- Send ---
            const sendId = newId('kds');
            db.run(
              `INSERT INTO keyword_dm_sends (id, rule_id, post_id, media_id, comment_id, commenter_id, commenter_username, status, reason, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'sending', NULL, ?)`,
              sendId, rule.id, post.id, mediaId, c.remoteId, c.fromId ?? '', c.username, nowIso()
            );

            let retryable = false;
            let permError = false;
            try {
              const { messageId } = await instagramPrivateReply({ token, version, userId: accountId, commentId: c.remoteId, text: rule.message });
              const sentAt = nowIso();
              db.run("UPDATE keyword_dm_sends SET status = 'sent', message_id = ?, sent_at = ? WHERE id = ?", messageId, sentAt, sendId);
              sentTotal += 1;

              // Optional public reply (best-effort: a failure only logs, does not affect the DM row).
              if (rule.public_reply) {
                try {
                  const replyId = await instagramReply({ token, version, commentId: c.remoteId, text: rule.public_reply });
                  if (replyId) db.run('UPDATE keyword_dm_sends SET public_reply_id = ? WHERE id = ?', replyId, sendId);
                } catch (rErr) {
                  log(`public reply failed for ${c.remoteId}: ${rErr.message}`, null, 'warn');
                }
              }

              if (wait) await wait(gapSeconds * 1000 + Math.random() * 500);
            } catch (err) {
              retryable = err.retryable;
              // MissingRequirementError (e.g. code 190) or known Graph permission codes (10, 200).
              permError = err.name === 'MissingRequirementError' || [10, 200, 190].includes(err.details?.graphCode);
              if (retryable) {
                // Rate limit: delete the 'sending' row so the comment is available next run.
                db.run('DELETE FROM keyword_dm_sends WHERE id = ?', sendId);
                runBudgetHit = true;
              } else {
                const short = truncate(err.message, 160);
                db.run("UPDATE keyword_dm_sends SET status = 'failed', reason = ? WHERE id = ?", short, sendId);
                failedTotal += 1;
                if (permError) {
                  const prob = `Permission or token error: ${short}. Reconnect Instagram on the Publishing page.`;
                  db.run('UPDATE keyword_dm_rules SET problem = ?, updated_at = ? WHERE id = ?', prob, nowIso(), rule.id);
                  problems.push({ ruleId: rule.id, problem: prob });
                  runBudgetHit = true;
                }
              }
            }

            if (runBudgetHit) break;
          }

          if (runBudgetHit || !page.after) break;
          after = page.after;
        }

        // Update checked_json timestamp for this post.
        if (!dryRun) {
          const newChecked = { ...checked, [mediaId]: nowIso() };
          db.run('UPDATE keyword_dm_rules SET checked_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(newChecked), nowIso(), rule.id);
        }
      } catch (err) {
        log(`keyword-dm: error checking ${mediaId}: ${err.message}`, null, 'warn');
      }
    }
  }

  const result = { sent: sentTotal, failed: failedTotal, skipped: skippedTotal, checkedPosts, problems: problems.length ? problems : undefined };
  if (dryRun) result.wouldSend = wouldSend;
  return result;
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
