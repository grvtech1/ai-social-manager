// Presenter and clip-half actions from the Studio. Each one stores a new version (so any
// approval is revoked and the video is reviewed again) and queues a render — unless the video
// is waiting for one of your recordings, in which case it waits instead of failing.
import { addVersion, currentVersion, getItem } from './store.js';
import { beforeFirstJoin, editorSourcePackage } from './editor-source.js';
import { assertNotFinished, finishedReelOf } from './finished-reel.js';
import { PLAN_WAIT, planHash, planHeld } from './plan-approval.js';
import { applyPresenter, presenterMode, setBroll, withDisclosures } from './presenter.js';
import { PRESENTER_MODES, BROLL_KINDS, LOOK_LABELS, LOOK_NAMES, SPLIT_ORDERS, STUDIO_GRADE_NAMES, motionSchema, pageBrollSchema, brollSchema, validatePackage, STORY_KINDS } from './package-schema.js';
import { voiceFor } from '../media/voice-engines.js';
import { findPhrase } from '../media/page-text.js';
import { findTarget } from '../media/page-typing.js';
import { evidenceByIds } from '../research/evidence.js';
import { quoteFits, sourceText } from '../research/source-words.js';
import { privateDetail } from '../core/pii.js';
import { pointKind, recordDecision } from '../analytics/edit-learning.js';
import { enqueue } from '../jobs/queue.js';
import { stockCredit } from '../media/stock.js';
import { usesAiClips } from './line-facts.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { getSettings } from '../core/settings.js';

export const CLIP_MODES = new Set(['camera', 'avatar']);
export const PRESENTER_KIND = { photo: 'presenter_photo', camera: 'presenter_video', avatar: 'avatar_video' };
export const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);

export const hasOwnNarration = (db, contentId) => Boolean(db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", contentId));

/** What this video is waiting for from you before it can render, or null. */
export function waitingFor(db, settings, contentId, pkg) {
  if (beforeFirstJoin(pkg)) return null; // his takes are his face and his voice
  const mode = presenterMode(pkg);
  if (CLIP_MODES.has(mode) && !pkg.presenter.assetId) return `your ${mode === 'avatar' ? 'AI avatar' : 'camera'} clip`;
  if (mode === 'photo' && !(pkg.presenter.assetId || settings.presenter.photoAssetId)) return 'your presenter photo (Setup → Presenter)';
  if (!CLIP_MODES.has(mode) && voiceFor(settings, pkg).provider === 'upload' && !hasOwnNarration(db, contentId)) return 'your voice recording';
  return null;
}

/**
 * What a version waits for from you, or null. A finished video edited outside the app and imported as it is
 * (version made by 'import', tools/app/import-finished.mjs) waits for nothing: its picture and sound are final, it
 * goes straight to review and approval. So does any version whose video is a finished reel (its words alone were edited).
 * A later version you or the AI write is made here again and waits as usual.
 */
export function recordingNeededFor(db, settings, contentId, version) {
  if (!version || version.created_by === 'import' || finishedReelOf(db, version.id)) return null;
  return waitingFor(db, settings, contentId, version.package);
}

/** An AI-voice video whose picture plan is not approved is kept, not rendered: what it waits for, or null. */
export function holdForPlan(db, contentId, pkg, settings = getSettings(db)) {
  if (!planHeldFor(db, settings, contentId, pkg)) return null;
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `Waiting for ${PLAN_WAIT}`, contentId);
  return PLAN_WAIT;
}

/** True when the app's own AI voice is what the render uses for this video: not the sound of his clip, not his recording (as render.js reads them). */
export const usesAppVoice = (db, settings, contentId, pkg) =>
  !CLIP_MODES.has(presenterMode(pkg)) && voiceFor(settings, pkg).provider !== 'upload' && !hasOwnNarration(db, contentId);

/** An AI-voice video (the app makes its voice) whose picture plan is not approved: it is kept, not made. */
export const planHeldFor = (db, settings, contentId, pkg) => planHeld(pkg) && usesAppVoice(db, settings, contentId, pkg);

