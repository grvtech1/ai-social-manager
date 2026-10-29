// A joined take is derived media for an immutable edit version, not another script edit.
import fs from 'node:fs';
import { enqueue } from '../jobs/queue.js';
import { currentVersion } from './store.js';
import { conflict } from '../core/errors.js';
import { parseJson } from '../core/util.js';

export function editorSource(db, contentId, versionId) {
  const rows = db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'presenter_video' AND CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.editorVersionId') END = ? ORDER BY created_at DESC, rowid DESC", contentId, versionId);
  return rows.find((a) => a.path && fs.existsSync(a.path) && parseJson(a.meta_json, {}).joinedFrom) ?? null;
}
export function editorSourcePackage(db, version) {
  const source = editorSource(db, version.content_id, version.id);
  const required = db.get("SELECT id FROM jobs WHERE type = 'takes.join' AND json_extract(payload_json, '$.editorVersionId') = ? LIMIT 1",version.id);
  if(required && !source)throw conflict('The edited takes have not joined successfully for this version','Retry its editor join in Operations. The old presenter clip cannot be rendered as this edit.');
  return source ? { ...version.package, presenter: { ...version.package.presenter, mode:'camera',assetId:source.id } } : version.package;
}
export function editorJoinReady(db, contentId, versionId, assetId) {
  const cv = currentVersion(db, contentId);
  if (cv?.id !== versionId) throw conflict('The edit changed while its takes were joining', 'Apply the current draft again; the earlier joined media stays as a candidate.');
  const asset = editorSource(db, contentId, versionId);
  if (!asset || asset.id !== assetId) throw conflict('The editor join has no complete derived media');
  // Issue 1 fix (30 Oct 2026): if the new current version still carries pickedSeeds, the voice WAVs
  // have not been joined yet — chain voice.candidates.join (which enqueues content.preview on completion).
  // Without this, takes.join finishes but the manual picks are ignored and the old narration is kept.
  const hasPicks = (cv.package?.voice?.pickedSeeds?.length ?? 0) > 0;
  if (hasPicks) {
    return enqueue(db, { type: 'voice.candidates.join', payload: { contentId }, idempotencyKey: `voice-picks:${versionId}`, maxAttempts: 2 });
  }
  return enqueue(db, { type: 'content.preview', payload: { contentId }, idempotencyKey: `editor-preview:${versionId}`, maxAttempts: 1 });
}
