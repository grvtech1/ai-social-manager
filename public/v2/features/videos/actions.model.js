// v2 Videos fix (9 Nov), group 2: which actions a video offers on its page. The owner found them inside the old page behind "More tools"
// and asked for them outside, easy and simple; on 7 Dec he said it again, so no tool hides behind a menu now: every action that applies is a
// visible button, in up to four groups ("Make it as", "Make the video", "Script", "This video"); a group with nothing in it is not drawn, and an action
// that cannot apply is not shown. Pure: no document, no network.
// The rules are the server's: src/content/states.js (which state may become rejected, cancelled or scripted again) and src/web/phone.js
// (what the phone may not start), and the old page's: public/js/views/studio.js LOCKED_UI (no recording, voice, layout or prompter tools once
// a video is approved, scheduled, uploading or published).
import { stage as stageOf } from '../../shared/status-model.js';

const REJECTABLE = new Set(['idea', 'researched', 'scripted', 'review_required']); // -> rejected
const CANCELLABLE = new Set(['idea', 'researched', 'scripted', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'rejected', 'expired']); // -> cancelled
const REMAKE = new Set(['scripted', 'rejected', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'expired']); // -> scripted (a new script)
const APPROVED_STATES = new Set(['approved', 'scheduled']); // media and AI script tools belong before approval (the old page hid its media tools too)
const RISO = new Set(['scripted', 'rendered', 'review_required', 'failed']); // a script may become a Riso reel (src/riso/from-content/start.js)
/** The groups in the order they are drawn, and the order of the buttons in each. Cancel is last of all. */
const GROUPS = Object.freeze([
  Object.freeze({ id: 'makeAs', ids: Object.freeze(['fullai', 'riso', 'reel3d']) }),
  Object.freeze({ id: 'make', ids: Object.freeze(['record', 'upload', 'aiclips', 'image', 'presenter', 'prompter']) }),
  Object.freeze({ id: 'script', ids: Object.freeze(['regenerate', 'compare', 'variant']) }),
  Object.freeze({ id: 'video', ids: Object.freeze(['export', 'manual', 'feedback', 'reject', 'moreTools', 'cancel']) }),
]);
/** Every action a video page can offer, in the order of the page. */
export const TOOL_IDS = Object.freeze(GROUPS.flatMap((g) => g.ids));
/** Started only on the laptop (src/web/phone.js PHONE_BLOCKED: /api/content/:id/ai-clips and /full-ai write, /api/riso write, /api/engine-reels). */
export const LAPTOP_ONLY = Object.freeze(['aiclips', 'fullai', 'riso', 'reel3d']);

/** What the rules need, from the detail answer (GET /api/content/:id) and the core's Video. */
export function actionInput(d, video, { laptop = true, noVoice = false } = {}) {
  const stage = stageOf(video);
  return Object.freeze({
    state: d?.item?.state ?? video.state, stage, live: stage === 'live' || stage === 'learned',
    busy: video.jobs.length > 0 || video.state === 'uploading', // the app is at work on it (writing, editing, uploading)
    postFailed: video.posts.some((p) => ['failed', 'missed', 'held_for_review'].includes(p.state)), // live on one platform, another did not take it
    manualCheck: video.posts.some((p) => p.manualCheck), // a post waits for his own check: pasting its link must be open
    hasScript: Boolean(d?.version), hasRender: Boolean(d?.render), approved: Boolean(d?.item?.approved_version_id),
    language: d?.item?.language ?? 'en', laptop: laptop !== false,
    noVoice: noVoice === true, // the status box already offers "Make the AI voice" and "Record yourself": the panel leaves those two out
  });
}

/** What Regenerate can make again: a video waiting for his recording only gets a new script; checks again only when a video exists. */
export function remakeOptions(x) {
  if (x.live || x.busy || !x.hasScript || !REMAKE.has(x.state)) return Object.freeze([]);
  if (x.stage === 'record') return Object.freeze(['script']);
  return Object.freeze([...(x.hasRender ? ['qc'] : []), 'render', 'script']);
}

/** { groups: [{ id, ids }] (only groups with something in them), ids (every action, in the order of the page), locked (the ones the phone may not start) }. */
export function videoActions(x) {
  const none = Object.freeze({ groups: Object.freeze([]), ids: Object.freeze([]), locked: Object.freeze([]) });
  if (x.state === 'cancelled') return none;
  const open = !x.live && !x.busy; // not live, nothing running: the video can still change
  const media = open && x.hasScript && !APPROVED_STATES.has(x.state);
  const can = {
    fullai: media && !x.noVoice, riso: media && x.language === 'hinglish' && RISO.has(x.state) && !x.approved, reel3d: media,
    record: media && !x.noVoice, upload: media, aiclips: media, image: media, presenter: media, prompter: media,
    regenerate: remakeOptions(x).length > 0, compare: media, variant: !x.busy && x.hasScript && x.language !== 'hinglish',
    export: !x.busy && x.approved && x.hasRender,
    // live on YouTube but Instagram refused it: he posts it by hand and says so here. A post waiting for his check is
    // always open to it (while "uploading", or with the approval gone: the server settles that post).
    manual: x.manualCheck || (!x.busy && (!x.live || x.postFailed) && x.approved && x.hasRender),
    feedback: !x.busy && x.hasScript,
    reject: open && REJECTABLE.has(x.state) && x.hasScript,
    moreTools: true, // the old page, for the few tools not rebuilt here (covers, shot sheet, hook check)
    cancel: !x.live && x.state !== 'uploading' && CANCELLABLE.has(x.state),
  };
  const groups = GROUPS.map((g) => Object.freeze({ id: g.id, ids: Object.freeze(g.ids.filter((id) => can[id])) })).filter((g) => g.ids.length > 0);
  const ids = groups.flatMap((g) => g.ids);
  return Object.freeze({ groups: Object.freeze(groups), ids: Object.freeze(ids), locked: Object.freeze(x.laptop ? [] : ids.filter((id) => LAPTOP_ONLY.includes(id))) });
}
