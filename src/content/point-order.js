// A point moved earlier or later, or taken out, from AI Edit's storyboard (plan stage 6: "line hatao,
// line aage-peeche karo"). The hook stays first and a closing call to action stays last. What the
// video is made of has to follow: a video still waiting for its recording just gets the new script;
// one joined from his takes is joined again in the new order (its takes plan follows the points);
// a recording made in one go (a camera or avatar clip, a recorded voice) says the points in its own
// order, so it cannot be cut to a new one — that is said, with what to do instead.
import { addVersion, currentVersion } from './store.js';
import { assertUnchanged, editablePackage, saveAndRender, usesAppVoice } from './presenter-actions.js';
import { presenterMode } from './presenter.js';
import { applyEditorCommand, createEditProject } from './edit-project.js';
import { PAID_VOICES } from './line-edit-voice.js';
import { STORED_NARRATION_ENGINES, voiceFor } from '../media/voice-engines.js';
import { enqueue } from '../jobs/queue.js';
import { recordDecision } from '../analytics/edit-learning.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';

// A script has at least this many points, and at most this many (the package schema's floor and ceiling).
const MIN_POINTS = 3;
const MAX_POINTS = 10;

/**
 * The recording a new order would not fit, in words, or null when the order can change: a camera or
 * avatar clip not joined from takes, or (a video without a presenter) a recorded voice — the render
 * uses one whenever there is one.
 */
function fixedRecording(db, pkg, contentId) {
  const mode = presenterMode(pkg);
  if (['camera', 'avatar'].includes(mode)) {
    const asset = pkg.presenter?.assetId ? db.get('SELECT meta_json FROM assets WHERE id = ?', pkg.presenter.assetId) : null;
    return asset && !parseJson(asset.meta_json, {}).joinedFrom ? (mode === 'avatar' ? 'your AI avatar clip' : 'your camera clip') : null;
  }
  return db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", contentId) ? 'your recorded voice' : null;
}

/**
 * The takes plan with its points in the script's order, without points the script no longer has. A lines plan
 * keeps its lines in the new order too; its pieces are cut again at the next join (neighbours may have changed).
 */
const planFor = (plan, scenes) => {
  if (!plan) return plan;
  const points = scenes.map((s) => plan.points.find((p) => p.sceneId === s.id)).filter(Boolean);
  if (!plan.lines) return { ...plan, points };
  const lines = scenes.flatMap((s) => plan.lines.filter((l) => l.sceneId === s.id));
  const kept = new Set(lines.map((l) => l.id));
  return { ...plan, points, lines, pieces: (plan.pieces ?? []).filter((p) => p.lineIds.every((id) => kept.has(id))), leftOut: (plan.leftOut ?? []).filter((x) => kept.has(x.lineId)) };
};

/** The storyboard with its entries in the script's order, without points the script no longer has. */
const storyboardFor = (sb, scenes) => (sb ? { ...sb, scenes: scenes.map((s) => sb.scenes.find((x) => x.sceneId === s.id)).filter(Boolean) } : sb);

/**
 * Save a change (a new order, his pace, a line decision): joined again from his takes when the video is made of them,
 * else rendered (or held).
 */
export function saveJoinedChange(db, settings, contentId, pkg, next, note) {
  const joined = pkg.presenter?.assetId ? parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', pkg.presenter.assetId)?.meta_json, {}).joinedFrom : null;
  if (joined && next.takePlan) {
    const v = addVersion(db, contentId, next, { createdBy: 'owner', note, actor: 'owner' });
    enqueue(db, { type: 'takes.join', payload: { contentId }, idempotencyKey: `takes.join:${contentId}`, allowRepeat: true, maxAttempts: 1 });
    return { versionNo: v.version_no, rejoining: true };
  }
  return saveAndRender(db, settings, contentId, next, note);
}

/** Check the video's recording can follow a new order; the package and its scene index. */
function pointAt(db, contentId, sceneId) {
  const pkg = editablePackage(db, contentId);
  const at = pkg.scenes.findIndex((s) => s.id === sceneId);
  if (at < 0) throw notFound('Point');
  const fixed = fixedRecording(db, pkg, contentId);
  if (fixed) throw conflict(`${fixed[0].toUpperCase()}${fixed.slice(1)} says the points in the order you recorded them`, 'Record it again in the new order, or record the points as takes (AI Edit → Takes): a video joined from takes follows any order.');
  return { pkg, at };
}

const lastIsCta = (scenes) => scenes.at(-1)?.role === 'cta';

/**
 * Move a point one place earlier (`up`) or later (`down`). The hook stays first and a closing call
 * to action stays last. Returns { versionNo, rejoining? | waitingFor? | queued? }.
 */
