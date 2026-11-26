// v2 Videos fix (9 Nov), group 2: which actions a video offers on its page. The owner found them inside the old page behind "More tools"
// and asked for them outside, easy and simple. At most two buttons sit next to "Edit video" (with the status box's own button and More,
// four in all); the rare ones are in More; an action that cannot apply is not shown. Pure: no document, no network.
// The rules are the server's: src/content/states.js (which state may become rejected, cancelled or scripted again) and src/web/phone.js
// (what the phone may not start).
import { stage as stageOf } from '../../shared/status-model.js';

const REJECTABLE = new Set(['idea', 'researched', 'scripted', 'review_required']); // -> rejected
const CANCELLABLE = new Set(['idea', 'researched', 'scripted', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'rejected', 'expired']); // -> cancelled
const REMAKE = new Set(['scripted', 'rejected', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'expired']); // -> scripted (a new script)
const APPROVED_STATES = new Set(['approved', 'scheduled']); // media and AI script tools belong before approval (the old page hid its media tools too)
const ROW_STAGES = new Set(['record', 'review', 'ready']); // where Regenerate is an everyday button; elsewhere it waits in More
const MENU_ORDER = Object.freeze(['upload', 'aiclips', 'image', 'compare', 'variant', 'export', 'manual', 'regenerate', 'feedback', 'moreTools', 'cancel']);
/** Started only on the laptop (src/web/phone.js PHONE_BLOCKED: /api/content/:id/ai-clips write). */
export const LAPTOP_ONLY = Object.freeze(['aiclips']);

/** What the rules need, from the detail answer (GET /api/content/:id) and the core's Video. */
export function actionInput(d, video, { laptop = true } = {}) {
  const stage = stageOf(video);
  return Object.freeze({
    state: d?.item?.state ?? video.state, stage, live: stage === 'live' || stage === 'learned',
    busy: video.jobs.length > 0 || video.state === 'uploading', // the app is at work on it (writing, editing, uploading)
    postFailed: video.posts.some((p) => ['failed', 'missed', 'held_for_review'].includes(p.state)), // live on one platform, another did not take it
    manualCheck: video.posts.some((p) => p.manualCheck), // a post waits for his own check: pasting its link must be open
    hasScript: Boolean(d?.version), hasRender: Boolean(d?.render), approved: Boolean(d?.item?.approved_version_id),
    language: d?.item?.language ?? 'en', laptop: laptop !== false,
  });
}

/** What Regenerate can make again: a video waiting for his recording only gets a new script; checks again only when a video exists. */
export function remakeOptions(x) {
  if (x.live || x.busy || !x.hasScript || !REMAKE.has(x.state)) return Object.freeze([]);
  if (x.stage === 'record') return Object.freeze(['script']);
  return Object.freeze([...(x.hasRender ? ['qc'] : []), 'render', 'script']);
}

/** { row, menu, locked }: the buttons next to Edit video, the More menu in order (Cancel last), and the entries the phone may not start. */
export function videoActions(x) {
  const none = Object.freeze({ row: Object.freeze([]), menu: Object.freeze([]), locked: Object.freeze([]) });
  if (x.state === 'cancelled') return none;
  const remake = remakeOptions(x).length > 0;
  const open = !x.live && !x.busy; // not live, nothing running: the video can still change
  const media = open && x.hasScript && !APPROVED_STATES.has(x.state);
  const row = [
    ...(remake && ROW_STAGES.has(x.stage) ? ['regenerate'] : []),
    ...(open && REJECTABLE.has(x.state) && x.hasScript ? ['reject'] : []),
  ];
  const can = {
    upload: media, aiclips: media, image: media, compare: media,
    variant: !x.busy && x.hasScript && x.language !== 'hinglish',
    export: !x.busy && x.approved && x.hasRender,
    // live on YouTube but Instagram refused it: he posts it by hand and says so here. A post waiting for his check is
    // always open to it (while "uploading", or with the approval gone: the server settles that post).
    manual: x.manualCheck || (!x.busy && (!x.live || x.postFailed) && x.approved && x.hasRender),
    regenerate: remake && !row.includes('regenerate'),
    feedback: !x.busy && x.hasScript,
    moreTools: true, // the old page, for the few tools not rebuilt here (covers, layout, shot sheet, hook check)
    cancel: !x.live && x.state !== 'uploading' && CANCELLABLE.has(x.state),
  };
  const menu = MENU_ORDER.filter((id) => can[id]);
  const locked = x.laptop ? [] : menu.filter((id) => LAPTOP_ONLY.includes(id));
  return Object.freeze({ row: Object.freeze(row), menu: Object.freeze(menu), locked: Object.freeze(locked) });
}
