// AI Edit before recording (plan stages 1–3): the script's facts against the sources' own words,
// the Facebook cut, the storyboard (made by a job, approved here) and the recording card.
import { mediaUrl, ok, readJson } from './http.js';
import { paths } from '../config.js';
import { currentVersion, getItem } from '../content/store.js';
import { approveStoryboard } from '../content/storyboard-job.js';
import { planView, visualWords } from '../content/storyboard-view.js';
import { assertPlanSeen } from '../content/plan-approval.js';
import { finishedReelOf } from '../content/finished-reel.js';
import { isWorking } from '../content/working.js';
import { engineOf } from '../cloud/ai-clips-rules.js';
import { voiceOf } from '../looks/make-voice.js';
import { onStoryboardApproved, voiceNeeded } from '../content/full-ai.js';
import { clipPlan } from '../content/clip-plan.js';
import { evidenceByIds } from '../research/evidence.js';
import { claimProof, dateConflicts, quoteCardProof } from '../scripting/fact-proof.js';
import { planFbCut } from '../scripting/fb-cut.js';
import { productionNotes } from '../scripting/production-notes.js';
import { recordingCard, recordingCardMarkdown } from '../scripting/recording-card.js';
import { enqueue } from '../jobs/queue.js';
import { CHAT_MAX, quickLayout } from '../content/edit-chat.js';
import { movePoint, removePoint } from '../content/point-order.js';
import { LOCKED, setCardStyle, setLook, setSplitOrder, waitingFor } from '../content/presenter-actions.js';
import { cardStyleId, CARD_STYLE_LABELS } from '../media/card-style.js';
import { latestPreview, previewAllowed } from '../content/preview-job.js';
import { conflict, invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';

/** The video's card style as AI Edit shows it: his choice ('auto' = by the topic's kind), what it draws in, what auto picks. */
function cardStyleView(settings, pkg) {
  const resolved = cardStyleId(settings, pkg);
  const auto = cardStyleId(settings, { ...pkg, cardStyle: 'auto' });
  return { chosen: pkg.cardStyle ?? 'auto', resolved, label: CARD_STYLE_LABELS[resolved], autoLabel: CARD_STYLE_LABELS[auto] };
}

/** A point as the AI Edit tab shows it: its scene now (it may have been changed by hand) and the storyboard's reason. */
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
    onScreen: visualWords(scene.visual),
    kind,
    show: scene.shot === 'cutaway' ? 'full' : scene.layout === 'split' ? 'half' : 'face',
    storyboard: sb ? { kind: sb.kind, by: sb.by, why: sb.why, notes: sb.notes, changed: sb.kind !== kind } : null,
    // Every word the page clip draws, beside the lines it highlights.
    page: asset ? { assetId: asset.id, url: mediaUrl(paths.data, asset.path), name: asset.original_name, privacyChecked: Boolean(asset.privacy_checked), capturedAt: parseJson(asset.meta_json, {}).capturedAt ?? asset.created_at, marks: b.page.marks.map((m) => m.text), stamps: (b.page.stamps ?? []).map((s) => s.text), typing: b.page.type?.text ?? null, click: b.page.click?.text ?? null } : null,
    motion: b?.kind === 'motion' ? b.motion : null,
  };
}

/** The voice approving makes first (a voice made in a separate run, for words that have none yet), or null. Zonos runs on this PC. */
function newVoiceOf(db, id, pkg) {
  const engine = pkg.fullAi ? voiceNeeded(db, id, pkg) : null;
  return engine ? { engine, leavesPc: engine !== 'zonos' } : null;
}

/** The AI clips approving would ask for (the ones the approval starts on Kaggle), for a video that has an AI clips engine. */
function clipsAsked(db, settings, id, pkg) {
  if (!pkg.fullAi?.aiClipsEngine) return null;
  const engine = engineOf(pkg.fullAi.aiClipsEngine);
  const plan = clipPlan(db, settings, id, pkg);
  return { engine: engine.key, label: engine.label, count: plan.points, mode: plan.mode, without: plan.without ?? 0, askedBefore: plan.askedBefore };
}

