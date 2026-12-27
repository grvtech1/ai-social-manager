// "How it looks" for one video: every choice of that sheet as one new version and one render. Each choice is the same pure
// step its own older route saves (presenter-actions.js, cold-open.js); here they run one after another, the package is
// checked once and saved once. checkHow says what a press would start, and saves nothing.
import { coldOpenStep } from './cold-open.js';
import { PAID_VOICES } from './line-edit-voice.js';
import { validatePackage } from './package-schema.js';
import { PLAN_WAIT, planApproved, settleApproval } from './plan-approval.js';
import {
  LOCKED, assertPresenterChoice, assertUnchanged, cardStyleStep, editablePackage, layoutStep, lookStep, noteChange,
  planHeldFor, presenterStep, saveAndRender, splitOrderStep, usesAppVoice, waitingFor,
} from './presenter-actions.js';
import { editCost, getItem } from './store.js';
import { recordDecision } from '../analytics/edit-learning.js';
import { AppError, conflict, invalid } from '../core/errors.js';
import { voiceFor } from '../media/voice-engines.js';

const TAKE_BACK = 'Take the OK back on Check first, then change how it looks.';
// What he is told for a video that may not change any more (LOCKED in presenter-actions.js).
const LOCKED_WORDS = Object.freeze({
  approved: ['This video has your OK', TAKE_BACK],
  scheduled: ['This video has your OK', TAKE_BACK],
  uploading: ['This video is being posted', 'It cannot change now.'],
  published: ['This video is live', 'It cannot change any more.'],
});

// The words of the version's note, one for each choice that changed.
const NOTE = Object.freeze({ presenter: 'you on screen', look: 'the look of your recording', splitOrder: 'which half', cardStyle: 'card style', layouts: 'half or full', coldOpen: 'the first second' });

/** The script this change starts from: still changeable, and the one the sheet showed (`versionId`). */
function startOf(db, contentId, versionId) {
  const { state } = getItem(db, contentId);
  if (LOCKED.has(state)) throw conflict(...LOCKED_WORDS[state]);
  const pkg = editablePackage(db, contentId);
  assertUnchanged(db, contentId, versionId, 'The script changed while this was open. Open How it looks again.');
  return pkg;
}

/**
 * A new version takes his OK back and cancels the posts that wait (store.js addVersion), also on a video whose state does not
 * say so (one platform failed for good, another is still planned). The page must name exactly these, so that he was asked
 * about them; this is how PUT .../package has it.
 */
function assertNamed(db, contentId, { expectedApprovalId = null, expectedWaitingPostIds = [] }) {
  const { approvalId, waitingPostIds } = editCost(db, contentId);
  const same = expectedApprovalId === approvalId && expectedWaitingPostIds.length === waitingPostIds.length
    && waitingPostIds.every((id) => expectedWaitingPostIds.includes(id));
  if (!same) throw new AppError('approval_changed', 'The OK or the waiting posts of this video changed since you opened it. Nothing was saved.', { status: 409 });
}

/** His presenter choice over what the video has: what he leaves out stays. The same choice again changes nothing. */
function presenterChange(db, settings, contentId, pkg, want) {
  const now = pkg.presenter ?? { mode: 'none', assetId: null };
  const mode = want.mode ?? now.mode;
  const sameMode = mode === now.mode;
  const assetId = want.assetId ?? (sameMode ? now.assetId ?? null : null);
  const focusY = want.focusY ?? null;
  const background = want.background ?? null;
  const room = now.background ?? (mode === 'camera' ? settings.presenter.background : 'original');
  const same = sameMode && assetId === (now.assetId ?? null)
    && (focusY === null || focusY === (now.focusY ?? settings.presenter.focusY))
    && (background === null || background === room);
  if (same) return { unchanged: true };
  const choice = { mode, assetId, focusY, background };
  assertPresenterChoice(db, settings, choice, contentId);
  return presenterStep(db, settings, contentId, pkg, choice);
}

/** The package with every choice on it, what changed, and what to remember of it once it is saved. */
function planHow(db, settings, contentId, choice) {
  const pkg = startOf(db, contentId, choice.versionId);
  const steps = [
    ['presenter', choice.presenter && ((p) => presenterChange(db, settings, contentId, p, choice.presenter))],
    ['look', choice.look !== undefined && ((p) => lookStep(p, choice.look))],
    ['splitOrder', choice.splitOrder !== undefined && ((p) => splitOrderStep(settings, p, choice.splitOrder))],
    ['cardStyle', choice.cardStyle !== undefined && ((p) => cardStyleStep(p, choice.cardStyle))],
    ['layouts', choice.layouts && ((p) => layoutStep(p, choice.layouts))],
    ['coldOpen', choice.coldOpen !== undefined && ((p) => coldOpenStep(p, choice.coldOpen))],
  ];
  const done = steps.reduce((acc, [name, run]) => {
    if (!run) return acc;
    const step = run(acc.next);
    if (step.unchanged) return acc;
    return { next: step.pkg, changed: [...acc.changed, name], results: [...acc.results, step] };
  }, { next: pkg, changed: [], results: [] });
  if (done.changed.length) {
    const checked = validatePackage(done.next);
    if (!checked.ok) throw invalid(`These choices do not fit this script: ${checked.issues.map((i) => i.message).join('; ')}`);
  }
  return { pkg, ...done };
}

/**
 * What the press would do, with nothing saved: { unchanged: true } or { changed, waitingFor, appVoice, endsPlanOk,
 * approvalId, waitingPostIds, autoPost, paidVoice }. `appVoice`: his own sound is replaced by the app's voice. `endsPlanOk`:
 * his OK on the picture plan ends. `approvalId`, `waitingPostIds`: his OK on the video and the posts that would be cancelled
 * with it. `autoPost`, `paidVoice`: the video is made now, and it may then post itself, or its voice costs credits.
 */
export function checkHow(db, settings, contentId, choice) {
  const { pkg, next, changed } = planHow(db, settings, contentId, choice);
  if (!changed.length) return { unchanged: true };
  const after = settleApproval(pkg, next);
  const wait = waitingFor(db, settings, contentId, after) ?? (planHeldFor(db, settings, contentId, after) ? PLAN_WAIT : null);
  return {
    changed,
    waitingFor: wait,
    appVoice: !usesAppVoice(db, settings, contentId, pkg) && usesAppVoice(db, settings, contentId, after),
    endsPlanOk: Boolean(pkg.fullAi) && planApproved(pkg) && !planApproved(after),
    ...editCost(db, contentId),
    autoPost: !wait && settings.publishing.mode === 'auto' && Boolean(settings.publishing.auto?.enabled),
    paidVoice: !wait && usesAppVoice(db, settings, contentId, after) && PAID_VOICES.has(voiceFor(settings, after).provider),
  };
}

/** One new version and one render (or what it waits for): { versionNo, changed, queued | waitingFor } or { unchanged: true }. */
export function saveHow(db, settings, contentId, choice) {
  const { pkg, next, changed, results } = planHow(db, settings, contentId, choice);
  if (!changed.length) return { unchanged: true };
  assertNamed(db, contentId, choice);
  const saved = saveAndRender(db, settings, contentId, next, `How it looks: ${changed.map((c) => NOTE[c]).join(', ')}`);
  for (const step of results) {
    if (step.decision) recordDecision(db, contentId, ...step.decision);
    for (const line of step.lines ?? []) noteChange(db, contentId, pkg, line.sceneId, line.kind, line.show);
  }
  return { ...saved, changed };
}
