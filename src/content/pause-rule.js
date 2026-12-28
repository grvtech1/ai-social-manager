// Which pauses a video made from his recording is joined with: the short ones ('tight'), over his face too, from its first join to its last.
// They gave the better video. The rule is written down with the edit (takePlan.pauseRule), so it never changes by itself between two joins.
// A video from before that is read from the clip it stands on: the app then took the short pauses until a first clip was there, and from the
// next join on the long ones over his face ('loose': by what the picture shows, as a video with a script still has it, story-plan.js).
import { RULES, TIGHT_RULES } from '../edit/cut.js';
import { parseJson } from '../core/util.js';
import { beforeFirstJoin } from './editor-source.js';
import { isRecordingOrigin } from './recording-origin.js';

/** The clip a package stands on: the one Edit joined for its saved version, else the one it names. */
const clipOf = (db, pkg, version) => (version && db.get("SELECT * FROM assets WHERE content_id = ? AND kind = 'presenter_video' AND CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.editorVersionId') END = ? ORDER BY created_at DESC, rowid DESC", version.content_id, version.id))
  ?? db.get('SELECT * FROM assets WHERE id = ?', pkg.presenter?.assetId ?? '');

/** The package a clip was joined from: its version's, else the newest one there was. */
const joinedOf = (db, clip, versionId) => parseJson((versionId
  ? db.get('SELECT package_json FROM content_versions WHERE id = ?', versionId)
  : db.get('SELECT package_json FROM content_versions WHERE content_id = ? AND created_at <= ? ORDER BY version_no DESC LIMIT 1', clip.content_id, clip.created_at))?.package_json, null);

/** 'tight' or 'loose' for a video made from his recording, null for one with a script. `version`: the saved version `pkg` is, or is a draft of. */
export function pauseRuleOf(db, pkg, version = null) {
  if (!isRecordingOrigin(pkg) || !pkg.takePlan) return null;
  if (pkg.takePlan.pauseRule) return pkg.takePlan.pauseRule;
  const clip = clipOf(db, pkg, version);
  const { joinedFrom, editorVersionId } = parseJson(clip?.meta_json, {});
  if (!joinedFrom) return 'tight'; // nothing is joined yet
  if (joinedFrom.pauseRule) return joinedFrom.pauseRule;
  const from = joinedOf(db, clip, editorVersionId);
  return from && beforeFirstJoin(from) ? 'tight' : 'loose';
}

/** `pkg` with its pause rule written down; a video with a script stays as it is. */
export function withPauseRule(db, pkg, version = null) {
  const pauseRule = pauseRuleOf(db, pkg, version);
  return pauseRule ? { ...pkg, takePlan: { ...pkg.takePlan, pauseRule } } : pkg;
}

/** The pause numbers of a package (cut.js), before his own scales. */
export const pauseRulesOf = (db, pkg, version = null) => (pauseRuleOf(db, pkg, version) === 'tight' ? TIGHT_RULES : RULES);