export function registerStoryboard(router, ctx) {
  const { db, secrets, getSettings } = ctx;
  const versionOf = (id) => {
    const version = currentVersion(db, id);
    if (!version) throw conflict('There is no script yet');
    return version;
  };
  const script = (id) => versionOf(id).package;

  router.get('/api/content/:id/storyboard', (req, res, { id }) => {
    const settings = getSettings();
    const version = versionOf(id);
    const pkg = version.package;
    const view = planView({
      pkg, versionId: version.id, voice: voiceOf(db, paths.data, id, pkg), wordsPerSecond: settings.production.wordsPerSecond,
      clips: clipsAsked(db, settings, id, pkg), waitsFor: waitingFor(db, settings, id, pkg), newVoice: newVoiceOf(db, id, pkg),
    });
    const { scenes, versionId, ...plan } = view;
    const state = getItem(db, id).state;
    const byId = Object.fromEntries(evidenceByIds(db, pkg.sources.map((s) => s.evidenceId).filter(Boolean)).map((e) => [e.id, e]));
    const job = db.get("SELECT id, status, last_error, result_json, created_at, finished_at FROM jobs WHERE type = 'content.storyboard' AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1", id);
    const chat = db.get("SELECT status, last_error, result_json, payload_json, finished_at, created_at FROM jobs WHERE type = 'content.edit_chat' AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1", id);
    ok(res, {
      versionId,
      // approvedAt is null once the plan changed after its approval (the older screen then offers Approve again); `outdated` says so.
      storyboard: pkg.storyboard ? { madeAt: pkg.storyboard.madeAt, by: pkg.storyboard.by, approvedAt: plan.approved ? pkg.storyboard.approvedAt : null, outdated: plan.outdated } : null,
      points: pkg.scenes.map((s, i) => ({ ...pointView(db, pkg, s, i), ...scenes[i] })),
      // The plan as the picture-plan screen needs it: approval state, total seconds, the check of scene 1, what approving starts.
      plan,
      video: { locked: LOCKED.has(state) ? state : null, working: isWorking(db, id), finished: Boolean(finishedReelOf(db, version.id)) },
      canWrite: !req.viaPhone,
      // Half-screen points: which half he takes (this video's choice, else Setup's), and whether it is this video's own.
      splitOrder: { now: pkg.presenter?.splitOrder ?? settings.presenter.splitOrder, own: Boolean(pkg.presenter?.splitOrder), presenter: pkg.presenter?.mode ?? 'none' },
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
  router.post('/api/content/:id/storyboard', (req, res, { id }) => {
    script(id);
    // He is waiting for it: before the background housekeeping (publishing still goes first).
    ok(res, enqueue(db, { type: 'content.storyboard', payload: { contentId: id }, idempotencyKey: `storyboard:${id}`, allowRepeat: true, maxAttempts: 1, priority: 5 }), 202);
  });

  // A change in his words ("point 3 full screen"): a job, since it may capture a page. One at a time per video.
  router.post('/api/content/:id/chat', async (req, res, { id }) => {
    script(id);
    const text = String((await readJson(req)).text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 3 || text.length > CHAT_MAX) throw invalid(`Write what to change in 3–${CHAT_MAX} letters`);
    ok(res, enqueue(db, { type: 'content.edit_chat', payload: { contentId: id, text }, idempotencyKey: `chat:${id}`, allowRepeat: true, maxAttempts: 1 }), 202);
  });

  router.post('/api/content/:id/storyboard/approve', async (req, res, { id }) => {
    const { versionId } = await readJson(req);
    const pkg = currentVersion(db, id)?.package ?? null;
    // Full-AI items (mode=none + fullAi.aiClipsEngine set): save the approval without queueing a
    // plain render; onStoryboardApproved decides whether AI clips or a render follow.
    if (pkg?.fullAi?.aiClipsEngine) {
      const result = approveStoryboard(db, getSettings(), id, { skipRender: true, versionId });

      // Phone: save the approval but do not dispatch AI clips — Kaggle GPU is laptop-only.
      if (req.viaPhone) {
        return ok(res, { ...result, message: 'Storyboard approved. Click "Start" on desktop.' });
      }

      if (result.already) {
        // Retry of an already-approved item: re-run if nothing is currently queued so a previous
        // partial failure (onStoryboardApproved threw after approveStoryboard saved) can recover.
        const hasQueued = db.get(
          "SELECT id FROM jobs WHERE type IN ('content.render','aiclips.dispatch','aiclips.poll') AND json_extract(payload_json, '$.contentId') = ? AND status IN ('queued','running')",
          id,
        );
        const dispatched = !hasQueued ? await onStoryboardApproved(db, getSettings(), secrets, id) : {};
        return ok(res, { ...result,...dispatched });
      }

      try {
        const dispatched = await onStoryboardApproved(db, getSettings(), secrets, id);
        return ok(res, { ...result,...dispatched });
      } catch (err) {
        return ok(res, { ...result,queued:null,waitingFor:'visuals',message:`AI clips could not start: ${String(err?.message ?? 'unknown error').slice(0,150)}. Select replacement visuals or retry.` });
      }
    }
    return ok(res, approveStoryboard(db, getSettings(), id, { versionId }));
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
    ok(res, movePoint(db, getSettings(), id, sceneId, String(b.dir ?? '')));
  });
  router.del('/api/content/:id/points/:sceneId', (req, res, { id, sceneId }) => ok(res, removePoint(db, getSettings(), id, sceneId)));

  // The quick look: a fast 540×960 preview of the current version, made on this PC.
  router.post('/api/content/:id/preview', (req, res, { id }) => {
    script(id);
    previewAllowed(getSettings());
    ok(res, enqueue(db, { type: 'content.preview', payload: { contentId: id }, idempotencyKey: `preview:${id}`, allowRepeat: true, maxAttempts: 1, priority: 5 }), 202);
  });
  router.get('/api/content/:id/preview', (req, res, { id }) => {
    const version = currentVersion(db, id);
    const p = latestPreview(db, id, version?.id ?? null);
    const job = db.get("SELECT status, last_error, finished_at, created_at FROM jobs WHERE type = 'content.preview' AND json_extract(payload_json, '$.contentId') = ? ORDER BY created_at DESC LIMIT 1", id);
    ok(res, { preview: p ? { url: mediaUrl(paths.data, p.file), madeAt: p.madeAt, seconds: p.seconds, renderSeconds: p.renderSeconds, current: p.current } : null, job: job ? { status: job.status, error: job.last_error, at: job.finished_at ?? job.created_at } : null });
  });

  router.get('/api/content/:id/recording-card', (req, res, { id }) => {
    const pkg = script(id);
    const byId = Object.fromEntries(evidenceByIds(db, pkg.sources.map((s) => s.evidenceId).filter(Boolean)).map((e) => [e.id, e]));
    const card = recordingCard(pkg, { proof: claimProof(pkg, byId) });
    ok(res, { card, markdown: recordingCardMarkdown(card) });
  });
}