/** Hold a freshly scripted video until your recording arrives (no failed renders), or until its picture plan is approved. */
export function holdIfWaiting(db, settings, contentId) {
  const pkg = currentVersion(db, contentId).package;
  const wait = waitingFor(db, settings, contentId, pkg);
  if (wait) db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `Waiting for ${wait}`, contentId);
  return wait ?? holdForPlan(db, contentId, pkg, settings);
}

/**
 * The current script of a video that may still change (not approved, scheduled or published, and not a finished reel, which the
 * change would replace). `draft`: only the Edit screen's draft changes; its Apply says first that a finished reel is replaced.
 * It is the script the render reads: after his Edit cuts, the joined clip is the presenter (editor-source.js), so a new version
 * keeps the cuts, and while that join is unfinished this refuses. `asStored`: the version as saved, for a caller that works on
 * the takes (the join itself) or puts another clip on the video.
 */
export function editablePackage(db, contentId, { draft = false, asStored = false } = {}) {
  const item = getItem(db, contentId);
  if (LOCKED.has(item.state)) throw conflict(`This video is ${item.state}`, 'Edit the script first (that creates a new version to review) if you want to change it.');
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script yet');
  if (draft) return version.package;
  assertNotFinished(db, contentId);
  return asStored ? version.package : editorSourcePackage(db, version);
}

/**
 * A job that ran a while (an AI call, captures) saves only onto the version it started from
 * (`versionId`) and only while the video can still be edited: otherwise `message` (a conflict) —
 * never saved over a change he made meanwhile.
 */
export function assertUnchanged(db, contentId, versionId, message) {
  const item = getItem(db, contentId);
  if (LOCKED.has(item.state)) throw conflict(`This video is ${item.state}`, 'Edit the script first (that creates a new version to review) if you want to change it.');
  if (item.current_version_id !== versionId) throw conflict(message);
}

/**
 * Store `pkg` as a new version and render it, or hold it while his recording is missing or its picture plan is not approved. `later`: he is in the
 * middle of an edit, so the video is made when he presses Next there.
 */
export function saveAndRender(db, settings, contentId, pkg, note, { limits = null, later = false } = {}) {
  assertNotFinished(db, contentId);
  const v = addVersion(db, contentId, pkg, { createdBy: 'owner', note, actor: 'owner' });
  const wait = holdIfWaiting(db, settings, contentId);
  if (wait) return { versionNo: v.version_no, waitingFor: wait, ...(wait === PLAN_WAIT ? { heldForPlan: true } : {}) };
  if (later) return { versionNo: v.version_no };
  enqueue(db, { type: 'content.render', payload: { contentId, chain: true, ...(limits ?? {}) }, idempotencyKey: `render:${v.id}`, maxAttempts: 2 });
  return { versionNo: v.version_no, queued: true };
}

function assetOfKind(db, id, kinds) {
  const a = db.get('SELECT * FROM assets WHERE id = ?', id);
  if (!a) throw notFound('File');
  if (!kinds.includes(a.kind)) throw invalid(`That file is a ${a.kind.replace(/_/g, ' ')}; this needs a ${kinds.map((k) => k.replace(/_/g, ' ')).join(' or ')}`);
  return a;
}

// Each setting below is a pure step (package in, package and note out: it reads, saves nothing) and a setter that saves it.
// "How it looks" (how-save.js) runs several steps and saves once.

/** What is wrong with a presenter choice whatever the video is: thrown before the video is even looked at. */
export function assertPresenterChoice(db, settings, { mode, assetId = null, background = null, studioGrade = null, backdropAssetId = null }, contentId) {
  if (!PRESENTER_MODES.includes(mode)) throw invalid('Choose none, photo, camera or avatar');
  // 'animated' is in PRESENTER_MODES (package-schema.js) but is set by the animated-render pipeline,
  // not by this presenter-settings action.  PRESENTER_KIND['animated'] is undefined, so guard early.
  if (mode === 'animated') throw conflict('Animated presenter is managed by the animated video builder — use the animated render workflow.', 'To set up the animated presenter, go to Studio → Animated video.');
  if (background !== null && background !== undefined && !['original', 'studio'].includes(background)) throw invalid('Background must be original or studio');
  if (studioGrade !== null && !STUDIO_GRADE_NAMES.includes(studioGrade)) throw invalid('Choose a valid studio colour profile');
  if (assetId) {
    const file = assetOfKind(db, assetId, [PRESENTER_KIND[mode]]);
    // A file of his library (of no video) or of this video; another video's only when this one shows it already.
    if (file.content_id && file.content_id !== contentId && currentVersion(db, contentId)?.package.presenter?.assetId !== assetId) {
      throw invalid('That file belongs to another video. Choose a file of this video or of your library.');
    }
  }
  if (backdropAssetId) assetOfKind(db, backdropAssetId, ['studio_backdrop']);
  if (mode === 'photo' && !assetId && !settings.presenter.photoAssetId) throw invalid('Upload your photo first (Setup → Presenter, or here)');
}

