// Start production from a calendar slot or a topic: create the content item and queue the
// script → render → QC chain.
import { createContentItem, currentVersion, getItem } from './store.js';
import { PLAN_WAIT } from './plan-approval.js';
import { planHeldFor } from './presenter-actions.js';
import { retryKeptReel } from './finished-reel.js';
import { enqueue } from '../jobs/queue.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { newId, nowIso, parseJson, zonedTimeToUtc } from '../core/util.js';
import { getSettings } from '../core/settings.js';
import { NOT_WRITTEN } from '../looks/script-state.js';

function startChain(db, contentId, instructions = null) {
  return enqueue(db, { type: 'content.script', payload: { contentId, instructions, chain: true }, idempotencyKey: `script:${contentId}:${Date.now()}`, maxAttempts: 2 });
}

export function produceFromTopic(db, settings, topicId, { slotId = null } = {}) {
  const topic = db.get('SELECT * FROM topics WHERE id = ?', topicId);
  if (!topic) throw notFound('Topic');
  if (topic.status === 'expired') throw invalid('This news topic has expired; pick a fresher one or reframe it as an explainer');
  if (topic.status === 'selected' && !slotId) { // a repeat press (a lost reply) gets the video already made, not a second one
    const made = db.get('SELECT id FROM content_items WHERE topic_id = ? ORDER BY created_at LIMIT 1', topicId);
    if (made) return { item: getItem(db, made.id), existing: true };
  }
  const hasEvidence = parseJson(topic.evidence_ids_json, []).length > 0;
  const item = createContentItem(db, {
    topicId, slotId, title: topic.title, series: topic.series ?? 'ai-in-30', pillar: topic.pillar, language: settings.audience.language,
    platforms: settings.publishing.platforms, state: hasEvidence ? 'researched' : 'idea',
  });
  db.run("UPDATE topics SET status = 'selected', updated_at = ? WHERE id = ?", nowIso(), topicId);
  const job = startChain(db, item.id);
  return { item: getItem(db, item.id), jobId: job.id };
}

export function produceFromSlot(db, settings, slotId) {
  const slot = db.get('SELECT * FROM calendar_slots WHERE id = ?', slotId);
  if (!slot) throw notFound('Calendar slot');
  if (slot.content_id) return { item: getItem(db, slot.content_id), existing: true };
  if (!slot.topic_id) throw invalid('This slot has no topic yet', ['Pick a topic for it in the Calendar (or in Research → Topics → "Use in calendar").']);
  const res = produceFromTopic(db, settings, slot.topic_id, { slotId });
  const target = zonedTimeToUtc(slot.date, settings.publishing.postTimes.youtube, settings.publishing.timezone).toISOString();
  db.run('UPDATE content_items SET scheduled_at = ? WHERE id = ?', target, res.item.id);
  db.run("UPDATE calendar_slots SET content_id = ?, status = 'in_production', updated_at = ? WHERE id = ?", res.item.id, nowIso(), slotId);
  return res;
}

// One script at a time per video: a second click (or one after the screen stopped waiting) would write two scripts and chain two renders.
// startChain above needs no such check: it runs for a video made a moment ago, which has no job yet.
export const SCRIPT_BUSY = 'A script is already being written for this video.';
const scriptBusy = (db, contentId) => Boolean(db.get("SELECT 1 AS busy FROM jobs WHERE type = 'content.script' AND status IN ('queued', 'running', 'paused') AND json_extract(payload_json, '$.contentId') = ? LIMIT 1", contentId));

export function regenerate(db, contentId, stage, { instructions = null } = {}) {
  getItem(db, contentId);
  const key = `${stage}:${contentId}:${newId('try')}`; // not the clock: two calls in one millisecond must not be read as one
  if (stage === 'script') {
    return db.tx(() => {
      if (scriptBusy(db, contentId)) throw conflict(SCRIPT_BUSY);
      const told = db.run('UPDATE content_items SET state_reason = NULL WHERE id = ? AND state_reason LIKE ?', contentId, `${NOT_WRITTEN}%`).changes > 0; // the last failure is history now
      return enqueue(db, { type: 'content.script', payload: { contentId, instructions, chain: true, ...(told && { again: true }) }, idempotencyKey: key, maxAttempts: 2 });
    });
  }
  if (stage === 'render' && planHeldFor(db, getSettings(db), contentId, currentVersion(db, contentId)?.package)) throw conflict(`This video waits for ${PLAN_WAIT}`, 'Approve the picture plan first: the video is made then.');
  if (stage === 'render') return retryKeptReel(db, contentId) ?? enqueue(db, { type: 'content.render', payload: { contentId, force: true, chain: true }, idempotencyKey: key, maxAttempts: 2 });
  if (stage === 'qc') return enqueue(db, { type: 'content.qc', payload: { contentId }, idempotencyKey: key, maxAttempts: 2 });
  throw invalid('Stage must be script, render or qc');
}
