// Every word he gives about a video, kept (table `feedback`), tied to the video, version and render it was about,
// with what it is about (decode.js). Before this (17 Oct) reject reasons, approval notes and chat were stored but
// never read again. His text never goes to any AI, a prompt or a cloud job (prompts get only the registry's own
// sentences, rules.js). It is stored in the app's database, so the app's backups (and Telegram, for what he types
// there) hold it too.
//   - typed now: the feedback box, Telegram's 💬 button, the command line (addFeedback);
//   - already in the app's tables: rejections and approvals with their notes and ticked checks, his AI Edit
//     decisions, his chat requests, one delivery row per checked render (syncLedger: re-runnable, never doubles).
import crypto from 'node:crypto';
import { newId, nowIso, parseJson } from '../core/util.js';
import { invalid, notFound } from '../core/errors.js';
import { decode, phraseOf } from './decode.js';
import { TAGS } from './registry.js';

export const SOURCES = Object.freeze(['box', 'reject', 'approve_note', 'qc_tick', 'chat', 'telegram', 'cli', 'decision', 'delivery']);
export const RATINGS = Object.freeze(['up', 'meh', 'down']);
const MAX_TEXT = 2000;

const rowOut = (r) => (r ? { ...r, tags: parseJson(r.tags_json, []), detail: parseJson(r.detail_json, {}) } : null);
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);

/**
 * Keep one piece of feedback. dedupeKey: the same key twice keeps one row (the first). Returns the row with its
 * tags and, when his words were unsure or unknown, `ask` (the chips to sort them).
 */
