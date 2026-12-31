// Job type → module function. Pipeline stages chain: script → render → QC (→ auto rules).
import path from 'node:path';
import { boundNow, followTakes, leftToThis } from '../content/bound-takes.js';
import { askedCheck, assertSamePolicy } from '../content/his-words.js';
import { HEAR_AGAIN, enqueue } from './queue.js';
import { runResearch } from '../research/collector.js';
import { dropWaitingTries, replacedTry } from '../research/retry.js';
import { scriptContent } from '../scripting/generate.js';
import { canReuseRender, renderContent } from '../media/render.js';
import { copyFinishedReel } from '../media/finished-render.js';
import { reelForJob } from '../content/finished-reel.js';
import { cloudConfigured, dispatchBatch, pollBatch, queueCloudRender } from '../cloud/batches.js';
import { footageState } from '../media/footage-effects.js';
import { promisedLimits } from '../cloud/render-promise.js';
import { dispatchClipRun, pollClipRun } from '../cloud/ai-clips.js';
import { runQc } from '../qc/run.js';
import { approve, currentVersion, getItem, latestQc, latestRender } from '../content/store.js';
import { facebookNotReady, publishPost, reconcilePost, schedulePublishing, startFacebookVersion, verifyScheduledPost } from '../publishing/publisher.js';
import { collectSnapshot } from '../analytics/collect.js';
import { retryableRead } from '../analytics/snapshots.js';
import { refreshTrackedLinksJob } from '../analytics/tracked-links.js';
import { numbersReminderJob } from '../analytics/numbers-reminder.js';
import { analyzeExperiment, weeklyReport } from '../analytics/learning.js';
import { ensureLiveExperiments, suggestFromResult } from '../learning/experiments-live.js';
import { dailyBriefJob } from '../planning/brief.js';
import { fetchComments, sendReply } from '../community/comments.js';
import { pruneKeywordDmSends, runKeywordDms } from '../community/keyword-dm.js';
import { pruneBackups, verifyBackup } from '../ops/backup.js';
import { runBackup } from '../ops/backup-run.js';
import { instagramRefresh } from '../publishing/instagram.js';
import { afterInstagramRefusal, instagramCheck, isExpiredByCheck } from '../publishing/instagram-check.js';
import { facebookCheck } from '../publishing/facebook.js';
import { youtubeAccessToken } from '../publishing/youtube.js';
import { getAccount } from '../publishing/oauth.js';
import { produceFromSlot } from '../content/produce.js';
import { addDaysToDateStr, localDate, newId, nowIso, parseJson, sleep, zonedTimeToUtc } from '../core/util.js';
import { evidenceByIds, namedAfterPage, recheckEvidence, titleIsOwners } from '../research/evidence.js';
import { postedSourcesDue } from '../research/posted-sources.js';
import { buildWeeklyBundle } from '../publishing/bundle.js';
import { pruneLogsAndExports, pruneRenders, pruneDbTables } from '../ops/prune.js';
import { youtubeDaily } from '../research/youtube-daily.js';
import { collectTrending } from '../research/trending.js';
import { createYoutubePublic } from '../research/youtube-public.js';
import { refillIdeas } from '../research/idea-refill.js';
import { runCompareJob } from './compare-job.js';
import { updateLearning } from '../analytics/learning-loop.js';
import { findRevisits } from '../research/revisit.js';
import { regenerateScene } from '../scripting/variants.js';
import { createMonthlyRecap } from '../research/recap.js';
import { applyStockPicks, holdIfWaiting, planHeldFor } from '../content/presenter-actions.js';
import { PLAN_WAIT } from '../content/plan-approval.js';
import { presenterMode } from '../content/presenter.js';
import { makeStoryboard } from '../content/storyboard-job.js';
import { canScanFaces, joinPlannedTakes, planJoins, scanTakeFaces, sweepAsrLeftovers, transcribeTakes } from '../content/takes-job.js';
import { holdChainStep } from '../content/record-promise.js';
import { limitsOf, renderSettings, takePromises } from '../content/promise-limits.js';
import { afterPlan, afterPlanChain, afterTranscribe, afterTranscribeChain, asRecordedOnError, clearAiEditWaitingReport, fileRecordingAsTake, insertAiEditWaitingReport, noteChainStopped, noteSwitchedOff, noteTranscribeFailed, pressGoesOn, renderAsRecorded, routesThroughAiEdit, SWITCHED_OFF } from '../content/recording-route.js';
import { EDIT_READY, editKnows, firstEditAhead, isRecordingItem, keepsItsAnswer, meaningForRecording, spellRecording, startRecordingEdit } from '../content/recording-start.js';
import { mustNotAsk, nextReaderOf, readerOf } from '../content/words-reader.js';
import { kaggleFor, kaggleForOwner } from '../cloud/accounts.js';
import { fbVersionJob } from '../content/fb-version-job.js';
import { chatChange } from '../content/edit-chat.js';
import { proposeEdits } from '../content/edit-propose/propose.js';
import { autoPickStock } from '../media/stock.js';
import { coverJob } from '../media/cover-choice.js';
import { makePreview } from '../content/preview-job.js';
import { renderEditorRange } from '../content/editor-preview.js';
import { renderEditorRangeDraft } from '../content/editor-range-preview.js';
import { renderEditorWindowPreview } from '../content/editor-window-preview.js';
import { renderEditorDelivery } from '../content/editor-delivery.js';
import { runImportChecks } from '../imageposts/import-save.js';
import { autoDraftImagePosts, makeImagePost, publishImagePostFacebook, publishImagePostInstagram, takeSendAgain } from '../imageposts/jobs.js';
import { AppError, conflict } from '../core/errors.js';
import { analyzeScreenRecording, ensureScreenAnalysis, queueScreenRerender } from '../media/screen-analyze.js';
import { transliterateVoice, dispatchVoiceRun, pollVoiceRun } from '../cloud/voice-runs.js';
import { fullAiNext } from '../content/full-ai.js';
import { afterRenderFiled } from '../content/after-render.js';
import { reelsRenderJob } from './reels-render.js';
import { engineReelsJob } from './engine-reels.js'; // R3-PORT
import { shotRenderJob } from './shot-render-job.js'; // P1D D3
import { validateReelsPaths, reelsProjectsRoot } from '../web/reels-paths.js';
// Phase 2B: riso.file job and its app module dependencies
import { risoFileJob } from '../riso/file/riso-file-job.js';
// Phase 4–5: timeline, stills, pick jobs
import { risoTimelineJob } from './riso-timeline.js';
import { risoStillsJob } from './riso-stills.js';
import { risoFromContentJob } from './riso-from-content.js';
import { risoPickJob } from './riso-pick.js';
// Phase 6: riso voice runs on Kaggle
import { dispatchRisoVoiceRun } from '../riso/voice/dispatch.js';
import { pollRisoVoiceRun } from '../riso/voice/poll.js';
import { collectRisoVoiceTakes } from '../riso/voice/collect.js';
// Phase 3B: riso.render and riso.gate jobs
import { risoRenderJob } from '../riso/riso-render-job.js';
import { risoGateJob } from '../riso/riso-gate-job.js';
// Phase 7: riso.cleanup job
import { planCleanup, runCleanup } from '../riso/cleanup.js';
import { addEvidenceFromUrl } from '../research/evidence.js';
import { createContentItem, addVersion } from '../content/store.js';
import { screenHold } from '../content/screen-hold.js';
import { waitingEdit } from '../content/waiting-edit.js';
import { validatePackage } from '../content/package-schema.js';
import { withDelivery } from '../content/delivery.js';
import { transition } from '../content/states.js';
import { probe } from '../media/ffmpeg.js';
import { toSrt, toVtt } from '../media/captions.js';
import { sha256, sha256File } from '../core/util.js';
import { afterRenderFiledSafe } from '../content/after-render.js';
import { createBackup } from '../ops/backup.js';
import { ensureDataDirs, paths as appPaths } from '../config.js';
import { animatedProjectsRoot } from '../web/api-animated.js';
// Slice 5 (29 Oct 2026): voice audition picker — join selected candidate WAVs then preview.
import { readCandidates, selectVoiceCandidates } from '../content/voice-candidates.js';
import { beforeFirstJoin, waitsForJoin } from '../content/editor-source.js';
import { joinKey, voiceKey } from '../content/make-queue.js';
import { joining } from '../content/make-video.js';

