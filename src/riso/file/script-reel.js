// A Riso reel made from a video's script goes back into THAT video (riso.file job), and the app's own check runs.
// It never approves and never posts. The video's script is kept; only the lines that say what was made by a machine are set.
import { AppError } from '../../core/errors.js';
import { getItem, getVersion } from '../../content/store.js';
import { withDisclosures } from '../../content/presenter.js';
import { NOT_IMPORTABLE } from '../../jobs/reels-render.js';
import { isWorking, WORKING_NOW } from '../../content/working.js';
import { readManifest } from '../from-content/folder.js';
import { getLiveStep, insertStep, setEpisodeContentId, updateStep } from '../steps-store.js';
import { runImport } from './import-finished.js';

const ON_PLATFORM = ['published', 'uploaded_private', 'uploaded_unlisted', 'scheduled', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'uploading'];
/** What a paper reel is: his cloned voice over drawings made in code, no person in the picture. */
const PAPER = Object.freeze({
  syntheticVoice: true, syntheticPresenter: false, aiTwin: false, syntheticVideo: false,
  aiGeneratedVisuals: false, illustrativeVisuals: true, virtualBackground: false, stockFootage: null,
});

const no = (code, message) => new AppError(code, message, { status: 409 });
const parsed = (step) => {
  try { return JSON.parse(step?.result_json ?? 'null') ?? {}; } catch { return {}; }
};
const noteFor = (versionNo) => `Paper reel made from version ${versionNo} of the script`;

/** { contentId, versionId } when the reel folder was made from a video's script; null for every other reel. */
export function videoOfReel(reelDir) {
  const manifest = readManifest(reelDir);
  return manifest?.contentId && manifest?.versionId ? { contentId: manifest.contentId, versionId: manifest.versionId } : null;
}

/** Is the video's current version still the script of this reel (itself, or this reel filed over it)? */
function sameScript(db, item, video) {
  if (item.current_version_id === video.versionId) return true;
  const made = getVersion(db, video.versionId);
  const now = getVersion(db, item.current_version_id);
  return Boolean(made && now?.change_note?.startsWith(noteFor(made.version_no)));
}

/** Why no reel of this script version can go into its video now; null when it can. */
export function videoRefusal(db, video) {
  const item = db.get('SELECT * FROM content_items WHERE id = ?', video.contentId);
  if (!item) return no('riso_video_gone', 'The video this reel was made from is not there any more.');
  const marks = ON_PLATFORM.map(() => '?').join(', ');
  if (db.get(`SELECT 1 FROM posts WHERE content_id = ? AND state IN (${marks})`, item.id, ...ON_PLATFORM)) {
    return no('riso_live', 'This video is already live or on its way, so the reel cannot go into it.');
  }
  if (item.state === 'cancelled') return no('riso_cancelled', 'This video was removed, so the reel cannot go into it.');
  if (item.approved_version_id || NOT_IMPORTABLE.has(item.state)) {
    return no('riso_approved', 'This video is approved. Take the approval back on its page first.');
  }
  if (!sameScript(db, item, video)) return no('riso_script_changed', 'The script of this video changed after the reel was made. Start the reel again from the video.');
  if (isWorking(db, item.id)) return no('riso_busy', WORKING_NOW);
  return null;
}

/** Why the newest video of the reel cannot be sent: none, not checked, check not passed, or made with other takes. */
function renderRefusal(db, episodeId) {
  const render = getLiveStep(db, episodeId, 'render');
  if (render?.status !== 'done') return no('riso_no_video', 'Make the video first.');
  const check = db.get("SELECT * FROM riso_steps WHERE kind = 'gate' AND parent_id = ? ORDER BY created_at DESC, id DESC LIMIT 1", render.id);
  if (!check || check.status === 'running' || check.status === 'queued') return no('riso_check_running', 'The check of this video is not finished yet.');
  const found = parsed(check);
  if (check.status !== 'done' || found.allOk !== true) return no('riso_check_failed', 'The check of this video did not pass. Make the video again.');
  const pick = getLiveStep(db, episodeId, 'pick');
  if (!pick || parsed(pick).voiceDir !== parsed(render).voiceDir) {
    return no('riso_video_old', 'The voice changed after this video was made. Make the video again.');
  }
  return null;
}