export function presenterStep(db, settings, contentId, pkg, { mode, assetId = null, focusY = null, background = null, studioGrade = null, backdropAssetId = null }) {
  const face = focusY === null || focusY === undefined ? pkg.presenter?.focusY ?? settings.presenter.focusY : Math.min(1, Math.max(0, Number(focusY)));
  // Camera clips: this video's background choice, else the one it had, else the Setup default.
  // Avatar clips: this video's choice or the one it had (a photo avatar keeps its own background).
  const bg = mode === 'camera' ? background ?? pkg.presenter?.background ?? settings.presenter.background : mode === 'avatar' ? background ?? pkg.presenter?.background : undefined;
  // An avatar clip made with your cloned voice is disclosed as a synthetic voice.
  const clonedVoice = mode === 'avatar' && assetId ? parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', assetId)?.meta_json, {})?.voice === 'clone' : false;
  const look = newCameraLook(settings, pkg, mode);
  const next = applyPresenter(pkg, { mode, assetId, focusY: face, background: bg, studioGrade, clonedVoice, ...(look ? { look } : {}), ...(backdropAssetId ? { backdrop: { assetId: backdropAssetId } } : {}) }, { ownVoice: hasOwnNarration(db, contentId) });
  return { pkg: next, note: `Presenter: ${mode}` };
}

export function setPresenter(db, settings, contentId, { renderLimits = null, ...choice }) {
  assertPresenterChoice(db, settings, choice, contentId);
  const stored = editablePackage(db, contentId, { asStored: true });
  // The clip the video names already is the one with his cuts on it; any other file replaces what is there.
  const keeps = choice.mode === 'camera' && Boolean(choice.assetId) && choice.assetId === stored.presenter?.assetId;
  const from = keeps ? editablePackage(db, contentId) : stored;
  const { pkg, note } = presenterStep(db, settings, contentId, from, keeps ? { ...choice, assetId: from.presenter.assetId } : choice);
  return saveAndRender(db, settings, contentId, pkg, note, { limits: renderLimits });
}

/**
 * The look a camera presenter starts with: Setup's default when the video gets its first camera clip and has never
 * had a look (his decision: the light polish for new camera videos); null when it keeps the look it has (also one
 * kept while he tried the photo layout), or is a camera video from before the look (it stays as recorded).
 */
export function newCameraLook(settings, pkg, mode) {
  return mode === 'camera' && !pkg.presenter?.look && pkg.presenter?.mode !== 'camera' ? settings.presenter.look : null;
}

/**
 * His camera clip's look for this video: "polish" (review 104's light polish, measured on the clip), "depth" (the same
 * with his room softly out of focus behind him) or "original" (as recorded). A new version, rendered again; a video in
 * the studio keeps the studio's own grade instead.
 */
const assertLookName = (look) => {
  if (!LOOK_NAMES.includes(look)) throw invalid('Choose the light polish (polish), the polish with your room out of focus (depth) or as recorded (original)');
};

export function lookStep(pkg, look) {
  assertLookName(look);
  if (presenterMode(pkg) !== 'camera') throw invalid('The look is for your camera clip', 'Use your camera recording first (AI Edit → Takes, or Studio → Layout & media).');
  if (pkg.presenter.background === 'studio') throw invalid('In the studio your clip takes the studio\'s colour profile', 'Choose your own room (Studio → Layout & media) to use the look.');
  const now = pkg.presenter.look ?? 'original';
  if (now === look) return { unchanged: true };
  return { pkg: { ...pkg, presenter: { ...pkg.presenter, look } }, note: `Look: ${LOOK_LABELS[look]}`, decision: ['look.presenter', { from: now, to: look }] };
}