export function movePoint(db, settings, contentId, sceneId, dir) {
  if (!['up', 'down'].includes(dir)) throw invalid('Move a point up or down');
  const { pkg, at } = pointAt(db, contentId, sceneId);
  const to = dir === 'up' ? at - 1 : at + 1;
  const last = pkg.scenes.length - 1;
  if (at === 0 || to <= 0) throw invalid('The hook stays the first point');
  if (to > last) throw invalid('This is already the last point');
  if (lastIsCta(pkg.scenes) && (at === last || to === last)) throw invalid('The call to action stays the last point');
  const startVersion = currentVersion(db, contentId).id;
  const scenes = pkg.scenes.map((s, i) => (i === at ? pkg.scenes[to] : i === to ? pkg.scenes[at] : s));
  const next = { ...pkg, scenes, ...(pkg.storyboard ? { storyboard: storyboardFor(pkg.storyboard, scenes) } : {}), ...(pkg.takePlan ? { takePlan: planFor(pkg.takePlan, scenes) } : {}) };
  assertUnchanged(db, contentId, startVersion, 'The script changed meanwhile: try again');
  const saved = saveJoinedChange(db, settings, contentId, pkg, next, `Point ${at + 1} moved ${dir === 'up' ? 'up' : 'down'} to ${to + 1}`);
  recordDecision(db, contentId, 'point.move', { from: at + 1, to: to + 1, role: pkg.scenes[at].role });
  return saved;
}

/**
 * Take a point out of the script (with its claims that no other point carries). The hook stays, and
 * a script keeps at least three points. Returns { versionNo, rejoining? | waitingFor? | queued? }.
 */
export function removePoint(db, settings, contentId, sceneId) {
  const { pkg, at } = pointAt(db, contentId, sceneId);
  if (at === 0) throw invalid('The hook stays: change its words in the script instead');
  if (pkg.scenes.length <= MIN_POINTS) throw invalid(`A video keeps at least ${MIN_POINTS} points`);
  const startVersion = currentVersion(db, contentId).id;
  const scenes = pkg.scenes.filter((_, i) => i !== at);
  const used = new Set(scenes.flatMap((s) => s.claimIds ?? []));
  const next = {
    ...pkg,
    scenes,
    claims: pkg.claims.filter((c) => used.has(c.id)),
    ...(pkg.storyboard ? { storyboard: storyboardFor(pkg.storyboard, scenes) } : {}),
    ...(pkg.takePlan ? { takePlan: planFor(pkg.takePlan, scenes) } : {}),
  };
  assertUnchanged(db, contentId, startVersion, 'The script changed meanwhile: try again');
  const saved = saveJoinedChange(db, settings, contentId, pkg, next, `Point ${at + 1} taken out`);
  recordDecision(db, contentId, 'point.remove', { at: at + 1, role: pkg.scenes[at].role, of: pkg.scenes.length });
  return saved;
}

/**
 * Whether "Split in two" and "Say it again" are offered, and what the new voice then costs him; null for a recording. They are for
 * a video the app speaks with its own AI voice: a recording says its words once, in one piece. A voice run makes every line again
 * (src/cloud/voice-runs.js), and such a video is held after a change, so nothing is made before he approves the plan again.
 */
export function lineTools(db, settings, contentId, pkg) {
  if (!pkg?.fullAi || pkg.takePlan || !usesAppVoice(db, settings, contentId, pkg) || fixedRecording(db, pkg, contentId)) return null;
  const { provider } = voiceFor(settings, pkg);
  if (PAID_VOICES.has(provider)) return { again: 'paid' };
  return { again: STORED_NARRATION_ENGINES.has(provider) && provider !== 'zonos' ? 'kaggle' : 'here' };
}

/** One of the editor's own point commands (edit-project.js), saved as a change of the plan. */
function changeLine(db, settings, contentId, sceneId, command, note) {
  const { pkg, at } = pointAt(db, contentId, sceneId);
  if (!lineTools(db, settings, contentId, pkg)) throw conflict('This is for a video the app speaks with an AI voice', 'In a recording, say the new line yourself and record it.');
  if (pkg.scenes.length >= MAX_POINTS) throw invalid(`A video has at most ${MAX_POINTS} points`);
  const startVersion = currentVersion(db, contentId).id;
  const next = applyEditorCommand(createEditProject(pkg), command).project.package;
  assertUnchanged(db, contentId, startVersion, 'The script changed meanwhile: try again');
  return saveJoinedChange(db, settings, contentId, pkg, next, note(at));
}

/** `wordIndex` counts the words that stay in the first line. */
export const splitLine = (db, settings, contentId, sceneId, wordIndex) => changeLine(db, settings, contentId, sceneId,
  { type: 'point.split', sceneId, wordIndex }, (at) => `Point ${at + 1} split in two`);

/** A copy right after the point; a closing call to action gets its copy before it, so it stays last. */
export const repeatPoint = (db, settings, contentId, sceneId) => changeLine(db, settings, contentId, sceneId,
  { type: 'point.duplicate', sceneId }, (at) => `Point ${at + 1} said again`);