export const sendRefusal = (db, episodeId, video) => videoRefusal(db, video) ?? renderRefusal(db, episodeId);

/** The newest "sent" note of the episode that is about the video's current version: { versionId, renderId, renderStepId }, or null. */
export function sentOf(db, episodeId, contentId) {
  const current = db.get('SELECT current_version_id AS id FROM content_items WHERE id = ?', contentId)?.id;
  const rows = db.all("SELECT result_json FROM riso_steps WHERE episode_id = ? AND kind = 'file' AND status IN ('done', 'superseded') ORDER BY created_at DESC, id DESC", episodeId);
  const found = rows.map(parsed).find((r) => r.versionId === current && r.renderStepId);
  return found ? { versionId: found.versionId, renderId: found.renderId, renderStepId: found.renderStepId } : null;
}

const paperPackage = (pkg) => {
  const told = withDisclosures(pkg, PAPER);
  return { ...told, platforms: { ...told.platforms, youtube: { ...told.platforms.youtube, containsSyntheticMedia: true } } };
};

/** The same file already sits on the current version (a second press, or a stop right after the filing). */
function alreadyThere(db, item, videoSha) {
  return db.get("SELECT id FROM renders WHERE content_id = ? AND version_id = ? AND video_sha256 = ? AND status = 'succeeded'",
    item.id, item.current_version_id, videoSha);
}

/** The step that says it went: an older one for the same file is superseded, never doubled. */
function noteSent(db, episodeId, inputKey, result) {
  db.tx(() => {
    db.run("UPDATE riso_steps SET status = 'superseded' WHERE episode_id = ? AND kind = 'file' AND input_key = ? AND status = 'done'", episodeId, inputKey);
    const step = insertStep(db, { episodeId, kind: 'file', status: 'running', inputKey });
    updateStep(db, step.id, { status: 'done', resultJson: result });
  });
}

/**
 * File app/final.mp4 of a script-made reel into its video. ctx = { db, paths, appMods, log }.
 * mode 'dry' only runs the guards on the file; 'save' files a new version with this render and runs the check.
 */
export async function sendScriptReel({ episode, video, realVideo, mode }, { db, paths, appMods, log }) {
  const refusal = sendRefusal(db, episode.id, video);
  if (refusal) throw refusal;
  const item = getItem(db, video.contentId);
  const videoSha = await appMods.sha256File(realVideo);
  const renderStepId = getLiveStep(db, episode.id, 'render').id;
  const inputKey = `send:${video.versionId}:${videoSha}`;
  const there = alreadyThere(db, item, videoSha);
  if (there && mode === 'save') {
    const result = { contentId: item.id, versionId: item.current_version_id, renderId: there.id, renderStepId, replayed: true };
    noteSent(db, episode.id, inputKey, result);
    setEpisodeContentId(db, episode.id, item.id);
    return result;
  }

  const current = getVersion(db, item.current_version_id);
  const spec = {
    contentId: item.id,
    video: realVideo,
    package: paperPackage(current.package),
    note: noteFor(getVersion(db, video.versionId).version_no),
    how: 'Paper reel drawn on the laptop from the script of this video',
    ttsProvider: 'indicf5-clone',
    // The version it is filed over keeps this filing apart from an earlier one of the same file.
    timingNote: `Paper reel filed over version ${current.version_no}. The words are drawn into the picture.`,
    // Looked at once more inside the filing's own transaction: he may have approved or edited it while the file was read.
    assertTarget: () => {
      const late = videoRefusal(db, video);
      if (late) throw late;
    },
  };
  if (mode === 'save') {
    try {
      await appMods.createBackup(db, {});
    } catch (err) {
      throw new AppError('riso_backup_failed', `The database could not be backed up, so nothing was sent: ${err.message}`, { status: 500 });
    }
  }
  const filed = await runImport(spec, { db, paths, appMods, mode, log });
  if (mode !== 'save') return filed;
  const result = { contentId: filed.contentId, versionId: filed.versionId, renderId: filed.renderId, renderStepId, qc: filed.qc ?? null };
  noteSent(db, episode.id, inputKey, result);
  setEpisodeContentId(db, episode.id, filed.contentId);
  return result;
}