/** A setter's end: the step's package checked, his choice remembered, one version and one render. */
function saveStep(db, settings, contentId, step, misfit) {
  const checked = validatePackage(step.pkg);
  if (!checked.ok) throw invalid(`${misfit}: ${checked.issues.map((i) => i.message).join('; ')}`);
  recordDecision(db, contentId, ...step.decision);
  return saveAndRender(db, settings, contentId, step.pkg, step.note);
}

export function setLook(db, settings, contentId, look) {
  assertLookName(look);
  const step = lookStep(editablePackage(db, contentId), look);
  if (step.unchanged) return { unchanged: true, look };
  return { ...saveStep(db, settings, contentId, step, 'The look does not fit this script'), look };
}

/**
 * Which half you take when a point is on half the screen, for this video: "faceTop" (you on top, the clip below)
 * or "clipTop" (the clip on top, you below). A new version, rendered again. 18 Oct: his choice per video.
 */
const assertSplitOrder = (order) => {
  if (!SPLIT_ORDERS.includes(order)) throw invalid('Choose you on top (faceTop) or the clip on top (clipTop)');
};

export function splitOrderStep(settings, pkg, order) {
  assertSplitOrder(order);
  if (presenterMode(pkg) === 'none') throw invalid('This video has no presenter, so there is no half screen to arrange', 'Choose your camera clip, photo or avatar first (Studio → Layout & media).');
  const now = pkg.presenter?.splitOrder ?? settings.presenter.splitOrder;
  if (now === order && pkg.presenter?.splitOrder) return { unchanged: true };
  return {
    pkg: { ...pkg, presenter: { ...pkg.presenter, splitOrder: order } },
    note: order === 'clipTop' ? 'Half screen: the clip on top, you below' : 'Half screen: you on top, the clip below',
    decision: ['layout.split_order', { from: now ?? null, to: order }],
  };
}

export function setSplitOrder(db, settings, contentId, order) {
  assertSplitOrder(order);
  const step = splitOrderStep(settings, editablePackage(db, contentId), order);
  if (step.unchanged) return { unchanged: true, splitOrder: order };
  return { ...saveStep(db, settings, contentId, step, 'The half-screen choice does not fit this script'), splitOrder: order };
}

/**
 * Per-video card style override: 'auto' clears the override (the topic-based Setup map decides),
 * 'blue' / 'pink' / 'neo' pins a specific style. A new version, rendered again.
 */
const assertCardStyle = (cardStyle) => {
  if (!['auto', 'blue', 'pink', 'neo'].includes(cardStyle)) throw invalid('Choose auto, blue, pink or neo');
};

export function cardStyleStep(pkg, cardStyle) {
  assertCardStyle(cardStyle);
  const now = pkg.cardStyle ?? 'auto';
  if (now === cardStyle) return { unchanged: true };
  const { cardStyle: _previous, ...withoutChoice } = pkg;
  return { pkg: cardStyle === 'auto' ? withoutChoice : { ...pkg, cardStyle }, note: `Card style: ${cardStyle}`, decision: ['card_style', { from: now, to: cardStyle }] };
}

export function setCardStyle(db, settings, contentId, cardStyle) {
  assertCardStyle(cardStyle);
  const step = cardStyleStep(editablePackage(db, contentId), cardStyle);
  if (step.unchanged) return { unchanged: true, cardStyle };
  return { ...saveStep(db, settings, contentId, step, 'The card style choice does not fit this script'), cardStyle };
}

const CLIP_ASSET_KIND = { stock: 'stock_video', recording: 'screen_recording', ai: 'ai_video' };

/** Where his clip starts and ends, as the script may hold them (package-schema.js brollSchema): numbers, and an end after the start. */
function assertClipEnds(pkg, sceneId) {
  const parsed = brollSchema.safeParse(pkg.scenes.find((s) => s.id === sceneId)?.broll ?? { kind: 'visual' });
  if (!parsed.success) throw invalid('The start or the end of the clip is not right: both are seconds, and the end comes after the start');
}