// ── Quota-deferred retry ─────────────────────────────────────────────────────

// IST is UTC+5:30 (no DST). Format the HH:MM part for a human-readable message.
function toISTHHMM(isoDate) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(isoDate));
}

/**
 * Handle an ai_quota error from the content.script handler: set a waiting state_reason on the
 * content item, enqueue a retry job to run after the quota resets, and return a deferred result.
 * At most 3 calendar days of quota waits per item — after that, throws so the job fails.
 *
 * @param {object} db
 * @param {string} contentId
 * @param {{ retryAfter: string, quotaWaits: number, instructions: string|null, chain: boolean }} opts
 * @returns {{ quotaDeferred: true, retryAfter: string }}
 */
export function deferForQuota(db, contentId, { retryAfter, quotaWaits, instructions, chain }) {
  // After 3 days of quota waits, give up — the user needs to fix their AI setup.
  if (quotaWaits >= 3) {
    throw new AppError(
      'ai_quota_exhausted',
      'The free AI quota has been spent for 3 days in a row. Check Setup → AI or add credit to the provider account.',
      { retryable: false }
    );
  }

  // Run 5 minutes after the quota resets so Google's counter has settled.
  const retryAt = new Date(new Date(retryAfter).getTime() + 5 * 60_000).toISOString();
  const istTime = toISTHHMM(retryAt);

  // Tell the user (and any dashboard watcher) what the video is waiting for.
  db.run(
    'UPDATE content_items SET state_reason = ? WHERE id = ?',
    // Not "Waiting for …": that prefix means "waiting for his recording" (presenter-actions.js holdIfWaiting).
    `Script waits for the free AI quota (resets ${istTime} IST)`,
    contentId
  );

  // Idempotency key ties the retry to this content item on this calendar day: prevents duplicate
  // retry jobs if the handler somehow runs twice before the first retry job fires.
  const dayKey = retryAfter.slice(0, 10); // YYYY-MM-DD of the quota-reset day
  enqueue(db, {
    type: 'content.script',
    payload: { contentId, instructions, chain, quotaWaits: quotaWaits + 1 },
    runAfter: retryAt,
    idempotencyKey: `quota:${contentId}:${dayKey}`,
    allowRepeat: true,
    maxAttempts: 1, // one attempt per quota window; the handler re-defers if quota is still spent
  });

  return { quotaDeferred: true, retryAfter: retryAt };
}

/**
 * This PC has no internet (every AI request died on DNS / no route; the AI layer marks that as details.network): wait about 3
 * minutes and write the script again, up to 20 waits (about an hour), instead of failing after 2 quick attempts. The item says
 * so, in simple English, instead of "writing, about 1 minute". Nothing is approved or published here.
 */
export const NETWORK_WAIT_MS = 3 * 60_000;
export const MAX_NETWORK_WAITS = 20;
export function deferForNetwork(db, contentId, { networkWaits = 0, instructions = null, chain = true, now = Date.now } = {}) {
  if (networkWaits >= MAX_NETWORK_WAITS) {
    throw new AppError('ai_network_down', 'There was no internet for about an hour, so the script could not be written. Check the connection, then press Write script again.', { retryable: false });
  }
  const retryAt = new Date(now() + NETWORK_WAIT_MS).toISOString();
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `No internet right now: the script is written when it is back (next try ${toISTHHMM(retryAt)} IST)`, contentId);
  enqueue(db, {
    type: 'content.script',
    payload: { contentId, instructions, chain, networkWaits: networkWaits + 1 },
    runAfter: retryAt,
    idempotencyKey: `net:${contentId}:${networkWaits + 1}`,
    allowRepeat: true,
    maxAttempts: 1, // one attempt per wait; the handler waits again while the internet is still down
  });
  return { networkDeferred: true, retryAt };
}

/**
 * Not one research source could be read: the same wait as a script without internet (3 minutes, up to 20 times), then the job fails
 * and says why. The day's own research job has ended by then, so each wait is a job of its own.
 */
export function deferResearch(db, { networkWaits = 0, day = null, now = Date.now } = {}) {
  if (networkWaits >= MAX_NETWORK_WAITS) {
    // Tries, not minutes: the laptop may have slept between two of them.
    throw new AppError('research_no_sources', `None of your sources could be read, even after ${MAX_NETWORK_WAITS} more tries, so no research ran. Check the connection, then press Look for new stories on Ideas.`, { retryable: false });
  }
  const retryAt = new Date(now() + NETWORK_WAIT_MS).toISOString();
  dropWaitingTries(db); // one try waits at a time: a press while one waits starts the count again
  enqueue(db, {
    type: 'research.run',
    payload: { networkWaits: networkWaits + 1, day },
    runAfter: retryAt,
    idempotencyKey: `net:research:${networkWaits + 1}`,
    allowRepeat: true,
    maxAttempts: 1,
  });
  return { networkDeferred: true, retryAt };
}

/**
 * Re-enqueue a job after a retryable error (503, timeout, transient AI failure) with a 10-minute
 * delay. At most 3 retries — after that, throws with a Hinglish message so the job fails.
 * Idempotency: each attempt uses `${idempotencyBase}:retry:${retryCount + 1}`.
 *
 * @param {object} db
 * @param {string} jobType - the job type to re-enqueue (e.g. 'ideas.refill')
 * @param {{ retryCount: number, idempotencyBase: string, payload?: object }} opts
 * @returns {{ retryDeferred: true }}
 */
export function deferForRetry(db, jobType, { retryCount, idempotencyBase, payload = {} }) {
  const MAX_RETRIES = 3;
  if (retryCount >= MAX_RETRIES) {
    throw new AppError(
      'retry_exhausted',
      `${jobType} failed 3 times (503/timeout). It will retry automatically later, or you can run it manually with "Run now".`,
      { retryable: false }
    );
  }
  const retryAt = new Date(Date.now() + 10 * 60_000).toISOString();
  enqueue(db, {
    type: jobType,
    payload: { ...payload, retryCount: retryCount + 1 },
    runAfter: retryAt,
    idempotencyKey: `${idempotencyBase}:retry:${retryCount + 1}`,
    maxAttempts: 1,
  });
  return { retryDeferred: true };
}

/** Auto mode: approve and schedule only when every rule passes; otherwise leave for a human. */
/**
 * The QC checks that keep a video from auto-publishing: every warning, every manual check not acknowledged ahead in
 * Setup, and every warning his rule shows as noted (c.muted, src/learning/rules.js): nothing learned approves a video
 * (security review, 18 Oct).
 */
export function checksNeedingHuman(checks, preAcknowledged = []) {
  return checks.filter((c) => c.status === 'warn' || c.muted || (c.status === 'manual' && !preAcknowledged.includes(c.id)));
}

