// A joined take is derived media for an immutable edit version, not another script edit.
import fs from 'node:fs';
import { currentVersion } from './store.js';
import { conflict } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { isRecordingOrigin } from './recording-origin.js';
import { fullFollows, joinKey, queuePicture, queueVoiceJoin } from './make-queue.js';

export function editorSource(db, contentId, versionId) {
  const rows = db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'presenter_video' AND CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.editorVersionId') END = ? ORDER BY created_at DESC, rowid DESC", contentId, versionId);
  return rows.find((a) => a.path && fs.existsSync(a.path) && parseJson(a.meta_json, {}).joinedFrom) ?? null;
}
const joinAsked = (db, versionId) => db.get("SELECT id FROM jobs WHERE type = 'takes.join' AND json_extract(payload_json, '$.editorVersionId') = ? LIMIT 1", versionId);
export function editorSourcePackage(db, version) {
  const source = editorSource(db, version.content_id, version.id);
  const required = joinAsked(db, version.id);
  if(required && !source)throw conflict('The edited takes have not joined successfully for this version','Retry its editor join in Operations. The old presenter clip cannot be rendered as this edit.');
  return source ? { ...version.package, presenter: { ...version.package.presenter, mode:'camera',assetId:source.id } } : version.package;
}
/** A video started from his recording whose takes are not joined into a clip yet: nothing joins before he edits (recording-start.js), so its package names no presenter. */
export const beforeFirstJoin = (pkg) => isRecordingOrigin(pkg) && Boolean(pkg.takePlan) && pkg.presenter?.mode === undefined;
/** The clip of his takes is not there for this version: a video made now would be without his face and his voice, or with the cuts of an older clip. */
export const waitsForJoin = (db, version) => !editorSource(db, version.content_id, version.id) && (beforeFirstJoin(version.package) || Boolean(joinAsked(db, version.id)));
/** The package as its video is made: before the first join it is him, from his takes, as takes-job.js puts it then. */
export const withHisTakes = (pkg) => (beforeFirstJoin(pkg) ? { ...pkg, presenter: { ...pkg.presenter, mode: 'camera' } } : pkg);
/**
 * `pkg` was made from the package of `version` as saved (a page's save, another hook, a rewritten line) and is about to be a new
 * version. While it names the version's own presenter it gets the clip Edit joined for that version, as editorSourcePackage
 * gives it, so his cuts stay; another file put on the video stays. While that join is unfinished this refuses.
 */
export function withJoinedClip(db, version, pkg) {
  const named = (p) => `${p?.presenter?.mode ?? 'none'} ${p?.presenter?.assetId ?? ''}`;
  if (named(pkg) !== named(version.package)) return pkg;
  const shown = editorSourcePackage(db, version);
  if (shown === version.package) return pkg;
  return { ...pkg, presenter: { ...pkg.presenter, mode: shown.presenter.mode, assetId: shown.presenter.assetId } };
}
export function editorJoinReady(db, contentId, versionId, assetId) {
  const cv = currentVersion(db, contentId);
  if (cv?.id !== versionId) throw conflict('The edit changed while its takes were joining', 'Apply the current draft again; the earlier joined media stays as a candidate.');
  const asset = editorSource(db, contentId, versionId);
  if (!asset || asset.id !== assetId) throw conflict('The editor join has no complete derived media');
  // Issue 1 fix (30 Oct 2026): if the new current version still carries pickedSeeds, the voice WAVs
  // have not been joined yet — chain voice.candidates.join (which queues the picture on completion).
  // Without this, takes.join finishes but the manual picks are ignored and the old narration is kept.
  const full = fullFollows(db, joinKey(versionId));
  const hasPicks = (cv.package?.voice?.pickedSeeds?.length ?? 0) > 0;
  return hasPicks ? queueVoiceJoin(db, contentId, versionId, full) : queuePicture(db, contentId, versionId, full);
}