export function setSceneClip(db, settings, contentId, { sceneId, kind, assetId = null, prompt = null, clipStart = null, clipEnd = null }) {
  if (kind === 'page') throw invalid('A web page clip is set with the lines it highlights (Studio → Layout & media → Real web page)');
  if (kind === 'motion') throw invalid('A motion card is set with what it shows (Studio → Layout & media → Motion card)');
  if (!BROLL_KINDS.includes(kind)) throw invalid('Choose visual, stock, recording or ai');
  const pkg = editablePackage(db, contentId);
  const scene = pkg.scenes.find((s) => s.id === sceneId);
  if (!scene) throw notFound('Scene');
  if (scene.visual.type === 'media') throw invalid('This scene already shows your media');
  if ((kind === 'stock' || kind === 'ai') && scene.role === 'demo') throw invalid(`A demo scene must show the real thing — use a screen recording, not ${kind === 'ai' ? 'an AI clip' : 'a stock clip'}`);
  if (kind !== 'visual') assetOfKind(db, assetId, [CLIP_ASSET_KIND[kind]]);
  const withClip = setBroll(pkg, sceneId, { kind, assetId, ...(kind === 'ai' && prompt ? { prompt } : {}), ...(kind === 'visual' ? {} : { clipStart, clipEnd }) });
  assertClipEnds(withClip, sceneId);
  // Realistic AI video is labelled on screen (render) and on both platforms (these flags).
  const next = withDisclosures(withClip, { stockFootage: stockCredit(db, withClip), syntheticVideo: usesAiClips(db, withClip) });
  if (samePlan(pkg, next)) return { unchanged: true };
  return saveAndRender(db, settings, contentId, markOwn(next, sceneId, kind), `Scene ${pkg.scenes.indexOf(scene) + 1}: ${kind === 'ai' ? 'AI' : kind} clip`);
}

/**
 * A real web page as the scene's clip: a captured page ('page_still') and what it shows. Every
 * highlight must be on the captured page (checked against its word map, so a line that is not
 * there is named now, not discovered in a render). A demo point may show a page: it is real.
 */
