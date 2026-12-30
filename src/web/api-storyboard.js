// AI Edit before recording (plan stages 1–3): the script's facts against the sources' own words,
// the Facebook cut, the storyboard (made by a job, approved here) and the recording card.
import { mediaUrl, ok, readJson } from './http.js';
import { paths } from '../config.js';
import { currentVersion, getItem } from '../content/store.js';
import { approveStoryboard } from '../content/storyboard-job.js';
import { nextStep, proceed, runGoing, stepFacts, waitWord } from '../content/approval-step.js';
import { planView, visualWords } from '../content/storyboard-view.js';
import { clockNow } from '../content/video-clock.js';
import { assertPlanSeen, PLAN_WAIT } from '../content/plan-approval.js';
import { finishedReelOf } from '../content/finished-reel.js';
import { isWorking, WORKING_NOW } from '../content/working.js';
import { minutesLeft } from '../cloud/accounts.js';
import { clipsMinutes } from '../cloud/ai-clips.js';
import { engineOf } from '../cloud/ai-clips-rules.js';
import { voiceOf } from '../looks/make-voice.js';
import { evidenceByIds } from '../research/evidence.js';
import { claimProof, dateConflicts, quoteCardProof } from '../scripting/fact-proof.js';
import { planFbCut } from '../scripting/fb-cut.js';
import { productionNotes } from '../scripting/production-notes.js';
import { recordingCard, recordingCardMarkdown } from '../scripting/recording-card.js';
import { enqueue } from '../jobs/queue.js';
import { seenShape } from '../content/asked-shape.js';
import { askedNow, asksOfHisWords, assertSeen } from '../content/his-words.js';
import { draftAsIs } from '../content/edit-drafts.js';
import { CHAT_MAX, quickLayout } from '../content/edit-chat.js';
import { lineTools, movePoint, removePoint, repeatPoint, splitLine } from '../content/point-order.js';
import { LOCKED, setCardStyle, setLook, setSplitOrder, usesAppVoice, waitingFor } from '../content/presenter-actions.js';
import { cardStyleId, CARD_STYLE_LABELS } from '../media/card-style.js';
import { latestPreview, previewAllowed } from '../content/preview-job.js';
import { AppError, conflict, invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';

/** The video's card style as AI Edit shows it: his choice ('auto' = by the topic's kind), what it draws in, what auto picks. */
function cardStyleView(settings, pkg) {
  const resolved = cardStyleId(settings, pkg);
  const auto = cardStyleId(settings, { ...pkg, cardStyle: 'auto' });
  return { chosen: pkg.cardStyle ?? 'auto', resolved, label: CARD_STYLE_LABELS[resolved], autoLabel: CARD_STYLE_LABELS[auto] };
}

/** A point as the AI Edit tab shows it: its scene now (it may have been changed by hand) and the storyboard's reason. */
/** The words the picture on screen draws: a card's own, a page's lit lines and stamps; a clip or a recording draws none of ours. */
function screenWords(scene) {
  const b = scene.broll;
  if (b?.kind === 'motion') {
    const m = b.motion;
    return [m.kicker, m.value, m.sub, m.title, ...(m.items ?? []).flatMap((i) => [i.text, i.label, i.tag]), ...(m.events ?? []).flatMap((e) => [e.date, e.what]), m.gap?.text, m.warn?.text, m.text, m.who, m.question, m.cta, m.chip].filter(Boolean);
  }
  if (b?.kind === 'page') return [...b.page.marks, ...(b.page.stamps ?? []), b.page.type, b.page.click].map((x) => x?.text).filter(Boolean);
  return ['stock', 'ai', 'recording'].includes(b?.kind) ? [] : visualWords(scene.visual);
}

/** Why the video stopped or what it waits for, in the app's own words. Waiting for his OK is the plan itself, and the note a
 * version was saved with is a record of the change, not a reason. */
function reasonOf(db, item) {
  const reason = item.state_reason;
  if (!reason || reason === `Waiting for ${PLAN_WAIT}`) return null;
  const note = db.get("SELECT reason FROM state_transitions WHERE content_id = ? AND to_state = 'scripted' ORDER BY rowid DESC LIMIT 1", item.id)?.reason;
  return reason === note ? null : reason;
}

/** A new picture plan of this video waits or is being made. */
const planningNow = (db, id) => Boolean(db.get("SELECT 1 AS x FROM jobs WHERE type = 'content.storyboard' AND status IN ('queued', 'running') AND json_extract(payload_json, '$.contentId') = ?", id));

function pointView(db, pkg, scene, index) {
  const sb = pkg.storyboard?.scenes.find((x) => x.sceneId === scene.id) ?? null;
  const b = scene.broll;
  const kind = scene.visual.type === 'media' || b?.kind === 'recording' ? 'own' : b?.kind === 'page' ? 'page' : b?.kind === 'motion' ? b.motion.type : b?.kind ?? 'face';
  const asset = b?.kind === 'page' && b.assetId ? db.get('SELECT id, path, original_name, privacy_checked, created_at, meta_json FROM assets WHERE id = ?', b.assetId) : null;
  return {
    n: index + 1,
    sceneId: scene.id,
    role: scene.role,
    narration: scene.narration,
    // The words the card draws: the approval covers them too, so the screen shows them beside the narration.
    onScreen: screenWords(scene),
    cardWords: visualWords(scene.visual),
    recordingId: b?.kind === 'recording' ? b.assetId : null,
    kind,
    show: scene.shot === 'cutaway' ? 'full' : scene.layout === 'split' ? 'half' : 'face',
    storyboard: sb ? { kind: sb.kind, by: sb.by, why: sb.why, notes: sb.notes, changed: sb.kind !== kind } : null,
    // Every word the page clip draws, beside the lines it highlights.
    page: asset ? { assetId: asset.id, url: mediaUrl(paths.data, asset.path), name: asset.original_name, privacyChecked: Boolean(asset.privacy_checked), capturedAt: parseJson(asset.meta_json, {}).capturedAt ?? asset.created_at, marks: b.page.marks.map((m) => m.text), stamps: (b.page.stamps ?? []).map((s) => s.text), typing: b.page.type?.text ?? null, click: b.page.click?.text ?? null, spec: b.page } : null,
    motion: b?.kind === 'motion' ? b.motion : null,
  };
}

/** Approving this video can start a voice or AI clips run (an AI-voice video, or one with a clips engine). */
const startsRuns = (db, settings, id, pkg) => Boolean(pkg?.fullAi && (pkg.fullAi.aiClipsEngine || usesAppVoice(db, settings, id, pkg)));

const PHONE_REFUSED = 'This video needs a new voice or AI clips. Approve it on the laptop.';

/** What approving does for this video (approval-step.js's one rule) and the facts its words need: the step, the AI clips it would ask for, the voice it would make first. */
function approvalView({ db, secrets, settings }, id, pkg) {
  if (!pkg.fullAi) return { step: 'render', clips: null, newVoice: null, waits: null };
  const facts = stepFacts(db, settings, id, pkg);
  const engine = facts.clipsOn ? engineOf(pkg.fullAi.aiClipsEngine) : null;
  const asked = new Set(facts.wanted.map((p) => p.sceneId));
  return {
    step: nextStep(facts),
    clips: engine ? { engine: engine.key, label: engine.label, count: facts.wanted.length, without: facts.without, haveClips: facts.haveClips, askedBefore: facts.askedBefore, stuck: facts.stuck,
      minutes: clipsMinutes(engine, pkg.scenes.filter((s) => asked.has(s.id)), pkg, settings), left: minutesLeft({ db, secrets, settings }, 'clips') } : null,
    newVoice: facts.voiceEngine ? { engine: facts.voiceEngine, leavesPc: facts.voiceEngine !== 'zonos' } : null,
    waits: waitWord(facts),
  };
}

/** What an order or a picture plan asked for now is about: his-words.js askedNow, with the number of the draft. The page gets it, and says it back. */
const asksNow = (db, settings, id) => ({ ...askedNow(db, settings, id), draftRev: draftAsIs(db, id)?.rev ?? 0 });

/** What the page says it showed (`asks`); null when it says nothing. */
function seenOf(body) {
  if (body?.asks === undefined) return null;
  const seen = seenShape.safeParse(body.asks);
  if (!seen.success) throw invalid('Say which edit this page shows, and each file once.');
  return seen.data;
}

export function registerStoryboard(router, ctx) {
  const { db, secrets, getSettings, levelsOf } = ctx;
  const versionOf = (id) => {
    const version = currentVersion(db, id);
    if (!version) throw conflict('There is no script yet');
    return version;
  };
  const script = (id) => versionOf(id).package;

  router.get('/api/content/:id/storyboard', async (req, res, { id }) => {
    const settings = getSettings();
    const measuring = clockNow({ db, settings, contentId: id, levelsOf, soon: true });
    const clock = measuring && await measuring;
    const version = versionOf(id);
    const pkg = version.package;
    const voice = voiceOf(db, paths.data, id, pkg);
    const view = planView({
      pkg, versionId: version.id, voice, clock, wordsPerSecond: settings.production.wordsPerSecond,
      ...approvalView({ db, secrets, settings }, id, pkg), waitsFor: waitingFor(db, settings, id, pkg), blocked: startsRuns(db, settings, id, pkg) ? runGoing(db, id, pkg) : null,
    });
    const { scenes, versionId, ...plan } = view;
    const state = getItem(db, id).state;
    const byId = Object.fromEntries(evidenceByIds(db, pkg.sources.map((s) => s.evidenceId).filter(Boolean)).map((e) => [e.id, e]));
    const job = db.get("SELECT id, status, last_error, result_json, created_at, finished_at FROM jobs WHERE type = 'content.storyboard' AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1", id);
    const chat = db.get("SELECT status, last_error, result_json, payload_json, finished_at, created_at FROM jobs WHERE type = 'content.edit_chat' AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1", id);
    const { takes: _mark, ...asks } = asksNow(db, settings, id);
    ok(res, {
      versionId,
      asks, // sent back with "Make the plan" and with an order in words
      // approvedAt is null once the plan changed after its approval (the older screen then offers Approve again); `outdated` says so.
      storyboard: pkg.storyboard ? { madeAt: pkg.storyboard.madeAt, by: pkg.storyboard.by, approvedAt: plan.approved ? pkg.storyboard.approvedAt : null, outdated: plan.outdated } : null,
      points: pkg.scenes.map((s, i) => ({ ...pointView(db, pkg, s, i), ...scenes[i] })),
      // The plan as the picture-plan screen needs it: approval state, total seconds, the check of scene 1, what approving starts.
      plan,
      // The voice of these words, to play the plan with: its file only while it speaks them (matches: null = no voice yet).
      voice: { url: voice.audioUrl, matches: voice.matches },
      video: { locked: LOCKED.has(state) ? state : null, working: isWorking(db, id), finished: Boolean(finishedReelOf(db, version.id)), aiVoice: Boolean(pkg.fullAi), reason: reasonOf(db, getItem(db, id)) },
      // His screen recordings of this video: a scene can show one of them.
      recordings: db.all("SELECT id AS assetId, original_name AS name FROM assets WHERE content_id = ? AND kind = 'screen_recording' ORDER BY created_at DESC LIMIT 20", id),
      canWrite: !req.viaPhone,
      // Half-screen points: which half he takes (this video's choice, else Setup's), and whether it is this video's own.
      splitOrder: { now: pkg.presenter?.splitOrder ?? settings.presenter.splitOrder, own: Boolean(pkg.presenter?.splitOrder), presenter: pkg.presenter?.mode ?? 'none' },
      lineTools: lineTools(db, settings, id, pkg),
      // His camera clip's look (Phase 3): polish or as recorded; only a camera clip in his own room has one.
      look: { now: pkg.presenter?.look ?? 'original', available: pkg.presenter?.mode === 'camera' && pkg.presenter?.background !== 'studio' },
      // Card style: his choice for the video or auto (Setup's map for the topic's kind), what it draws in, what auto picks.
      cardStyle: cardStyleView(settings, pkg),
      facts: { claims: claimProof(pkg, byId), dates: dateConflicts(pkg, byId), quotes: quoteCardProof(pkg, byId) },
      claims: pkg.claims.map((c) => ({ id: c.id, text: c.text, type: c.type })),
      fbCut: planFbCut(pkg),
      production: productionNotes(pkg, { wordsPerSecond: settings.production.wordsPerSecond }),
      // Which model answers is decided when a storyboard is made (src/ai/edit-ai.js): no call here.
      ai: { mode: settings.aiEdit.ai, localModel: settings.ai.local.model || null, gemini: secrets.has('gemini_api_key'), billed: settings.ai.gemini?.freeTier === false, lastModel: parseJson(job?.result_json, null)?.model ?? null },
      job: job ? { id: job.id, status: job.status, error: job.last_error, result: parseJson(job.result_json, null), at: job.finished_at ?? job.created_at } : null,
      chat: chat ? { status: chat.status, error: chat.last_error, text: parseJson(chat.payload_json, {}).text ?? '', result: parseJson(chat.result_json, null), at: chat.finished_at ?? chat.created_at } : null,
    });
  });

  // One storyboard job at a time per video: a second click while it runs returns the same job.
  router.post('/api/content/:id/storyboard', async (req, res, { id }) => {
    const version = versionOf(id);
    const body = await readJson(req);
    assertPlanSeen(version, body.versionId); // the older screen sends none
    const asked = asksNow(db, getSettings(), id);
    const seen = seenOf(body);
    if (seen && asksOfHisWords(db, id, true)) assertSeen(asked, { ...seen, draftRev: asked.draftRev }); // the plan is made of the saved version, not of a draft
    if (!planningNow(db, id) && isWorking(db, id)) throw conflict(WORKING_NOW);
    // He is waiting for it: before the background housekeeping (publishing still goes first).
    ok(res, enqueue(db, { type: 'content.storyboard', payload: { contentId: id, asked }, idempotencyKey: `storyboard:${id}`, allowRepeat: true, maxAttempts: 1, priority: 5 }), 202);
  });

  // A change in his words ("point 3 full screen"): a job, since it may capture a page. One at a time per video.
  router.post('/api/content/:id/chat', async (req, res, { id }) => {
    script(id);
    const body = await readJson(req);
    const text = String(body.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 3 || text.length > CHAT_MAX) throw invalid(`Write what to change in 3–${CHAT_MAX} letters`);
    const settings = getSettings();
    const asked = asksNow(db, settings, id);
    const seen = seenOf(body);
    if (asksOfHisWords(db, id, settings.aiEdit?.proposals === true)) assertSeen(asked, seen);
    ok(res, enqueue(db, { type: 'content.edit_chat', payload: { contentId: id, asked, text }, idempotencyKey: `chat:${id}`, allowRepeat: true, maxAttempts: 1 }), 202);
  });

  router.post('/api/content/:id/storyboard/approve', async (req, res, { id }) => {
    const { versionId } = await readJson(req);
    const settings = getSettings();
    const pkg = currentVersion(db, id)?.package ?? null;
    // The plan on screen is about to be replaced: an OK now would start work on a plan that is going away.
    if (planningNow(db, id)) throw new AppError('plan_being_made', 'A new picture plan is being made. Approve it when it arrives.', { status: 409 });
    // A video that is not made from the app's own voice, and asks for no AI clips, is approved as before: it renders now or waits for his recording.
    if (!startsRuns(db, settings, id, pkg)) return ok(res, approveStoryboard(db, settings, id, { versionId }));
    // An approval only waits for a run its own press started: while another goes, Approve is refused (the plan says so beforehand).
    const going = runGoing(db, id, pkg);
    if (going) throw new AppError('run_going', going, { status: 409 });
    // The voice and the clips are the laptop's: the phone saves no approval it cannot carry out.
    if (req.viaPhone && ['voice', 'clips'].includes(nextStep(stepFacts(db, settings, id, pkg)))) throw new AppError('laptop_only', PHONE_REFUSED, { status: 403 });
    const result = approveStoryboard(db, settings, id, { skipRender: true, versionId });
    // One press, one next step (approval-step.js).
    ok(res, { ...result, ...proceed(db, settings, secrets, id) });
  });

  // The storyboard's buttons: where a point plays, a point moved earlier or later, a point taken out.
  router.put('/api/content/:id/storyboard/:sceneId/layout', async (req, res, { id, sceneId }) => {
    const b = await readJson(req);
    assertPlanSeen(versionOf(id), b.versionId);
    ok(res, await quickLayout({ db, settings: getSettings(), contentId: id, sceneId, layout: String(b.layout ?? '') }));
  });
  // Which half he takes on the half-screen points of this video (18 Oct): you on top, or the clip on top.
  router.put('/api/content/:id/split-order', async (req, res, { id }) => {
    const b = await readJson(req);
    ok(res, setSplitOrder(db, getSettings(), id, String(b.order ?? '')));
  });
  // His camera clip's look for this video (Phase 3): review 104's light polish, or as recorded.
  router.put('/api/content/:id/look', async (req, res, { id }) => {
    const b = await readJson(req);
    ok(res, setLook(db, getSettings(), id, String(b.look ?? '')));
  });
  // Card style for this video: auto (Setup's topic map) or an explicit style (blue / pink / neo).
  router.put('/api/content/:id/card-style', async (req, res, { id }) => {
    const b = await readJson(req);
    ok(res, setCardStyle(db, getSettings(), id, String(b.cardStyle ?? 'auto')));
  });
  router.post('/api/content/:id/points/:sceneId/move', async (req, res, { id, sceneId }) => {
    const b = await readJson(req);
    assertPlanSeen(versionOf(id), b.versionId);
    ok(res, movePoint(db, getSettings(), id, sceneId, String(b.dir ?? '')));
  });
  router.del('/api/content/:id/points/:sceneId', async (req, res, { id, sceneId }) => {
    const b = await readJson(req);
    assertPlanSeen(versionOf(id), b.versionId);
    ok(res, removePoint(db, getSettings(), id, sceneId));
  });
  router.post('/api/content/:id/points/:sceneId/split', async (req, res, { id, sceneId }) => {
    const b = await readJson(req);
    assertPlanSeen(versionOf(id), b.versionId);
    ok(res, splitLine(db, getSettings(), id, sceneId, b.wordIndex));
  });
  router.post('/api/content/:id/points/:sceneId/again', async (req, res, { id, sceneId }) => {
    const b = await readJson(req);
    assertPlanSeen(versionOf(id), b.versionId);
    ok(res, repeatPoint(db, getSettings(), id, sceneId));
  });

  // The quick look: a fast 540×960 preview of the current version, made on this PC.
  router.post('/api/content/:id/preview', (req, res, { id }) => {
    previewAllowed(getSettings(), script(id)); // the voice of this video, as the job looks at it: a paid one is refused here, not after the wait
    ok(res, enqueue(db, { type: 'content.preview', payload: { contentId: id }, idempotencyKey: `preview:${id}`, allowRepeat: true, maxAttempts: 1, priority: 5 }), 202);
  });
  router.get('/api/content/:id/preview', (req, res, { id }) => {
    const version = currentVersion(db, id);
    const p = latestPreview(db, id, version?.id ?? null);
    const job = db.get("SELECT status, last_error, finished_at, created_at FROM jobs WHERE type = 'content.preview' AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1", id);
    const allowed = () => { try { previewAllowed(getSettings(), version?.package); return true; } catch { return false; } };
    ok(res, { allowed: allowed(), preview: p ? { url: mediaUrl(paths.data, p.file), madeAt: p.madeAt, seconds: p.seconds, renderSeconds: p.renderSeconds, current: p.current } : null, job: job ? { status: job.status, error: job.last_error, at: job.finished_at ?? job.created_at } : null });
  });

  router.get('/api/content/:id/recording-card', (req, res, { id }) => {
    const pkg = script(id);
    const byId = Object.fromEntries(evidenceByIds(db, pkg.sources.map((s) => s.evidenceId).filter(Boolean)).map((e) => [e.id, e]));
    const card = recordingCard(pkg, { proof: claimProof(pkg, byId) });
    ok(res, { card, markdown: recordingCardMarkdown(card) });
  });
}
