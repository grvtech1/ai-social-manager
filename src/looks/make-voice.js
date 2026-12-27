// The narration of a video as the Make screen shows it: which voice there is, whether it was made for THIS script, and the
// measured start and end of each line. Reads only. The fingerprint is the one the voice runs save with the voice
// (src/cloud/voice-runs.js): the spoken text of every line, in order.
//   voiceOf(db, dataDir, contentId, pkg) -> { assetId, matches, measured, audioUrl, scenes }
//     matches   true / false / null (null = there is no voice yet)
//     measured  the scene list is this script's lines, in order, with real times: the times can be trusted
//     scenes    [{ id, start, end }] when measured, else []
import crypto from 'node:crypto';
import { parseJson } from '../core/util.js';
import { speechText } from '../media/tts.js';
import { mediaUrl } from '../web/http.js';

/**
 * 'camera' / 'avatar' when the sound of the video is that clip's own, else null. The render's rule (src/media/render.js CLIP_VOICE):
 * it plays the clip, whatever voice files lie beside it, so voiceOf below says nothing about such a video.
 */
export const clipVoice = (pkg) => (['camera', 'avatar'].includes(pkg?.presenter?.mode) && pkg.presenter.assetId ? pkg.presenter.mode : null);

const VOICE_KINDS = Object.freeze(['voice_narration', 'audio_narration']);
const RECENT = 20;
const EPSILON = 0.001;
const NONE = Object.freeze({ assetId: null, matches: null, measured: false, audioUrl: null, scenes: Object.freeze([]) });

const fingerprintOf = (scenes) => crypto.createHash('sha256')
  .update(scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n'))
  .digest('hex');

const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/** The saved scene times when they are exactly this script's lines, in order, each with a real start and end; else null. */
function measuredScenes(meta, pkg) {
  const saved = meta.scenes;
  if (!Array.isArray(saved) || !saved.length || saved.length !== pkg.scenes.length) return null;
  // A line with no words takes no time (end = start); a spoken line must take some.
  const timed = (s, scene) => finite(s.start) && finite(s.end) && s.start >= 0 && (scene.narration?.trim() ? s.end > s.start : s.end >= s.start);
  const sound = saved.every((s, i) => s?.id === pkg.scenes[i].id && timed(s, pkg.scenes[i])
    && (i === 0 || s.start >= saved[i - 1].end - EPSILON));
  return sound ? Object.freeze(saved.map((s) => Object.freeze({ id: s.id, start: s.start, end: s.end }))) : null;
}

export function voiceOf(db, dataDir, contentId, pkg) {
  if (!pkg) return NONE;
  const kinds = VOICE_KINDS.map(() => '?').join(',');
  const withMeta = (a) => ({ ...a, meta: parseJson(a.meta_json, {}) ?? {} });
  // His own recording says so (and, when it was read in the app, which screen): an AI voice has neither key.
  const ownOf = (a) => (a.kind === 'audio_narration' ? { own: true, ...(a.meta.readFrom ? { readFrom: String(a.meta.readFrom) } : {}) } : {});
  const assets = db.all(`SELECT id, kind, path, meta_json FROM assets WHERE content_id = ? AND kind IN (${kinds}) ORDER BY created_at DESC, id DESC LIMIT ?`, contentId, ...VOICE_KINDS, RECENT).map(withMeta);
  if (!assets.length) return NONE;
  const pinned = pkg.voice?.narrationAssetId ?? null;
  const fingerprint = fingerprintOf(pkg.scenes);
  // A voice he chose by hand is found by its id, however many newer ones there are.
  const pinnedRow = pinned && !assets.some((a) => a.id === pinned)
    ? db.get(`SELECT id, kind, path, meta_json FROM assets WHERE id = ? AND content_id = ? AND kind IN (${kinds})`, pinned, contentId, ...VOICE_KINDS)
    : null;
  const found = pinned ? (assets.find((a) => a.id === pinned) ?? (pinnedRow && withMeta(pinnedRow))) : assets.find((a) => a.meta.narrationFingerprint === fingerprint);
  if (!found) return Object.freeze({ assetId: assets[0].id, matches: false, measured: false, audioUrl: null, scenes: NONE.scenes, ...ownOf(assets[0]) });
  // An AI voice chosen by hand stays chosen when a line changes: then it says the old words, and the render refuses it (src/media/tts-indicf5.js).
  // His own recording carries the words only when he read them in the app; without that note its lines alone are compared.
  const stamp = found.meta.narrationFingerprint;
  if (pinned && stamp !== fingerprint && (stamp || found.kind === 'voice_narration')) return Object.freeze({ assetId: found.id, matches: false, measured: false, audioUrl: null, scenes: NONE.scenes, ...ownOf(found) });
  const scenes = measuredScenes(found.meta, pkg);
  // A voice chosen by hand for this script counts when its lines are this script's. One found by its words matches by them,
  // unless it lists other lines (then it was cut for another script); an older voice with no list matches but is not measured.
  const matches = pinned || Array.isArray(found.meta.scenes) ? Boolean(scenes) : true;
  return Object.freeze({ assetId: found.id, matches, measured: Boolean(scenes), audioUrl: matches ? mediaUrl(dataDir, found.path) : null, scenes: scenes ?? NONE.scenes, ...ownOf(found) });
}
