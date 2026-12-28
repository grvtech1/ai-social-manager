// The picture plan as its screen needs it, beside what the older AI Edit tab shows (src/web/api-storyboard.js): the version,
// whether the approval still counts, seconds of each scene, the honest check of scene 1, flags per scene, and what approving
// starts. Pure: the caller reads the database (the voice, the AI clip choices, what the video waits for) and passes it in.
import { hookChecksFor } from '../qc/hook.js';
import { productionNotes } from '../scripting/production-notes.js';
import { changedSince, planApproved } from './plan-approval.js';

export const SHORT_SCENE_SECONDS = 1.5;
const PACE = 2.6; // words a second when the setting is missing (the same as production-notes.js)

const round2 = (n) => Math.round(n * 100) / 100;
const wordCount = (text) => (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).length;

const NOT_WORDS = new Set(['type', 'assetId', 'marker', 'fit']);

/** The words a card draws (its headline, items, labels, numbers, steps, lines), in the order the card has them: what the approval covers beside the narration. */
export const visualWords = (visual) => Object.entries(visual ?? {})
  .filter(([key]) => !NOT_WORDS.has(key))
  .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
  .filter((value) => typeof value === 'string' && value.trim())
  .map((value) => value.trim());

/**
 * [{ start, seconds, approx }] per scene: from the video itself when it is cut from his takes (video-clock.js), from the voice when it is this script's
 * (make-voice.js voiceOf `measured`), else from the words.
 */
function timings(pkg, voice, pace, clock) {
  if (clock && pkg.scenes.every((s) => clock.scenes[s.id])) return pkg.scenes.map((s) => ({ ...clock.scenes[s.id], approx: false }));
  let at = 0;
  return pkg.scenes.map((s, i) => {
    const m = voice?.measured ? voice.scenes?.[i] : null;
    if (m) return { start: m.start, seconds: round2(m.end - m.start), approx: false };
    const seconds = round2(wordCount(s.narration) / pace);
    const start = at;
    at = round2(at + seconds);
    return { start, seconds, approx: true };
  });
}

function flagsOf(pkg, times, pace) {
  const notes = productionNotes(pkg, { wordsPerSecond: pace }).notes;
  return pkg.scenes.map((s, i) => [
    ...notes.filter((n) => n.sceneIds.includes(s.id)).map(({ id, message }) => ({ id, message })),
    ...(wordCount(s.narration) > 0 && times[i].seconds < SHORT_SCENE_SECONDS ? [{ id: 'scene.too-short', message: `This scene is under ${SHORT_SCENE_SECONDS} seconds.` }] : []),
  ]);
}

/** The honest check of scene 1: the hook checks (advice, never a promise) and what a scene 1 like this cannot do. */
function openingOf(pkg) {
  const first = pkg.scenes[0];
  const notes = [];
  if (first?.broll?.kind === 'ai') notes.push({ id: 'opening.ai-clip', message: 'An AI clip never opens a video.' });
  if (first?.broll?.kind === 'motion' && (pkg.presenter?.mode ?? 'none') === 'none') notes.push({ id: 'opening.no-face-card', message: 'Scene 1 is a card with no face. The first 3 seconds rest on the words.' });
  return { sceneId: first?.id ?? null, checks: hookChecksFor(pkg, pkg.recommendedHook ?? 0).map(({ id, status }) => ({ id, status })), notes };
}

/**
 * What approving starts, in the words of the step approval-step.js's nextStep picks (the approve route does exactly that step):
 * a new voice first (`voice`), AI clips on Kaggle (their shots go there; about `minutes` of the week's GPU, `left` = what new work may still use,
 * null = not known; `again` when clips were asked for before), a render on
 * this PC (`withoutClips`: points that have no clip), or nothing until `waitsFor` is there.
 */
function afterApprove({ step, clips, waitsFor, newVoice, waits }) {
  const voice = newVoice ? { voice: { engine: newVoice.engine, leavesPc: newVoice.leavesPc } } : {};
  const ask = clips ? { engine: clips.engine, label: clips.label, count: clips.count, leavesPc: true, minutes: clips.minutes, left: clips.left, ...(clips.askedBefore ? { again: true } : {}) } : null;
  if (step === 'voice' || step === 'clips') return { renders: false, aiClips: clips?.count > 0 ? ask : null, waitsFor: null, ...voice };
  if (step === 'wait') return { renders: false, aiClips: clips?.stuck ? ask : null, waitsFor: waits, ...voice };
  return { renders: !waitsFor, aiClips: null, ...(clips?.haveClips ? { withoutClips: clips.without } : {}), waitsFor: waitsFor ?? null };
}

/**
 * { pkg, versionId, voice (make-voice.js voiceOf's answer, or null), clock (video-clock.js's answer, or null), wordsPerSecond, clips ({ engine, label, count } of the AI
 * clips approving would ask for, or null), waitsFor (what the video waits for from him, or null) }.
 */
export function planView({ pkg, versionId, voice = null, clock = null, wordsPerSecond = PACE, step = 'render', clips = null, waitsFor = null, newVoice = null, waits = null, blocked = null }) {
  const pace = Number.isFinite(wordsPerSecond) && wordsPerSecond > 0 ? wordsPerSecond : PACE;
  const times = timings(pkg, voice, pace, clock);
  const flags = flagsOf(pkg, times, pace);
  const approved = planApproved(pkg);
  const last = times[times.length - 1];
  return {
    versionId,
    approved,
    outdated: Boolean(pkg.storyboard?.approvedAt) && !approved,
    changed: changedSince(pkg),
    totalSeconds: last ? round2(last.start + last.seconds) : 0,
    approx: times.some((t) => t.approx),
    scenes: pkg.scenes.map((s, i) => ({ sceneId: s.id, ...times[i], flags: flags[i] })),
    opening: openingOf(pkg),
    // The run his approval waited for failed (voice or clips): the approval is taken back and he approves again to try once more.
    blocked,
    failed: pkg.storyboard?.waiting?.failed ? pkg.storyboard.waiting.kind : null,
    afterApprove: afterApprove({ step, clips, waitsFor, newVoice, waits }),
  };
}