export async function maybeAutoApprove({ db, settings, contentId, log }) {
  const auto = settings.publishing.auto;
  if (settings.publishing.mode !== 'auto' || !auto.enabled) return null;
  const item = getItem(db, contentId);
  const version = currentVersion(db, contentId);
  const qc = latestQc(db, version.id);
  const reasons = [];
  if (item.sample) reasons.push('sample content is never auto-published');
  // A cloud render's own report (timing, captions, slide fit) cannot be re-checked here: a person looks first.
  if (parseJson(latestRender(db, version.id)?.timings_json, {})?.cloud) reasons.push('videos rendered in the cloud always get a human review');
  const newest = latestRender(db, version.id);
  const held = newest && screenHold(db, contentId, newest);
  if (held) reasons.push(held);
  const waits = waitingEdit(db, contentId);
  if (waits) reasons.push(`your last changes ${waits.sound ? 'on "Captions and sound"' : 'in Edit'} are not in this video`);
  const series = settings.series.find((s) => s.name === version.package.topic.series)?.id ?? item.series;
  if (!auto.allowedSeries.includes(series)) reasons.push(`series "${series}" is not in the auto-publish list`);
  if (!qc || qc.result === 'fail') reasons.push('QC has failures');
  const blocking = checksNeedingHuman(qc?.checks ?? [], auto.preAcknowledged);
  if (blocking.length) reasons.push(`needs a human for: ${blocking.map((c) => c.id).join(', ')}`);
  const topic = item.topic_id ? db.get('SELECT score, origin, cluster_key, evidence_ids_json FROM topics WHERE id = ?', item.topic_id) : null;
  if ((topic?.score ?? 0) < auto.minEvidenceScore) reasons.push(`topic score ${topic?.score ?? 0} is below ${auto.minEvidenceScore}`);
  // Only content whose topic text a human or a primary source controls can skip human review. A topic named after a
  // page (research, or "URL add karo") is the page's words: it counts only when every source is primary.
  if (namedAfterPage(topic)) {
    const ev = evidenceByIds(db, JSON.parse(topic.evidence_ids_json ?? '[]'));
    if (!ev.length || ev.some((e) => e.trust_tier !== 'primary' || !e.linkTrusted)) reasons.push(`${topic.origin === 'research' ? 'research topics' : 'topics named after a page'} are auto-published only when every source is a primary source on its own site`);
  } else if (!titleIsOwners(topic)) {
    reasons.push(`topics from "${topic?.origin ?? 'unknown'}" always need a human review`);
  }
  if (reasons.length) {
    log(`auto-publish skipped: ${reasons.join('; ')} — left for review`);
    return { autoApproved: false, reasons };
  }
  await approve(db, contentId, { versionId: version.id, acknowledged: qc.checks.filter((c) => c.status === 'manual').map((c) => c.id), reviewer: 'auto-rules', note: 'Approved by auto-publish rules' });
  const slot = item.slot_id ? db.get('SELECT date FROM calendar_slots WHERE id = ?', item.slot_id) : null;
  const date = slot?.date ?? localDate(new Date(), settings.publishing.timezone);
  const at = zonedTimeToUtc(date, settings.publishing.postTimes.youtube, settings.publishing.timezone);
  const when = at.getTime() > Date.now() ? at.toISOString() : null;
  // A video longer than a Facebook Reel whose Facebook version is not ready leaves Facebook out (scheduling it would
  // refuse the whole request); the others go as planned. The Facebook version is started, as in schedulePublishing, for
  // his review: the rules never publish it, he publishes Facebook once he has confirmed it.
  const connected = settings.publishing.platforms.filter((p) => getAccount(db, p).status === 'connected');
  const fbBlock = connected.includes('facebook') ? facebookNotReady(db, contentId) : null;
  if (fbBlock) {
    log(`auto-publish: Facebook left out: ${fbBlock.error.message}`);
    if (fbBlock.startForRender) startFacebookVersion(db, fbBlock.startForRender);
  }
  const platforms = connected.filter((p) => !(p === 'facebook' && fbBlock));
  if (platforms.length) schedulePublishing(db, settings, contentId, { platforms, at: when, mode: 'auto', actor: 'auto-rules' });
  log(`auto-approved; scheduled on ${platforms.join(', ') || 'no connected platform'}`);
  return { autoApproved: true };
}