export function addFeedback(db, { source, contentId = null, versionId = null, renderId = null, rating = null, text = null, detail = {}, dedupeKey = null, at = null }) {
  if (!SOURCES.includes(source)) throw invalid(`Unknown feedback source "${String(source).slice(0, 20)}"`);
  if (rating !== null && !RATINGS.includes(rating)) throw invalid('Rate it up, meh or down');
  const words = text === null || text === undefined ? null : String(text).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) || null;
  if (dedupeKey) {
    const seen = db.get('SELECT * FROM feedback WHERE dedupe_key = ?', dedupeKey);
    if (seen) return { ...rowOut(seen), ask: null, existed: true };
  }
  const decoded = words ? decode(words, { phrases: db.all('SELECT phrase, tag FROM feedback_phrases') }) : { tags: [], ask: null };
  const id = newId('fb');
  db.run(
    `INSERT INTO feedback (id, content_id, version_id, render_id, source, rating, text, tags_json, detail_json, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, contentId, versionId, renderId, source, rating, words, JSON.stringify(decoded.tags), JSON.stringify(detail ?? {}), dedupeKey, at ?? nowIso(),
  );
  return { ...rowOut(db.get('SELECT * FROM feedback WHERE id = ?', id)), ask: decoded.ask };
}

/** He sorted his words with a chip: the phrase is remembered for next time, the feedback gets that tag. */
export function pickTag(db, feedbackId, tag) {
  if (typeof tag !== 'string' || !Object.hasOwn(TAGS, tag) || tag === 'pace_unsure') throw invalid('Pick one of the offered choices');
  const row = db.get('SELECT * FROM feedback WHERE id = ?', feedbackId);
  if (!row) throw notFound('Feedback');
  const phrase = row.text ? phraseOf(row.text) : '';
  if (phrase) {
    db.run(
      `INSERT INTO feedback_phrases (phrase, tag, uses, updated_at) VALUES (?, ?, 1, ?)
       ON CONFLICT(phrase) DO UPDATE SET tag = excluded.tag, uses = feedback_phrases.uses + 1, updated_at = excluded.updated_at`,
      phrase, tag, nowIso(),
    );
  }
  const tags = [...parseJson(row.tags_json, []).filter((t) => t.tag !== 'pace_unsure' && t.tag !== tag), { tag, by: 'chip', match: phrase || null }];
  db.run('UPDATE feedback SET tags_json = ? WHERE id = ?', JSON.stringify(tags), feedbackId);
  return rowOut(db.get('SELECT * FROM feedback WHERE id = ?', feedbackId));
}

/** A video's feedback, newest first. His notes with a second (source 'note', src/content/video-notes.js) have their own list on Check. */
export const feedbackFor = (db, contentId, limit = 100) => db.all("SELECT * FROM feedback WHERE content_id = ? AND source <> 'note' ORDER BY created_at DESC LIMIT ?", contentId, limit).map(rowOut);

/**
 * Bring what the app's own tables already hold into the ledger, once each: rejections (his reason) and approvals
 * (his note, the checks he ticked), his AI Edit decisions, his chat requests. Returns how many rows were added.
 */
export function syncLedger(db) {
  let added = 0;
  const keep = (args) => {
    if (!args.dedupeKey || db.get('SELECT 1 FROM feedback WHERE dedupe_key = ?', args.dedupeKey)) return;
    addFeedback(db, args);
    added += 1;
  };
  for (const a of db.all("SELECT id, content_id, version_id, render_id, decision, note, acknowledged_json, created_at FROM approvals WHERE decision IN ('approved', 'rejected') ORDER BY created_at")) {
    if (a.decision === 'rejected') {
      keep({ source: 'reject', contentId: a.content_id, versionId: a.version_id, rating: 'down', text: a.note, dedupeKey: `reject:${a.id}`, at: a.created_at });
      continue;
    }
    if (a.note) keep({ source: 'approve_note', contentId: a.content_id, versionId: a.version_id, renderId: a.render_id, rating: 'up', text: a.note, dedupeKey: `approve:${a.id}`, at: a.created_at });
    const ticked = parseJson(a.acknowledged_json, []);
    if (ticked.length) keep({ source: 'qc_tick', contentId: a.content_id, versionId: a.version_id, renderId: a.render_id, detail: { checks: ticked.slice(0, 80) }, dedupeKey: `ticks:${a.id}`, at: a.created_at });
  }
  for (const d of db.all('SELECT id, content_id, kind, detail_json, created_at FROM edit_decisions ORDER BY created_at')) {
    keep({ source: 'decision', contentId: d.content_id, detail: { kind: d.kind, ...parseJson(d.detail_json, {}) }, dedupeKey: `decision:${d.id}`, at: d.created_at });
  }
  for (const j of db.all("SELECT id, payload_json, created_at FROM jobs WHERE type = 'content.edit_chat' ORDER BY created_at")) {
    const p = parseJson(j.payload_json, {});
    if (p.text) keep({ source: 'chat', contentId: p.contentId ?? null, text: p.text, dedupeKey: `chat:${j.id}`, at: j.created_at });
  }
  return added;
}

/** One row per checked render: what the app delivered and how its checks came out (no text). */
export function recordDelivery(db, { contentId, versionId, renderId, result, counts = {}, critic = {} }) {
  return addFeedback(db, { source: 'delivery', contentId, versionId, renderId, detail: { result, counts, critic }, dedupeKey: `delivery:${renderId}:${hash(JSON.stringify(critic))}` });
}

/**
 * How often each tag came up: { [tag]: { feedback, videos } } over his feedback (box, reject, notes, chat, Telegram,
 * command line), newest `limit` rows.
 */
export function tagCounts(db, { limit = 500 } = {}) {
  const rows = db.all("SELECT content_id, tags_json FROM feedback WHERE source IN ('box', 'reject', 'approve_note', 'chat', 'telegram', 'cli') ORDER BY created_at DESC LIMIT ?", limit);
  // A Map: tag names come from stored rows, and a plain object would take "__proto__" as its prototype.
  const out = new Map();
  for (const r of rows) {
    for (const t of parseJson(r.tags_json, [])) {
      if (typeof t?.tag !== 'string' || !Object.hasOwn(TAGS, t.tag)) continue;
      if (!out.has(t.tag)) out.set(t.tag, { feedback: 0, videos: new Set() });
      const c = out.get(t.tag);
      c.feedback += 1;
      if (r.content_id) c.videos.add(r.content_id);
    }
  }
  return Object.fromEntries([...out].map(([k, v]) => [k, { feedback: v.feedback, videos: v.videos.size }]));
}