export function setScenePage(db, settings, contentId, { sceneId, assetId, page, show = null, later = false }) {
  const pkg = editablePackage(db, contentId);
  const scene = pkg.scenes.find((s) => s.id === sceneId);
  if (!scene) throw notFound('Scene');
  if (scene.visual.type === 'media') throw invalid('This scene already shows your media');
  const asset = assetOfKind(db, assetId, ['page_still']);
  const parsed = pageBrollSchema.safeParse(page ?? {});
  if (!parsed.success) throw invalid(`The page clip is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  const spec = parsed.data;
  if (!spec.marks.length && !spec.stamps.length && !spec.type && !spec.click) throw invalid('Choose at least one line of the page to highlight');
  const meta = parseJson(asset.meta_json, null);
  if (!meta?.words) throw invalid('That page was captured without its words — capture it again');
  const missing = spec.marks.filter((m) => !findPhrase(meta.words, m.text, { near: m.near ?? null }));
  if (missing.length) throw invalid(`These lines are not on the page: ${missing.map((m) => `"${m.text}"`).join(', ')} — choose them on the page (click the first and last word)`);
  if (spec.type && !meta.fields?.[spec.type.field]) throw invalid('That form field is not on the captured page — choose the field on the page');
  if (spec.click && !findTarget(meta, spec.click.text)) throw invalid(`"${spec.click.text}" is not on the page — choose the button on the page`);
  if (spec.sourceId && !pkg.sources.some((s) => s.id === spec.sourceId)) throw invalid('That source is not in this script');
  // Face-first videos: half (you on top, the page below) or full screen (the page over your face).
  const withClip = setBroll(withShow(pkg, sceneId, show), sceneId, { kind: 'page', assetId, page: spec });
  const next = withDisclosures(withClip, { stockFootage: stockCredit(db, withClip), syntheticVideo: usesAiClips(db, withClip) });
  const checked = validatePackage(next);
  if (!checked.ok) throw invalid(`The page clip does not fit this point: ${checked.issues.map((i) => i.message).join('; ')}`);
  if (samePlan(pkg, next)) return { unchanged: true };
  const saved = saveAndRender(db, settings, contentId, markOwn(next, sceneId, 'page'), `Scene ${pkg.scenes.indexOf(scene) + 1}: real web page`, { later });
  noteChange(db, contentId, pkg, sceneId, 'page', show);
  return saved;
}

/** When the storyboard chose this point, his change to it is a decision the next storyboard learns from. */
export function noteChange(db, contentId, pkg, sceneId, to, show) {
  const sb = pkg.storyboard?.scenes.find((s) => s.sceneId === sceneId);
  if (sb) recordDecision(db, contentId, 'storyboard.change', { from: sb.kind, was: pointKind(pkg.scenes.find((s) => s.id === sceneId)), to, show, by: sb.by });
}

/** A press that leaves an AI-voice video's plan exactly as it is changes nothing: no version, no render, the approval stands. */
export const samePlan = (before, after) => Boolean(before.fullAi) && planHash(before) === planHash(after);

/** The storyboard with this scene recorded as his choice, so that making the plan again keeps it. */
function markOwn(pkg, sceneId, kind) {
  if (!pkg.storyboard) return pkg;
  const story = STORY_KINDS.includes(kind) ? kind : 'face'; // a clip, a recording or the scene card has no kind of its own there
  const scenes = pkg.storyboard.scenes.map((s) => (s.sceneId === sceneId ? { ...s, kind: story, by: 'owner', why: 'Changed by you.', notes: [] } : s));
  return { ...pkg, storyboard: { ...pkg.storyboard, scenes } };
}

/** Where a point's clip plays in a face-first video: 'full' (a cutaway over your face) or 'half' (you on top). */
export function withShow(pkg, sceneId, show) {
  if (show === null) return pkg;
  if (!['half', 'full'].includes(show)) throw invalid('Show it on half the screen or full screen');
  return { ...pkg, scenes: pkg.scenes.map((s) => {
    if (s.id !== sceneId) return s;
    const { shot: _s, layout: _l, ...rest } = s;
    return show === 'full' ? { ...rest, layout: 'face', shot: 'cutaway' } : { ...rest, layout: 'split' };
  }) };
}

/** Where a page or card point plays now, as the render reads it: its layout, else a cutaway is full and the rest half. */
export const showOf = (scene) => (scene.layout ? (scene.layout === 'split' ? 'half' : 'full') : scene.shot === 'cutaway' ? 'full' : 'half');

/** Half or full for each named point with a page or a card ({ sceneId: show }), recorded as his choice. `lines`: what changed. */
export function layoutStep(pkg, layouts) {
  const wanted = Object.entries(layouts);
  if (wanted.length && presenterMode(pkg) === 'none') throw invalid('This video has no presenter, so there is no half screen to arrange', 'Choose who is on screen first.');
  const lines = wanted.flatMap(([sceneId, show]) => {
    const n = pkg.scenes.findIndex((s) => s.id === sceneId) + 1;
    if (!n) throw notFound('Scene');
    const scene = pkg.scenes[n - 1];
    if (!['page', 'motion'].includes(scene.broll?.kind)) throw invalid(`Line ${n} has no page or card: there is nothing to show on half or full`);
    if (!['half', 'full'].includes(show)) throw invalid('Show it on half the screen or full screen');
    return showOf(scene) === show ? [] : [{ n, sceneId, show, kind: scene.broll.kind === 'page' ? 'page' : scene.broll.motion.type }];
  });
  if (!lines.length) return { unchanged: true };
  const next = lines.reduce((p, l) => {
    const shown = withShow(p, l.sceneId, l.show);
    if (!shown.storyboard) return shown;
    const why = `Changed by you: ${l.show === 'full' ? 'full screen' : 'half screen'}.`;
    const scenes = shown.storyboard.scenes.map((s) => (s.sceneId === l.sceneId ? { ...s, kind: l.kind, by: 'owner', why, notes: [] } : s));
    return { ...shown, storyboard: { ...shown.storyboard, scenes } };
  }, pkg);
  return { pkg: next, lines };
}

/**
 * Use a motion card as the point's clip (a big date, the rules, a timeline, an access chart, the
 * closing question), each part on a word he says. `show`: 'half' | 'full' (face-first videos).
 */
export function setSceneMotion(db, settings, contentId, { sceneId, motion, show = null }) {
  const pkg = editablePackage(db, contentId);
  const scene = pkg.scenes.find((s) => s.id === sceneId);
  if (!scene) throw notFound('Scene');
  if (scene.visual.type === 'media') throw invalid('This scene already shows your media');
  const parsed = motionSchema.safeParse(motion ?? {});
  if (!parsed.success) throw invalid(`The motion card is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  if (parsed.data.sourceId && !pkg.sources.some((s) => s.id === parsed.data.sourceId)) throw invalid('That source is not in this script');
  if (parsed.data.type === 'quote') assertQuoted(db, pkg, parsed.data);
  const withClip = setBroll(withShow(pkg, sceneId, show), sceneId, { kind: 'motion', motion: parsed.data });
  const next = withDisclosures(withClip, { stockFootage: stockCredit(db, withClip), syntheticVideo: usesAiClips(db, withClip) });
  const checked = validatePackage(next);
  if (!checked.ok) throw invalid(`The motion card does not fit this point: ${checked.issues.map((i) => i.message).join('; ')}`);
  if (samePlan(pkg, next)) return { unchanged: true };
  const saved = saveAndRender(db, settings, contentId, markOwn(next, sceneId, parsed.data.type), `Scene ${pkg.scenes.indexOf(scene) + 1}: motion card (${parsed.data.type})`);
  noteChange(db, contentId, pkg, sceneId, parsed.data.type, show);
  return saved;
}

/**
 * A quote card's words must be its source's, word for word, within one sentence (a question stays a
 * question), and name no private person's details. A source with no saved text is checked by hand in QC.
 */
function assertQuoted(db, pkg, quote) {
  const pii = privateDetail(`${quote.text} ${quote.who ?? ''}`);
  if (pii) throw invalid(`The quote card shows a ${pii}: leave it out`);
  const source = pkg.sources.find((s) => s.id === quote.sourceId);
  const text = source?.evidenceId ? sourceText(evidenceByIds(db, [source.evidenceId])[0]) : '';
  const fits = text ? quoteFits(text, quote.text) : { ok: true };
  if (!fits.ok) throw invalid(fits.reason === 'it is not in the source word for word' ? `Those words are not in ${source.publisher}'s saved text: copy the sentence word for word` : `That quote does not stand alone: ${fits.reason}`);
}

export function applyStockPicks(db, settings, contentId, picks) {
  const pkg = editablePackage(db, contentId);
  let next = pkg;
  for (const [sceneId, assetId] of Object.entries(picks)) next = setBroll(next, sceneId, { kind: 'stock', assetId });
  if (next === pkg) return { picked: 0 };
  next = withDisclosures(next, { stockFootage: stockCredit(db, next), syntheticVideo: usesAiClips(db, next) });
  return { picked: Object.keys(picks).length, ...saveAndRender(db, settings, contentId, next, `Stock clips for ${Object.keys(picks).length} scene(s)`) };
}

/** After you upload a recording for a video, use it straight away (new version + render). */
export function onAssetUploaded(db, settings, asset, { focusY = null, background = null, studioGrade = null, renderLimits = null } = {}) {
  if (!asset.content_id) return null;
  const item = getItem(db, asset.content_id);
  if (LOCKED.has(item.state) || !item.current_version_id) return null;
  if (asset.kind === 'presenter_video') return setPresenter(db, settings, asset.content_id, { mode: 'camera', assetId: asset.id, focusY, background, studioGrade });
  if (asset.kind === 'avatar_video') return setPresenter(db, settings, asset.content_id, { mode: 'avatar', assetId: asset.id, focusY, background, studioGrade });
  if (asset.kind === 'audio_narration' && !CLIP_MODES.has(presenterMode(currentVersion(db, asset.content_id).package))) {
    const next = withDisclosures(currentVersion(db, asset.content_id).package, { syntheticVoice: false });
    return saveAndRender(db, settings, asset.content_id, next, 'Your narration added', { limits: renderLimits });
  }
  return null;
}