// quickTunnel: the temporary public link Instagram fetches carousel pictures and chosen covers through (src/publishing/quick-tunnel.js).
export function createHandlers({ db, secrets, getSettings, quickTunnel = null, veoRuntime = null, _renderer = null, _transcribe = transcribeTakes, _join = joinPlannedTakes, _renderContent = renderContent }) {
  /**
   * What the AI says his sentences mean; `fresh`: his words were heard just now, so it reads their spelling first. Not asked (null: by rules) when it is
   * Google's and he was not told so. `check`: asked before each request; `wrote`: told of the words a spelling put right (bound-takes.js).
   */
  async function meaningAsTold({ settings, fresh = false, check = () => assertSamePolicy(settings, getSettings()), ...more }, ctx) {
    const read = { db, secrets, getSettings: () => settings };
    const reader = more.all ? await readerOf(read) : await nextReaderOf(read, more.contentId);
    if (!mustNotAsk(db, more.contentId, reader)) {
      const ask = { db, secrets, settings, jobId: ctx.job.id, check, log: ctx.log, ...more };
      if (fresh && reader !== 'none') ctx.log('the free AI reads the words, then comes the edit', { progress: { step: 'ask' } });
      if (fresh) await spellRecording(ask);
      const meaning = await meaningForRecording(ask);
      if (fresh && reader !== 'none') ctx.log('the words are read, now the edit is made', { progress: { step: 'edit' } });
      return meaning;
    }
    ctx.log('Google\'s AI does not read the words: the app had not said that it would. The edit is made with simple rules');
    return null;
  }
  return {
    ...(veoRuntime?.handlers??{}),
    noop: (p) => p,
    'research.run': async ({ networkWaits = 0, day = null } = {}, ctx) => {
      const settings = getSettings();
      const today = () => localDate(new Date(), settings.publishing.timezone);
      // A waiting try gives way to a newer run: the same day is not researched twice.
      const replaced = networkWaits ? replacedTry(db, { day, today: today() }) : null;
      if (replaced) return { skipped: replaced };
      try {
        const out = await runResearch({ db, secrets, settings, log: ctx.log });
        dropWaitingTries(db);
        return out;
      } catch (err) {
        if (err.code !== 'research_no_sources') throw err;
        return deferResearch(db, { networkWaits, day: day ?? today() });
      }
    },
    'research.youtube': (p, ctx) => youtubeDaily({ db, secrets, settings: getSettings(), log: ctx.log }),
    // Ideas → Abhi trending: Google India searches, Google News India tech, YouTube India Science & Tech (with the key).
    'research.trending': async (p, ctx) => {
      const settings = getSettings();
      const yt = secrets?.has('youtube_api_key') ? createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone }) : null;
      return collectTrending({ db, settings, yt, log: ctx.log });
    },
    // A7: ideas.refill waits like content.script: ai_quota → defer until quota resets;
    // retryable 503/timeout → re-enqueue with 10-min delay (at most 3 times), then fail.
    'ideas.refill': async ({ force = false, retryCount = 0 } = {}, ctx) => {
      try {
        return await refillIdeas({ db, secrets, settings: getSettings(), log: ctx.log, force, jobId: ctx.job.id });
      } catch (err) {
        if (err.code === 'ai_quota' && err.details?.retryAfter) {
          if (retryCount >= 3) throw new AppError('ai_quota_exhausted', 'Ideas AI quota has been exhausted for 3 days. Check Setup → AI or add credits to your provider.', { retryable: false });
          const retryAt = new Date(new Date(err.details.retryAfter).getTime() + 5 * 60_000).toISOString();
          const dayKey = err.details.retryAfter.slice(0, 10);
          // Keep `force` so a manual "Refill now" stays manual; distinct key prevents merging with auto-scheduled refills.
          enqueue(db, { type: 'ideas.refill', payload: { retryCount: retryCount + 1, force }, runAfter: retryAt, idempotencyKey: `ideas.refill:quota:${dayKey}:${force ? 'force' : 'auto'}`, maxAttempts: 1 });
          ctx.log(`Ideas refill waits for AI quota (resets ${dayKey})`);
          return { quotaDeferred: true, retryAfter: retryAt };
        }
        if (err.retryable || err.status === 503) {
          ctx.log(`Ideas refill failed (${err.message?.slice(0, 80)}); will retry in 10 min`);
          return deferForRetry(db, 'ideas.refill', { retryCount, idempotencyBase: `ideas.refill:${ctx.job.id}`, payload: { force } });
        }
        throw err;
      }
    },
    // AI muqabla: the same prompt to 2 free AIs, results blind until his pick (src/jobs/compare-job.js).
    'ai.compare': ({ runId }, ctx) => runCompareJob({ db, secrets, settings: getSettings(), runId, log: ctx.log, jobId: ctx.job.id }),
    'learning.update': () => updateLearning(db, getSettings()),
    'content.stock_autopick': async ({ contentId }, ctx) => {
      const settings = getSettings();
      const picks = await autoPickStock({ db, settings, apiKey: await secrets.get('pexels_api_key'), pkg: currentVersion(db, contentId).package, contentId, fetchImpl: (...a) => fetch(...a), log: ctx.log });
      return applyStockPicks(db, settings, contentId, picks);
    },
    // AI Edit, stage 2: the storyboard before recording (pages captured one at a time; nothing renders).
    'content.storyboard': ({ contentId, asked = null }, ctx) => makeStoryboard({ db, secrets, settings: getSettings(), settingsNow: getSettings, contentId, asked, jobId: ctx.job.id, log: ctx.log }),
    // AI Edit, stage 4: his takes transcribed (Kaggle: only the sound goes up), planned, joined into the camera clip.
    // A Studio recording on its way through AI Edit by itself (src/content/recording-route.js): made a take, then the
    // usual steps with `auto`, each queueing the next; a step that fails renders the recording as recorded.
    'takes.from_recording': ({ contentId, assetId }, ctx) => asRecordedOnError(db, contentId, true, 'it could not be made a take', ctx.log, async () => {
      const filed = await fileRecordingAsTake({ db, contentId, assetId, log: ctx.log });
      // Its own key: a Transcribe he pressed meanwhile never swallows the chain's step (the second finds it heard).
      enqueue(db, { type: 'takes.transcribe', payload: { contentId, auto: true, only: [filed.takeId] }, idempotencyKey: `takes.transcribe:auto:${assetId}`, maxAttempts: 1 });
      return filed;
    }),
    'takes.transcribe': async ({ contentId, auto = false, chain = false, again = [], only = null, promises = null, bound = null }, ctx) => {
      const settings = getSettings(); // one reading for the checks and for what is sent
      // A press of his is about what his page showed; what the app queued by itself, about the takes as they are now (bound-takes.js).
      const takes = followTakes({ db, contentId, bound: auto || chain ? boundNow(db, settings, contentId) : bound, settingsNow: getSettings });
      if (auto && !routesThroughAiEdit(settings, secrets)) return { renderedAsRecorded: Boolean(renderAsRecorded(db, contentId, SWITCHED_OFF, ctx.log)) };
      if (chain && !routesThroughAiEdit(settings, secrets)) {
        noteSwitchedOff(db, settings, contentId, ctx.log);
        return { chainStopped: 'ai_edit_off' };
      }
      // What the page told him about each take it is about to send (stored with the take; a payload's older list too) still holds? Else nothing goes and the video waits for him.
      const held = chain ? holdChainStep(db, settings, secrets, { contentId, promises: [...new Set([...(promises ?? []), ...takePromises(db, contentId, only)])] }, ctx.log) : null;
      if (held) return held;
      const done = await asRecordedOnError(db, contentId, auto, 'the transcription failed', ctx.log, async () => {
        if (!Array.isArray(only)) throw conflict('This was asked for in an older version of the app and does not say which files to listen to', HEAR_AGAIN);
        return _transcribe({ db, secrets, settings, contentId, again, only, wrote: takes.wrote, log: ctx.log, heartbeat: ctx.heartbeat });
      })
        .catch((err) => {
          // A video started from his recording says so plainly (the job keeps the details).
          if (!auto) noteTranscribeFailed(db, contentId, ctx.log, settings);
          throw err;
        });
      // Then his face through the takes, as its own job: it never holds up the words (queued first, so a plan made by
      // itself next reads it).
      try {
        if (canScanFaces()) enqueue(db, { type: 'takes.face', payload: { contentId }, idempotencyKey: `takes.face:${contentId}`, allowRepeat: true, maxAttempts: 1 });
      } catch (err) {
        ctx.log(`his face through the takes is not measured this time (${String(err.message).slice(0, 160)})`, null, 'warn');
      }
      if (!auto && !chain && !pressGoesOn(db, settings, contentId)) return done;
      // The first edit of every take (setting aiEdit.firstEdit) asks the free AI what each sentence means, and is made
      // on a thread of its own, here, where waiting is possible; neither is part of the job's result.
      const heard = done.where !== 'pc'; // the small model's words are not cut on
      if (heard) ctx.log('the hearing is done, next comes the edit', { progress: { step: 'edit' } });
      // No take was left to hear, or none of them got new words: this job asks no AI about the others, and leaves an edit the AI made. A run before it
      // that left the edit to this one did find words.
      const nothing = !done.transcribed && !done.heardMore && !leftToThis(db, contentId);
      if (nothing && isRecordingItem(db, contentId) && keepsItsAnswer(db, contentId) && editKnows(db, contentId, only)) {
        if (auto) db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', EDIT_READY, contentId); // it said that the recording is being cut
        return { ...done, editReady: true, unchanged: true };
      }
      const said = heard && !nothing && takes.holds() ? await meaningAsTold({ settings, contentId, fresh: true, check: takes.check, wrote: takes.wrote }, ctx) : null;
      const meaning = takes.holds() ? said : null; // an answer about the takes as they were is no help for an edit of these
      const ahead = heard ? await firstEditAhead({ db, contentId, answer: meaning }) : null;
      if (auto) return { ...done, ...(await asRecordedOnError(db, contentId, true, 'the next step could not start', ctx.log, async () => afterTranscribe(db, contentId, done, ctx.log, { meaning, ahead, asks: !nothing && takes.holds() }))) };
      // chain: no renderAsRecorded fallback — the job fails and the user retries manually
      return { ...done, ...afterTranscribeChain(db, contentId, done, ctx.log, { meaning, ahead, asks: !nothing && takes.holds() }) };
    },
    // The first edit of one video, asked for on its Edit screen (api-editor-first.js), whatever the setting says.
    'editor.first-edit': async ({ contentId, ai, asked = null }, ctx) => {
      const settings = getSettings();
      // The edit he asked the AI for is about the takes, the words and the answers of that press. When they changed, before the AI was asked or
      // meanwhile, nothing is made and he is told why: simple rules are for when no AI answers.
      // That holds as well when no AI can answer now: what he asked for is not there any more, whoever would have read it.
      const check = ai ? askedCheck({ db, contentId, asked, settings, settingsNow: getSettings, heard: true }) : () => {};
      check();
      const answer = ai ? await meaningAsTold({ settings, contentId, check, all: true, again: true }, ctx) : null;
      check();
      if (ai && !answer && keepsItsAnswer(db, contentId)) return { editReady: true, unchanged: true };
      const ahead = await firstEditAhead({ db, contentId, answer, all: true });
      check();
      return startRecordingEdit(db, contentId, ctx.log, { answer, ahead, all: true });
    },
    'takes.face': ({ contentId }, ctx) => scanTakeFaces({ db, contentId, log: ctx.log, heartbeat: ctx.heartbeat }),
    // Screen tutorial mode (docs/SCREEN-TUTORIAL.md): scan a screen recording on this PC (private details blurred, a
    // filmed screen steadied, loading found). After his rescan or a "not private" choice the video renders again.
    'screen.analyze': async ({ assetId, force = false, reblur = false, rerender = false }, ctx) => {
      const asset = db.get('SELECT * FROM assets WHERE id = ?', assetId);
      if (asset?.kind !== 'screen_recording') return { skipped: 'not a screen recording' };
      const args = { db, asset, settings: getSettings(), log: ctx.log, heartbeat: ctx.heartbeat, signal: ctx.signal };
      const screen = force || reblur ? await analyzeScreenRecording({ ...args, force, reblur }) : await ensureScreenAnalysis(args);
      if (rerender) queueScreenRerender(db, assetId);
      return { status: screen?.privacy?.status ?? null, items: screen?.privacy?.items?.length ?? 0, blurred: screen?.clean?.blurred ?? 0, stabilized: Boolean(screen?.clean?.stabilized) };
    },
    'takes.plan': async ({ contentId, auto = false, chain = false, asked = null }, ctx) => {
      const settings = getSettings();
      // Asked again before the plan: with the "points" engine it would send the transcripts to the AI.
      if (auto && !routesThroughAiEdit(settings, secrets)) return { renderedAsRecorded: Boolean(renderAsRecorded(db, contentId, SWITCHED_OFF, ctx.log)) };
      if (chain && !routesThroughAiEdit(settings, secrets)) {
        noteChainStopped(db, contentId, SWITCHED_OFF, ctx.log);
        return { chainStopped: 'ai_edit_off' };
      }
      const planned = await asRecordedOnError(db, contentId, auto, 'choosing the lines failed', ctx.log, () => planJoins({ db, secrets, settings, settingsNow: getSettings, contentId, asked, jobId: ctx.job.id, log: ctx.log, ...(asked ? {} : { call: null }) })); // an older job does not say what it was about: by rules
      if (!auto && !chain) return planned;
      if (auto) {
        const afterResult = await asRecordedOnError(db, contentId, true, 'the join could not start', ctx.log, async () => afterPlan(db, contentId, planned, ctx.log));
        if (afterResult.waitingForHim) insertAiEditWaitingReport(db, contentId, planned.undecided || planned.missing?.length || 0);
        return { ...planned, ...afterResult };
      }
      // chain: no renderAsRecorded fallback
      const afterResult = afterPlanChain(db, contentId, planned, ctx.log);
      if (afterResult.waitingForHim) insertAiEditWaitingReport(db, contentId, planned.undecided || planned.missing?.length || 0);
      return { ...planned, ...afterResult };
    },
    'takes.join': ({ contentId, auto = false, chain = false, editorVersionId = null, promises = null }, ctx) => {
      clearAiEditWaitingReport(db, contentId);
      if (auto && !routesThroughAiEdit(getSettings(), secrets)) return { renderedAsRecorded: Boolean(renderAsRecorded(db, contentId, SWITCHED_OFF, ctx.log)) };
      if (chain && !routesThroughAiEdit(getSettings(), secrets)) {
        noteChainStopped(db, contentId, SWITCHED_OFF, ctx.log);
        return { chainStopped: 'ai_edit_off' };
      }
      // The join sends nothing; the render it queues is limited by what the takes it uses were promised (stored with them; a payload's older list too).
      const renderLimits = promises?.length ? limitsOf('take_video', promises) : null;
      // chain: no renderAsRecorded fallback on error; the video says why it stopped instead.
      return asRecordedOnError(db, contentId, auto, 'joining the lines failed', ctx.log, async () => {
        try {
          return await joining(db, contentId, editorVersionId, joinKey, () => _join({ db, settings: getSettings(), contentId, editorVersionId, renderLimits, log: ctx.log }));
        } catch (err) {
          if (chain) db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `AI Edit could not join the takes: ${String(err?.message ?? err).slice(0, 200)} (Studio → AI Edit → Join to try again)`, contentId);
          throw err;
        }
      });
    },
    'content.scene': ({ contentId, sceneId, instructions }, ctx) => regenerateScene({ db, secrets, settings: getSettings(), contentId, sceneId, instructions, jobId: ctx.job.id }),
    // Is it still true? The pages behind posted videos are read again first; whatever goes wrong there, the suggestions are made.
    'research.revisit': async (p, ctx) => {
      try {
        await recheckEvidence(db, postedSourcesDue(db));
      } catch (err) {
        ctx.log(`reading the pages behind posted videos failed: ${err.message}`, null, 'warn');
      }
      return findRevisits(db, getSettings());
    },
    'research.recap': ({ force = false } = {}) => createMonthlyRecap(db, getSettings(), { force }),

    'content.script': async ({ contentId, instructions = null, chain = true, quotaWaits = 0, networkWaits = 0 }, ctx) => {
      let r;
      try {
        r = await scriptContent({ db, secrets, settings: getSettings(), contentId, jobId: ctx.job.id, log: ctx.log, instructions });
      } catch (err) {
        // No internet on this PC (DNS / no route on every AI request): wait a few minutes and try again, do not fail.
        if (err.details?.network === true) {
          ctx.log(`no internet: waiting 3 minutes, then the script is written again (wait ${networkWaits + 1} of ${MAX_NETWORK_WAITS})`, null, 'warn');
          return deferForNetwork(db, contentId, { networkWaits, instructions, chain });
        }
        // Daily free-tier quota spent: schedule a retry after the quota resets instead of failing.
        // Never approve or publish here — only reschedule and update the item's state reason.
        if (err.code === 'ai_quota' && err.details?.retryAfter) {
          return deferForQuota(db, contentId, { retryAfter: err.details.retryAfter, quotaWaits, instructions, chain });
        }
        throw err;
      }
      // A video waiting for your recording (voice, camera or avatar clip) is held, not failed.
      const wait = holdIfWaiting(db, getSettings(), contentId);
      if (wait) {
        ctx.log(`script ready — waiting for ${wait} before rendering`);
        return { ...r, waitingFor: wait };
      }
      // Item 2(b): animated packages must not be auto-rendered via content.render —
      // the animated render pipeline is triggered separately (Studio → Animated video).
      if (chain) {
        const scripted = currentVersion(db, contentId);
        if (presenterMode(scripted?.package) === 'animated') {
          ctx.log('Script ready — use Studio → Animated video to render (animated presenter detected)');
        } else {
          enqueue(db, { type: 'content.render', payload: { contentId, chain: true }, idempotencyKey: `render:${r.versionId}`, maxAttempts: 2 });
        }
      }
      return r;
    },

    // A quick look at the video (540×960, fast), always on this PC; never approved or published.
    'content.preview': ({ contentId }, ctx) => makePreview({ db, secrets, settings: getSettings(), contentId, jobId: ctx.job.id, log: ctx.log }),
    'editor.range': (payload) => renderEditorRange({db,...payload}),
    'editor.range-draft': (payload, ctx) => renderEditorRangeDraft({ db, secrets, settings: getSettings(), log: ctx.log, ...payload }),
    // Editor 2c: a few seconds of a recording from his takes, by output time (src/content/editor-window-preview.js).
    'editor.window-preview': ({ contentId, rev, from, line, until, length }, ctx) => renderEditorWindowPreview({ db, secrets, settings: getSettings(), contentId, rev, from, line, until, length, log: ctx.log }),
    'editor.delivery': (payload) => renderEditorDelivery({db,...payload}),
    'content.render': async ({ contentId, force = false, chain = true, local = false, versionId = null, keepRender = null, noCloud = false, noDeepgram = false }, ctx) => {
      // Item 2(a): animated packages use the animated render pipeline (Studio → Animated video).
      // Skip silently so no Kaggle upload is triggered. The animated render job is enqueued
      // separately by POST /api/content/:id/animated-render.
      const version = currentVersion(db, contentId);
      const currentPkg = version?.package;
      // What the takes or the voice were promised (promise-limits.js): a setting switched on since cannot send them there. The job may carry it
      // (noCloud / noDeepgram); the video is asked as well, so a render queued by any other change keeps the promise too.
      const promised = currentPkg ? promisedLimits(db, getSettings(), contentId, currentPkg) : {};
      const staysHere = noCloud || promised.noCloud === true;
      const settings = renderSettings(getSettings(), { noDeepgram: noDeepgram || promised.noDeepgram === true });
      // A finished reel keeps its own file, animated or not: never an app render, here or in the cloud (he can force one).
      const reel = version && !force ? reelForJob(db, version, { versionId, keepRender }) : null;
      // An AI-voice video is not made from a plan he has not approved, whichever path queued this (a job queued before, or one no check saw).
      if (!reel && planHeldFor(db, settings, contentId, currentPkg)) {
        ctx.log(`not made: the video waits for ${PLAN_WAIT}`, null, 'warn');
        return { held: 'plan' };
      }
      // His recording is never made without his face and his voice: the join of his takes queues its own render.
      if (!reel && version && beforeFirstJoin(currentPkg) && waitsForJoin(db, version)) {
        ctx.log('not made: your takes are not joined for this edit yet ("Next: Check" in Edit joins them, then the video is made)', null, 'warn');
        return { held: 'join' };
      }
      if (!reel && presenterMode(currentPkg) === 'animated') {
        ctx.log('Animated presenter — skipping standard render; use Studio → Animated video instead');
        return { skipped: 'animated' };
      }
      // Cloud rendering (Setup): the render joins the next Kaggle batch; QC starts when it comes back.
      // A metadata-only edit still reuses the last render here at once.
      // Effects on his footage are drawn with this PC's graphics chip, and his picture stays here: never a cloud render.
      const effects = !reel && footageState(settings, currentPkg) !== null;
      const wantsCloud = !reel && !local && cloudConfigured(settings, secrets) && (force || !canReuseRender(db, settings, contentId));
      if (wantsCloud && effects) ctx.log('Cloud rendering is on, but this video has effects on your footage: it is made on this PC');
      if (wantsCloud && staysHere) ctx.log('Cloud rendering is on, but this video is made on this PC: a recording in it was uploaded when the page said it stays here');
      if (wantsCloud && !staysHere && !effects) {
        const batchId = queueCloudRender(db, settings, contentId);
        ctx.log(`sent to cloud rendering (batch ${batchId}); the upload starts in ${settings.cloud.batchDelayMinutes} min so more videos can join`);
        return { cloud: true, batchId };
      }
      const r = reel ? copyFinishedReel(db, { contentId, version, reel, log: ctx.log }) : await _renderContent({ db, secrets, settings, contentId, jobId: ctx.job.id, log: ctx.log, force });
      // Shared post-render steps (FB version when > 90 s): identical to cloud import path.
      await afterRenderFiled(db, r.renderId, { settings, log: ctx.log });
      if (chain) enqueue(db, { type: 'content.qc', payload: { contentId }, idempotencyKey: `qc:${r.renderId}`, maxAttempts: 2 });
      return r;
    },

    // Full-AI reel render (P3/155 H3, 29 Oct 2026): HyperFrames project → finalize → file for review.
    // Never published automatically; never scheduled; queued only via POST /api/reels/render.
    'reels.render': (payload, ctx) => reelsRenderJob({
      db, settings: getSettings(),
      projectDir: payload.projectDir,
      voiceFile: payload.voiceFile,
      specFile: payload.specFile,
      // M1: contentId comes from the POST body (stored in payload), never from the spec file.
      contentId: payload.contentId,
      // M3 security: disclosureProfile from the job payload (server-side, trusted), never spec.json.
      disclosureProfile: payload.disclosureProfile ?? null,
      // C3: optional score + SFX mix; absent = off (the job then runs exactly as before). Payload only, never spec.json.
      audioMix: payload.audioMix ?? null,
      // H2: animated projects live in animatedProjectsRoot(), not reelsProjectsRoot().
      // payload.root === 'animated' is set by enqueueAnimatedRender; all other reels.render
      // jobs continue to use reelsProjectsRoot() (unchanged from before).
      _validatePaths: (d, v, s) => validateReelsPaths(
        d, v, s,
        payload.root === 'animated' ? animatedProjectsRoot() : reelsProjectsRoot(),
      ),
      // A: _snapshotProject defaults to the real snapshotProject in reels-render.js
      // F: Pass job id so the duplicate-running check can exclude self
      // _renderer: injectable for tests — null means use the real runHyperFrames renderer
      ...(_renderer !== null ? { renderer: _renderer } : {}),
      jobId: ctx.job.id,
      log: ctx.log,
      signal: ctx.signal,
    }),

    // R3-PORT: the 3D reel engine (src/reels/engine). OFF unless Settings > Reel engine is on; laptop only (phone.js).
    // The payload is set by the server (a route), never by a spec file. A preview is kept in the engine's cache, a full run is filed for review.
    'engine.reels': (payload, ctx) => engineReelsJob({ db, settings: getSettings(), payload, log: ctx.log, signal: ctx.signal, jobId: ctx.job?.id }),
    // P1D D3: one shot of the Make screen (a line in one look). Only its picture and result are written: no version, look or approval.
    'shot.render': (payload, ctx) => shotRenderJob({ db, settings: getSettings(), payload, log: ctx.log, signal: ctx.signal }),

    // AI Edit, stage 6: a change he asked for in words ("point 3 full screen").
    'content.edit_chat': ({ contentId, asked = null, text }, ctx) => chatChange({ db, secrets, settings: getSettings(), settingsNow: getSettings, contentId, asked, text, jobId: ctx.job.id, log: ctx.log }),
    // R5: suggested edits for the editor draft: asks the free AI, checks the answer, stores the proposal. Changes nothing else.
    'content.edit_propose': ({ contentId, request, attempt, about = null }, ctx) => proposeEdits({ db, secrets, settings: getSettings(), settingsNow: getSettings, contentId, request, attempt, about, jobId: ctx.job.id, log: ctx.log }),
    'content.fb_version': ({ renderId, manual, sceneIds }, ctx) => fbVersionJob({ db, settings: getSettings(), renderId, manual: Boolean(manual), sceneIds: Array.isArray(sceneIds) ? sceneIds : null, log: ctx.log }),

    'cloud.dispatch': ({ batchId }, ctx) => dispatchBatch({ db, secrets, settings: getSettings(), batchId, log: ctx.log }),
    'cloud.poll': ({ batchId }, ctx) => pollBatch({ db, secrets, settings: getSettings(), batchId, log: ctx.log }),
    // Free AI B-roll clips on Kaggle (src/cloud/ai-clips.js): the shots go up, then the run is followed to its end.
    'aiclips.dispatch': ({ runId }, ctx) => dispatchClipRun({ db, secrets, settings: getSettings(), runId, log: ctx.log }),
    'aiclips.poll': ({ runId }, ctx) => pollClipRun({ db, secrets, settings: getSettings(), runId, log: ctx.log }),

    // "Poori AI video" (Wave H): IndicF5 voice run on Kaggle (H2), then orchestration (H3).
    'voice.transliterate': ({ runId }, ctx) => transliterateVoice({ db, secrets, settings: getSettings(), runId, log: ctx.log }),
    'voice.dispatch': ({ runId }, ctx) => dispatchVoiceRun({ db, secrets, settings: getSettings(), runId, log: ctx.log }),
    'voice.poll': ({ runId }, ctx) => pollVoiceRun({ db, secrets, settings: getSettings(), runId, log: ctx.log }),
    // Slice 5 (29 Oct 2026): join manually-picked IndicF5 candidate WAVs, then enqueue preview.
    // The current version's pickedSeeds (set by voice.pick editor commands) are resolved here;
    // selectVoiceCandidates creates a new version with narrationAssetId and clears pickedSeeds.
    // Issue 2 fix (30 Oct 2026): idempotency check at the top — if a previous run already stripped
    // pickedSeeds (committed the tx) but crashed before returning, the retry must not create V3.
    // manualSeed is now stamped inside selectVoiceCandidates' tx; no post-tx write-back needed.
    'voice.candidates.join': async ({ contentId, make }, ctx) => {
      const version = currentVersion(db, contentId);
      const picks = version?.package?.voice?.pickedSeeds ?? [];
      if (!picks.length) {
        ctx.log('voice.candidates.join: no pickedSeeds on current version — already resolved, skipping');
        return { skipped: 'done' };
      }
      return joining(db, contentId, version.id, voiceKey, async () => {
        const selections = readCandidates(db, contentId);
        // He waits for the finished video: ending here with nothing made would say that all is well.
        if (!selections && make) throw new AppError('conflict', 'The voice takes you picked no longer fit the words. Make the voice again.');
        if (!selections) { ctx.log('voice.candidates.join: no matching candidate set — skipping'); return { skipped: 'no_candidates' }; }
        ctx.log(`voice.candidates.join: joining ${selections.length} units for ${contentId}`);
        const result = await selectVoiceCandidates({ db, contentId, versionId: version.id, selections, byJob: true });
        ctx.log(`voice.candidates.join: done; assetId=${result.assetId}`);
        return result;
      });
    },
    'fullai.next': ({ contentId, step, runId, ok, versionId }, ctx) => fullAiNext({ db, secrets, settings: getSettings(), contentId, step, runId, ok, versionId, log: ctx.log }),

    'content.qc': async ({ contentId }, ctx) => {
      const settings = getSettings();
      const r = await runQc({ db, settings, contentId, log: ctx.log });
      if (r.stale) return r;                                 // a newer version or video has its own check
      const auto = await maybeAutoApprove({ db, settings, contentId, log: ctx.log });
      return { ...r, auto };
    },

    // Studio → Cover: candidates from his original take (cut-out + cover looks), for him to choose from.
    'content.covers': ({ renderId, request, from = null }, ctx) => coverJob({ db, renderId, request, from, log: ctx.log }),
    // Image posts (src/imageposts): write + draw → his review; Instagram only after he presses Publish; the daily draft.
    'imagepost.make': ({ postId, rewrite = true, instructions = null, shape = null }, ctx) => makeImagePost({ db, secrets, settings: getSettings(), postId, rewrite, instructions, shape, jobId: ctx.job.id, log: ctx.log }),
    'imagepost.publish': ({ postId }, ctx) => publishImagePostInstagram({ db, secrets, settings: getSettings(), postId, log: ctx.log, tunnel: quickTunnel }),
    'imagepost.publish_facebook': ({ postId }, ctx) => publishImagePostFacebook({ db, secrets, settings: getSettings(), postId, log: ctx.log, sendAgain: takeSendAgain(db, ctx.job.id) }),
    'imagepost.import_check': ({ postId }) => runImportChecks({ db, postId }),
    'imagepost.autodraft': (p, ctx) => autoDraftImagePosts({ db, settings: getSettings(), log: ctx.log }),

    'publish.post': ({ postId }, ctx) => publishPost({ db, secrets, settings: getSettings(), postId, job: ctx.job, log: ctx.log, heartbeat: ctx.heartbeat, tunnel: quickTunnel }),
    'publish.reconcile': ({ postId, lookOnly }, ctx) => reconcilePost({ db, secrets, settings: getSettings(), postId, log: ctx.log, lookOnly: lookOnly === true }),
    'publish.verify': ({ postId }, ctx) => verifyScheduledPost({ db, secrets, settings: getSettings(), postId, log: ctx.log }),
    'analytics.collect': ({ postId, label }, ctx) => collectSnapshot({ db, secrets, settings: getSettings(), postId, label, log: ctx.log })
      .catch(async (err) => {
        // The follow-up check is a bonus: if it fails too, the reading's own error (and its retry flag) is still the one reported.
        try { await afterInstagramRefusal({ db, secrets, settings: getSettings(), err }); } catch (checkErr) { ctx.log(`Instagram token check skipped: ${checkErr.message}`, null, 'warn'); }
        throw retryableRead(err);
      }),
    'analytics.tracked_refresh': (_, ctx) => refreshTrackedLinksJob({ db, secrets, settings: getSettings(), log: ctx.log }),
    'analytics.numbers_reminder': () => numbersReminderJob({ db, settings: getSettings(), secrets }),
    'brief.daily': (p, ctx) => dailyBriefJob({ db, settings: getSettings(), log: ctx.log }),

    'experiments.analyze': () => {
      // The experiments that run themselves exist first (src/learning/experiments-live.js); a likely winner suggests its rule.
      ensureLiveExperiments(db);
      const rows = db.all("SELECT * FROM experiments WHERE status IN ('planned', 'running')");
      const suggested = rows.map((e) => suggestFromResult(db, e, analyzeExperiment(db, e.id))).filter(Boolean);
      return { analyzed: rows.length, suggested };
    },

    'report.weekly': () => {
      updateLearning(db, getSettings()); // the report and next week's plan use fresh weights
      const r = weeklyReport(db, getSettings());
      return { reportId: r.id, period: `${r.start}..${r.end}` };
    },

    'community.fetch': (p, ctx) => fetchComments({ db, secrets, settings: getSettings(), log: ctx.log }),
    'community.send_reply': ({ commentId }, ctx) => sendReply({ db, secrets, settings: getSettings(), commentId, jobId: ctx.job.id }),
    // Comment → DM: poll comments on Reels that have an enabled keyword rule and DM matching viewers.
    // Per-comment rows (UNIQUE comment_id) prevent double-sends even if the job retries; maxAttempts=1
    // so a rate-limit stop is retried only by the next scheduler slot, not the same run again.
    // The gap between DMs is real here (a burst of identical DMs looks like spam to Instagram).
    'community.keyword_dm': ({ contentId = null } = {}, ctx) => runKeywordDms({ db, secrets, settings: getSettings(), log: ctx.log, now: new Date(), contentId, wait: sleep, stillOn: () => getSettings().community.keywordDm?.enabled === true }),
    // Every backup is drilled straight away (unpacked aside and checked); a bad one is an error to see. With a backup
    // folder set, the vault there gets a snapshot too (runBackup); a vault that fails is reported (Telegram too).
    'ops.backup': async (p, ctx) => {
      const { keep, copyToDir } = getSettings().backup;
      const made = await runBackup(db, { keep, copyToDir, signal: ctx.signal, log: (m) => ctx.log(m) });
      if (made.vaultError) {                                  // the laptop copy is fine; tell him the vault is not
        ctx.log(`backup to ${copyToDir} failed: ${made.vaultError} (the database backup on this laptop is fine)`, null, 'warn');
        const today = new Date().toISOString().slice(0, 10);
        db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          newId('rep'), 'backup_copy_failed', today, today, `Backup to ${copyToDir} failed: ${made.vaultError}`, JSON.stringify({ dir: copyToDir, error: made.vaultError }), nowIso());
      }
      if (made.vault) {
        const { stamp, uploads, bytes, newUploads, newBytes, pruned, rehash, check } = made.vault;
        db.audit('system', 'backup.vault', stamp, { dir: copyToDir, uploads, bytes, newUploads, newBytes, pruned, rehash, ok: check.ok, ...(check.problem ? { problem: check.problem } : {}) });
      }
      const drill = await verifyBackup(path.basename(made.file));
      db.audit('system', 'backup.verified', drill.backup, drill);
      const made1 = path.basename(made.file);
      if (!drill.ok) {
        // Fail the job so he sees it, keeping this archive for inspection and the newest ones that passed a drill —
        // one bad backup never deletes the last good one, and a cause that fails every night never fills the disk.
        const passed = new Set(db.all("SELECT target FROM audit_log WHERE action = 'backup.verified' AND json_extract(details_json, '$.ok') = 1").map((r) => r.target));
        pruneBackups(keep, made.databaseOnly, { passed, protect: [made1] });
        throw new AppError('backup_drill_failed',
          `The backup was written but failed its integrity check: ${drill.problem}`,
          { hint: 'Operations → Backups shows this backup: check it and delete it, then run Back up now again. Your newest backups that passed their check are kept.' });
      }
      // Prune only now that the new archive passed its drill (never the archive just made).
      pruneBackups(keep, made.databaseOnly, { protect: [made1] });
      return { ...made, drill };
    },
    'ops.prune': async (p, ctx) => {
      const s = getSettings();
      const pruned = {
        ...pruneRenders(db, { olderThanDays: s.backup.pruneRendersAfterDays }),
        ...pruneLogsAndExports({ db }),
        ...pruneDbTables(db, { olderThanDays: s.backup.dbPruneAfterDays }),
        keywordDms: pruneKeywordDmSends(db),
      };
      if (!cloudConfigured(s, secrets, 'transcribe')) return pruned;
      // Kaggle transcriptions cut short: their leftovers are deleted and checked here too, each with the token of the
      // account it ran on (a Kaggle problem never fails the prune).
      try {
        const kaggle = await kaggleFor({ secrets, settings: s, role: 'transcribe', timeoutMs: 120_000 });
        const clientForOwner = (who) => kaggleForOwner({ db, secrets, owner: who, timeoutMs: 120_000 });
        return { ...pruned, asrLeftovers: await sweepAsrLeftovers({ db, kaggle, log: ctx.log, clientForOwner }) };
      } catch (err) {
        ctx.log(`Kaggle leftovers not checked: ${err.message}`, null, 'warn');
        return { ...pruned, asrLeftovers: { error: err.message } };
      }
    },
    'export.weekly_bundle': () => buildWeeklyBundle({ db, settings: getSettings() }),

    'accounts.refresh': async (p, ctx) => {
      const out = {};
      const igAccount = getAccount(db, 'instagram');
      if (igAccount.status === 'connected' || isExpiredByCheck(igAccount)) {
        // Meta is asked first, not the saved date: a token it refuses is marked expired at once and not refreshed.
        out.instagramCheck = await instagramCheck({ db, secrets, settings: getSettings() });
        out.instagram = out.instagramCheck.valid === false ? { skipped: 'Meta refused the token' } : await instagramRefresh({ db, secrets });
      }
      if (getAccount(db, 'youtube').status === 'connected') {
        try {
          await youtubeAccessToken({ db, secrets });
          out.youtube = 'token ok';
        } catch (err) {
          out.youtube = err.message;
          ctx.log(`YouTube token check: ${err.message}`, null, 'warn');
        }
      }
      if (getAccount(db, 'facebook').status === 'connected') {
        try {
          out.facebook = await facebookCheck({ db, secrets, settings: getSettings() });
        } catch (err) {
          out.facebook = err.message;
          ctx.log(`Facebook token check: ${err.message}`, null, 'warn');
        }
      }
      return out;
    },

    /** Keep a buffer of drafted videos: produce the slot(s) N days ahead if not started. */
    'planning.autodraft': (p, ctx) => {
      const settings = getSettings();
      const today = localDate(new Date(), settings.publishing.timezone);
      const until = addDaysToDateStr(today, settings.production.autoDraftDaysAhead);
      const slots = db.all("SELECT id, title FROM calendar_slots WHERE date BETWEEN ? AND ? AND content_id IS NULL AND topic_id IS NOT NULL AND status = 'planned'", today, until);

      // Count items already waiting for a camera recording (state 'scripted').
      const waiting = db.get("SELECT COUNT(*) AS n FROM content_items WHERE state = 'scripted'").n;
      const limit = settings.production.maxWaitingScripts;

      // 0 means never auto-draft; otherwise only up to the cap (2 waiting + limit 3 = at most 1 new draft).
      if (limit === 0) {
        ctx.log('auto-draft is off (Settings → production: max waiting scripts = 0)');
        return { started: [], skipped: slots.length, waiting, limit };
      }
      if (waiting >= limit) {
        ctx.log(`${waiting} script${waiting !== 1 ? 's' : ''} already wait for your recording: no new draft today`);
        return { started: [], skipped: slots.length, waiting, limit };
      }

      const started = [];
      for (const s of slots.slice(0, limit - waiting)) {
        try {
          produceFromSlot(db, settings, s.id);
          started.push(s.title);
        } catch (err) {
          ctx.log(`could not start "${s.title}": ${err.message}`, null, 'warn');
        }
      }
      return { started, skipped: slots.length - Math.min(slots.length, limit - waiting), waiting, limit };
    },

    // Phase 2B: file a finished riso episode video as a draft in the app.
    // Payload: { episodeId, mode: 'dry' | 'save' }
    // Laptop only; in NON_IDEMPOTENT; queued via POST /api/riso/episodes/:id/file.
    'riso.file': (payload, ctx) => {
      /** Passthrough timeline validator: the timeline was built by buildImportSpec (trusted). */
      const validateImportTimeline = (tl) => {
        if (!tl) return null;
        return { ...tl, captions: (tl.captions ?? []).map((c) => ({ start: c.start, end: c.end, words: c.words })) };
      };

      const appMods = {
        getSettings,
        createContentItem,
        addVersion,
        getItem: (db2, id) => db2.get('SELECT * FROM content_items WHERE id = ?', id),
        validatePackage,
        withDelivery,
        transition,
        probe,
        toSrt,
        toVtt,
        canonicalJson: (obj) => JSON.stringify(obj, Object.keys(obj).sort()),
        newId,
        nowIso,
        sha256,
        sha256File,
        runQc: (opts) => runQc({ db, settings: getSettings(), ...opts }),
        afterRenderFiledSafe: (db2, renderId, opts) => afterRenderFiledSafe(db2, renderId, opts),
        createBackup: (db2, opts) => createBackup(db2, opts),
        validateImportTimeline,
        ensureDataDirs,
        addEvidenceFromUrl,
      };

      return risoFileJob(payload, { db, paths: appPaths, getSettings, appMods, log: ctx.log });
    },

    // Phase 4: build timeline + mouth track + readcheck in a fresh episode snapshot.
    // Payload: { stepId }
    'riso.timeline': (payload, ctx) => risoTimelineJob(payload, { db, secrets, getSettings, log: ctx.log, signal: ctx.signal, job: ctx.job }),

    // Phase 4: capture one still per line and build a contact sheet.
    // Payload: { stepId }
    'riso.stills': (payload, ctx) => risoStillsJob(payload, { db, getSettings, log: ctx.log, signal: ctx.signal, job: ctx.job }),

    // "Riso reel" on the video page: the script -> a reel folder -> stills with estimated timing.
    // Payload: { stepId }
    'riso.from_content': (payload, ctx) => risoFromContentJob(payload, { db, secrets, getSettings, log: ctx.log, signal: ctx.signal }),

    // Phase 5: run pick.py to pick takes by heard text.
    // Payload: { stepId, overrides?, style? }
    'riso.pick': (payload, ctx) => risoPickJob(payload, { db, getSettings, log: ctx.log, signal: ctx.signal, job: ctx.job }),
    // Phase 6: Kaggle voice run for a riso episode (dispatch).
    // Payload: { runId }
    // Laptop only; queued via POST /api/riso/episodes/:id/voice.
    'riso.voice.dispatch': (payload, ctx) =>
      dispatchRisoVoiceRun({ db, secrets, settings: getSettings(), runId: payload.runId, log: ctx.log }),

    // Phase 6: poll the Kaggle notebook for a riso takes run.
    // Payload: { runId }
    'riso.voice.poll': (payload, ctx) =>
      pollRisoVoiceRun({ db, secrets, settings: getSettings(), runId: payload.runId, log: ctx.log }),

    // Phase 6: download the raw takes from the completed Kaggle notebook.
    // Payload: { runId }
    'riso.voice.collect': (payload, ctx) =>
      collectRisoVoiceTakes({ db, secrets, settings: getSettings(), runId: payload.runId, log: ctx.log }),
    // Phase 3B: render a riso episode (snapshot→sync→build-timeline→events→score→readcheck→render→mux).
    // Payload: { episodeId, voiceDir, engineSha? }
    // Laptop only; NON_IDEMPOTENT; maxAttempts=1 (low disk / cancel: not retried).
    'riso.render': (payload, ctx) => risoRenderJob(payload, { db, getSettings, log: ctx.log, signal: ctx.signal, job: ctx.job }),
    // Phase 3B: run integrity + loudness + length + blank-paper gates on a render step.
    // Payload: { stepId }
    'riso.gate': (payload, ctx) => risoGateJob(payload, { db, getSettings, log: ctx.log, signal: ctx.signal, job: ctx.job }),

    // Phase 7: daily housekeeping — scratch sweep, unfiled renders over keep count, old stills.
    // No-op when risoReels is disabled or risoScratchDir/risoWorkDir is not set.
    'riso.cleanup': async (_payload, ctx) => {
      const settings = getSettings();
      if (!settings.risoReels?.enabled) {
        ctx.log('[riso.cleanup] skipped: risoReels disabled');
        return { skipped: 'disabled' };
      }
      const { localTools } = await import('../core/local-tools.js');
      const tools = localTools();
      const { risoWorkDir } = tools;
      const { risoScratchBase } = await import('../riso/render/scratch-paths.js');
      const scratchBase = risoScratchBase(tools);
      if (!scratchBase || !risoWorkDir) {
        ctx.log('[riso.cleanup] skipped: risoScratchDir/risoWorkDir not set');
        return { skipped: 'not_configured' };
      }
      const { reelsProjectsRoot: getReelsRoot } = await import('../web/reels-paths.js');
      const reelsRoot = getReelsRoot();
      const plan = await planCleanup({
        db,
        scratchBase,
        workDir: risoWorkDir,
        now: new Date(),
        _reelsRoot: reelsRoot,
      });
      ctx.log(`[riso.cleanup] planned ${plan.length} item(s)`);
      return runCleanup(plan, { log: ctx.log });
    },
  };
}
