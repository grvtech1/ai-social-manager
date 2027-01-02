// Research, topics, calendar, studio (content), review actions, assets and export.
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg as ffmpegRun } from '../media/ffmpeg.js';
import { stopCursorTrack, cursorEvents } from '../media/cursor-track.js';
import { removeScreenDerivatives } from '../media/screen-analyze.js';
import { paths } from '../config.js';
import { readJson, ok, streamToFile, mediaUrl, sniffMedia as sniff } from './http.js';
import { listExtras } from './content-list.js';
import { bringBack, setAside, withAside } from '../content/set-aside.js';
import { checkScriptQuality } from '../qc/script-quality.js';
import { scriptHookVerdicts } from '../qc/hook-gate.js';
import { buildShotSheet } from '../content/shot-sheet.js';
import { createSource, deleteSource, listSources, updateSource } from '../research/sources.js';
import { addEvidenceFromUrl, getEvidence, listEvidence, setEvidenceStatus } from '../research/evidence.js';
import { rescoreTopic, dismissTopic, markBigStoriesSeen } from '../research/collector.js';
import { nextTryAt } from '../research/retry.js';
import { pickDaily, whyLine } from '../research/daily.js';
import { channelFit, laneToPillar } from '../research/fit.js';
import { topicFactPack } from '../research/fact-pack.js';
import { getIdea } from '../research/ideas.js';
import { generateCalendar, listCalendar, updateSlot } from '../planning/calendar.js';
import { produceFromSlot, produceFromTopic, regenerate } from '../content/produce.js';
import { confirmSource, sourceChecks } from '../content/source-confirm.js';
import { approve, cancelItem, contentDetail, editCost, getItem, listContent, reject } from '../content/store.js';
import { repeatToSay } from '../publishing/youtube-duplicate.js';
import { measuredPace, scriptEstimate } from '../content/pace.js';
import { unfinishedLines } from '../qc/spoken.js';
import { nextStep, productionWorkflow } from '../content/next-step.js';
import { insideDir } from '../core/safe-paths.js';
import { getAccount } from '../publishing/oauth.js';
import { qcAfterPrivacyTick } from '../qc/run.js';
import { lookedAt } from '../qc/looked.js';
import { foldOf, usualFindings } from '../qc/usual.js';
import { numbersDue } from '../analytics/manual-numbers.js';
import { isWorking } from '../content/working.js';
import { makeVideo } from '../content/make-video.js';
import { makingOf } from '../content/making.js';
import { waitingEdit } from '../content/waiting-edit.js';
import { versionNews } from '../content/version-news.js';
import { filesMissing } from '../content/files-missing.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { clockNow } from '../content/video-clock.js';
import { finishedReelOf, hasFinishedVideo, notAppliedNote, saveOwnerEdit } from '../content/finished-reel.js';
import { recordTruth } from '../content/record-truth.js';
import { keepReader, nextReaderOf, pageKey, readerNowOf, readerSaid, readerShown, uploadYes, withReader } from '../content/words-reader.js';
import { MIN_FREE_BYTES } from '../ops/prune.js';
import { partPath } from './upload-part.js';
import { renameHeld } from '../core/rename-held.js';
import { keepWithoutSending, uploadPromise } from '../content/record-promise.js';
import { limitsOf, storePromise } from '../content/promise-limits.js';
import { readStamp } from '../content/read-stamp.js';
import { holdIfWaiting, onAssetUploaded, planHeldFor, recordingNeededFor } from '../content/presenter-actions.js';
import { noteRecordingNotStarted, queueUploadChain, routeRecording, routesThroughAiEdit, takeUploadStartsChain } from '../content/recording-route.js';
import { STUDIO_GRADE_NAMES } from '../content/package-schema.js';
import { transition } from '../content/states.js';
import { exportPackage } from '../publishing/export.js';
import { STRONG } from '../../public/v5/features/ideas/score.model.js';
import { reschedule } from '../publishing/publisher.js';
import { enqueue } from '../jobs/queue.js';
import { probe } from '../media/ffmpeg.js';
import { AppError, invalid, notFound } from '../core/errors.js';
import { CREATOR_ONLY_CHECK_IDS } from '../qc/check-classes.js';
import { updateSettings, getOps } from '../core/settings.js';
import { addDaysToDateStr, localDate, newId, nowIso, parseJson, safeFilename, sha256, sha256File, zonedTimeToUtc } from '../core/util.js';
import { parseTranscript } from '../media/transcript.js';
import { FB_FILE } from '../media/fb-version.js';
import { filmDeletedAt, filmGone } from '../media/film-gone.js';
import { takeFramesDir } from '../media/take-frames.js';
import { removeProxy } from '../media/take-proxy.js';
import { syncLedger } from '../learning/ledger.js';
import { isTasteCheck, qcCleared, acceptView, tickState, privacyState, findingOf } from '../qc/override.js';
import { PRIVACY_CHECK, privacyGroups } from '../qc/privacy-confirm.js';
import { keywordDmView } from '../community/keyword-dm.js';
import { LINES_ENGINE, undecided } from '../content/story-plan.js';
import { assetUses, usedWords } from '../content/asset-uses.js';
import { isMoving } from '../content/edit-inserts.js';

// The words the Studio list shows while a step of AI Edit is queued or running for a video.
const AI_EDIT_STEP = Object.freeze({ 'takes.transcribe': 'transcribing', 'takes.plan': 'choosing', 'takes.join': 'joining' });

// The laptop recorder's mouse data is kept only when the recording has the main screen's shape (within this share).
const CURSOR_ASPECT_TOLERANCE = 0.03;

/** An asset's meta for lists: without the screen scan (its items, keys and file paths are read through /screen). */
function withoutScreenScan(metaJson) {
  const meta = parseJson(metaJson, null);
  if (!meta?.screen) return metaJson;
  const { screen: _scan, ...rest } = meta;
  return JSON.stringify(rest);
}

const ASSET_KINDS = {
  screenshot: { exts: ['.png', '.jpg', '.jpeg'], max: 15e6 },
  // .webm: recorded by the browser's screen-recorder (remuxed to mp4 on upload).
  screen_recording: { exts: ['.mp4', '.mov', '.webm'], max: 250e6 },
  // .webm/.ogg: recorded in the browser (Studio → Record voice).
  audio_narration: { exts: ['.wav', '.mp3', '.m4a', '.webm', '.ogg'], max: 60e6 },
  music: { exts: ['.wav', '.mp3', '.m4a'], max: 60e6 },
  image: { exts: ['.png', '.jpg', '.jpeg'], max: 15e6 },
  generated_image: { exts: ['.png', '.jpg', '.jpeg'], max: 15e6 },
  // Presenter: your photo, your camera clip, or an AI avatar clip made from your photo.
  presenter_photo: { exts: ['.png', '.jpg', '.jpeg'], max: 25e6 },
  presenter_video: { exts: ['.mp4', '.mov', '.webm'], max: 600e6 },
  // A take for AI Edit (one shot, or several attempts in one file): joined into the camera clip later. 2 GB: a phone's own film of ten
  // minutes and more. The pages say it too (public/v5/features/add/list.model.js, features/record/capture.model.js).
  take_video: { exts: ['.mp4', '.mov', '.webm'], max: 2e9 },
  avatar_video: { exts: ['.mp4', '.mov', '.webm'], max: 600e6 },
  // A clip you generated (e.g. Google Veo in Flow): used as labelled B-roll, never as a demo.
  ai_video: { exts: ['.mp4', '.mov', '.webm'], max: 300e6 },
  // A photo of a real-looking studio, set behind you when the video's background is "studio".
  studio_backdrop: { exts: ['.png', '.jpg', '.jpeg'], max: 25e6 },
  // Your real photo cut out (transparent PNG) for image posts: big on covers, small in every slide header.
  creator_cutout: { exts: ['.png'], max: 25e6 },
  // The person a news post is about, cut out of a freely licensed photo (transparent PNG, with its credit): on a
  // Breaking News cover in place of your photo.
  news_cutout: { exts: ['.png'], max: 25e6 },
};
const CUTOUTS = new Set(['creator_cutout', 'news_cutout']);
const GENERATED = new Set(['generated_image', 'ai_video']);
const LIKENESS = new Set(['presenter_photo', 'presenter_video', 'avatar_video', 'take_video', 'creator_cutout']);

/** "cx,cy,h": where the face is in a cut-out (its centre and forehead-to-chin height, in the picture's pixels). */
function faceBox(value) {
  const n = String(value ?? '').split(',').map(Number);
  // (a face under 20 px tall would be scaled up enormously on a cover)
  if (n.length !== 3 || n.some((x) => !Number.isFinite(x) || x <= 0) || n[2] < 20) throw invalid('face must be "cx,cy,h": where the face is in the cut-out, in pixels (at least 20 px tall)');
  return { cx: n[0], cy: n[1], h: n[2] };
}

/** A cut-out is a PNG with transparency, and the face it names lies inside it. */
function checkCutout(file, face) {
  const b = fs.readFileSync(file);
  if (b.length < 33) throw invalid('The cut-out photo is not a complete PNG');
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  if (b[25] !== 6) throw invalid('A cut-out photo is a PNG with a transparent background (RGBA)');
  if (face.cx >= width || face.cy >= height || face.h > height) throw invalid('The face position lies outside the picture');
}

/** True when what the page believed (PUT .../package) is what a save would cost now; a half belief counts as none for that half. */
function believedRight({ approvalId, waitingPostIds }, { expectedApprovalId = null, expectedWaitingPostIds = [] }) {
  return expectedApprovalId === approvalId && Array.isArray(expectedWaitingPostIds)
    && expectedWaitingPostIds.length === waitingPostIds.length && waitingPostIds.every((p) => expectedWaitingPostIds.includes(p));
}

const decodeTopic = (t) => ({ ...t, breakdown: parseJson(t.score_breakdown_json, {}), demand: parseJson(t.demand_json, {}), evidenceIds: parseJson(t.evidence_ids_json, []) });

/** The stories that are Strong and still open, by the Ideas screen's own rules (in date, on his subjects, the lane worked out on read when
 * none is stored): for the link on Home. What he kept for Later is only known in his browser, so Home takes it off there. */
export function strongIds(db, now = new Date()) {
  const rows = db.all(
    `SELECT id, title, evidence_ids_json, json_extract(demand_json, '$.fit.lane') AS lane FROM topics
      WHERE status = 'candidate' AND score >= ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY score DESC LIMIT 200`,
    STRONG, now.toISOString()
  );
  const laneOf = (t) => {
    if (t.lane) return t.lane;
    const first = parseJson(t.evidence_ids_json, [])[0];
    const publisher = first ? db.get('SELECT publisher FROM evidence WHERE id = ?', first)?.publisher : '';
    return channelFit({ title: t.title, summary: '', publisher: publisher ?? '' }).lane;
  };
  return rows.filter((t) => laneOf(t) !== 'off').map((t) => t.id);
}

export const strongCount = (db, now = new Date()) => strongIds(db, now).length;

/** The phone plays a video by its address: the folders of the laptop's disk in the rows stay on the laptop. */
function withoutDiskPaths(detail) {
  const { dir: _d, video_path: _v, cover_path: _c, srt_path: _s, vtt_path: _t, ass_path: _a, ...render } = detail.render ?? {};
  return { ...detail, render: detail.render ? render : null, exports: detail.exports.map(({ dir_path: _p, ...row }) => row) };
}

function withUrls(detail) {
  const r = detail.render;
  const dataDir = paths.data;
  return {
    ...detail,
    urls: r ? {
      video: filmDeletedAt(r) ? null : mediaUrl(dataDir, r.video_path), cover: mediaUrl(dataDir, r.cover_path), srt: mediaUrl(dataDir, r.srt_path), vtt: mediaUrl(dataDir, r.vtt_path),
      // The Facebook version of a video longer than a Reel (made after the render).
      fb: parseJson(r.timings_json, {}).fbVersion && r.dir && fs.existsSync(path.join(r.dir, FB_FILE)) ? mediaUrl(dataDir, path.join(r.dir, FB_FILE)) : null,
      // Whether the FB cut needs the creator to watch and confirm before publishing.
      fbNeedsReview: (() => { const fv = parseJson(r.timings_json, {}).fbVersion; return Boolean(fv?.needsReview && !fv?.reviewedAt); })(),
      scenes: r.dir && fs.existsSync(r.dir) ? fs.readdirSync(r.dir).filter((f) => /^scene_\d+\.png$/.test(f)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).map((f) => mediaUrl(dataDir, path.join(r.dir, f))) : [],
    } : null,
  };
}

/**
 * Whether saving a transcript for asset `a` should trigger a re-render of the current version.
 * Returns true for a presenter clip (camera/avatar) whose assetId is in the version's package,
 * and also for an audio_narration asset when a current version exists (the narration transcript
 * is part of the render fingerprint — a corrected transcript must produce a new render).
 */
export function transcriptTriggersRender(a, version, newestNarrationId = null) {
  const presenterUses = version != null && parseJson(version.package_json, {})?.presenter?.assetId === a.id;
  // A render uses the newest narration upload only (render.js): a corrected transcript of an older one changes nothing.
  const narrationUses = a.kind === 'audio_narration' && version != null && a.id === newestNarrationId;
  return presenterUses || narrationUses;
}

/** What the Studio Comment → DM card shows: the rule's own fields only (never the viewers it messaged). */
function dmOfferOf(db, id) {
  const r = keywordDmView(db, id).rule;
  return { rule: r ? { offer_link: r.offer_link ?? null, message: r.message, enabled: r.enabled, every_comment: r.every_comment, auto_enabled_at: r.auto_enabled_at ?? null, problem: r.problem ?? null } : null };
}

export function registerContent(router, ctx) {
  const { db, getSettings, secrets, levelsOf } = ctx;

  // ---- sources & research ----
  router.get('/api/sources', (req, res) => ok(res, listSources(db)));
  router.post('/api/sources', async (req, res) => ok(res, createSource(db, await readJson(req)), 201));
  router.put('/api/sources/:id', async (req, res, { id }) => ok(res, updateSource(db, id, await readJson(req))));
  router.del('/api/sources/:id', (req, res, { id }) => ok(res, deleteSource(db, id)));
  router.post('/api/research/run', (req, res) => ok(res, enqueue(db, { type: 'research.run', idempotencyKey: `manual:research:${Date.now()}` })));
  router.get('/api/research/runs', (req, res) => {
    const retryAt = nextTryAt(db); // the newest run failed and the app has its own next try waiting: the screen says when
    ok(res, db.all('SELECT * FROM research_runs ORDER BY started_at DESC LIMIT 20').map((r, i) => ({ ...r, stats: parseJson(r.stats_json, {}), ...(i === 0 && r.status === 'failed' && retryAt ? { retryAt } : {}) })));
  });
  router.get('/api/evidence', (req, res, p, url) => ok(res, listEvidence(db, { status: url.searchParams.get('status') || null, limit: 150 })));
  router.get('/api/evidence/:id', (req, res, { id }) => ok(res, getEvidence(db, id)));
  router.post('/api/evidence', async (req, res) => {
    const ev = await addEvidenceFromUrl(db, await readJson(req));
    const topic = db.get('SELECT id FROM topics WHERE cluster_key = ?', `ev:${ev.id}`);
    if (!topic) {
      const s = getSettings();
      const id = newId('top');
      db.run(
        `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'What changed, and does it matter to me?', 'time_sensitive', 'candidate', ?, ?, 'manual', ?, ?, ?)`,
        id, ev.title, ...(() => { const { pillar, series } = laneToPillar(channelFit({ title: ev.title, publisher: ev.publisher ?? '' }).lane); return [pillar, series]; })(), s.audience.segments.join(', '), JSON.stringify([ev.id]), `ev:${ev.id}`, new Date(Date.now() + s.research.newsMaxAgeDays * 86400_000).toISOString(), nowIso(), nowIso()
      );
      rescoreTopic(db, id, s);
    }
    ok(res, ev, 201);
  });
  router.post('/api/evidence/:id/status', async (req, res, { id }) => {
    const { status, note } = await readJson(req);
    ok(res, setEvidenceStatus(db, id, status, note));
  });

  // ---- topics ----
  router.get('/api/topics/strong', (req, res) => {
    const ids = strongIds(db);
    ok(res, { strong: ids.length, ids });
  });
  router.get('/api/topics', (req, res, p, url) => {
    const status = url.searchParams.get('status') || 'candidate';
    const showAll = url.searchParams.get('all') === '1';
    const rows = db.all('SELECT * FROM topics WHERE status = ? ORDER BY score DESC LIMIT 200', status).map(decodeTopic);
    // The Ideas page lists these: a big story he has now seen may expire as usual from here on.
    markBigStoriesSeen(db, rows.filter((t) => t.status === 'candidate' && t.demand?.bigStory && !t.demand.bigStory.seenAt).map((t) => t.id));
    // C6: compute daily picks (top 10 by pickDaily rules) and annotate each with { rank, why }.
    const now = new Date();
    const withEvidence = rows.map((t) => ({ ...t, idea: t.idea_id ? getIdea(t.idea_id) : null, evidence: t.evidenceIds.slice(0, 6).map((id) => db.get('SELECT id, publisher, title, url, published_at, trust_tier, is_vendor, confidence, status, claims_json FROM evidence WHERE id = ?', id)).filter(Boolean).map((e) => ({ ...e, claims: parseJson(e.claims_json, []) })) }));
    // C6 / Item 2: for topics that have no demand.fit.lane stored (e.g. before first research run,
    // or migrated rows), compute channelFit on read so the list and daily picks are correct immediately.
    const withLane = withEvidence.map((t) => {
      if (t.demand?.fit?.lane) return t;                            // already has a lane — keep as-is
      const publisher = t.evidence?.[0]?.publisher ?? '';
      const { lane } = channelFit({ title: t.title, summary: '', publisher });
      return { ...t, demand: { ...t.demand, fit: { ...(t.demand?.fit ?? {}), lane } } };
    });
    const dailyPicks = pickDaily(withLane, { n: 10, now, maxAgeDays: getSettings().research?.newsMaxAgeDays ?? 7 });
    const dailySet = new Map(dailyPicks.map((t, i) => [t.id, { rank: i + 1, why: whyLine(t, now) }]));
    const annotated = withLane
      .map((t) => ({ ...t, daily: dailySet.get(t.id) ?? null }))
      // Default view: hide off-lane topics. ?all=1 shows them.
      .filter((t) => showAll || (t.demand?.fit?.lane ?? '') !== 'off');
    ok(res, annotated);
  });
  router.post('/api/topics', async (req, res) => {
    const b = await readJson(req);
    const title = String(b.title ?? '').trim();
    if (title.length < 5 || title.length > 120) throw invalid('Topic title must be 5–120 characters');
    const s = getSettings();
    const series = s.series.find((x) => x.id === b.series) ?? s.series[0];
    const id = newId('top');
    db.run(
      `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, label, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'candidate', 'editorial_recommendation', 'manual', ?, ?)`,
      id, title, series.pillar, series.id, String(b.audience ?? s.audience.segments.join(', ')).slice(0, 120), String(b.problem ?? '').slice(0, 200), b.kind === 'time_sensitive' ? 'time_sensitive' : 'evergreen', nowIso(), nowIso()
    );
    rescoreTopic(db, id, s);
    ok(res, decodeTopic(db.get('SELECT * FROM topics WHERE id = ?', id)), 201);
  });
  router.post('/api/topics/:id/dismiss', async (req, res, { id }) => {
    // Body may carry { reason: 'Just PR' } — one of the 5 categorical chips. Never free text.
    const body = (await readJson(req).catch(() => null)) ?? {};
    dismissTopic(db, id, body.reason ?? null);
    ok(res, { dismissed: id });
  });
  router.post('/api/topics/:id/produce', (req, res, { id }) => ok(res, produceFromTopic(db, getSettings(), id), 201));

  // Fact pack (src/research/fact-pack.js): every evidence link loaded with the page reader; facts word for word from
  // the pages that loaded, usable only when two independent sources say them; failed or made-up links with the reason;
  // numbers the sources disagree on. The Ideas card shows it before "Video banao".
  router.get('/api/topics/:id/factpack', async (req, res, { id }) => {
    const pack = await topicFactPack(db, id);
    if (!pack) throw notFound('Topic');
    ok(res, pack);
  });

  // ---- calendar ----
  router.get('/api/calendar', (req, res, p, url) => {
    const s = getSettings();
    const from = url.searchParams.get('from') ?? localDate(new Date(), s.publishing.timezone);
    const to = url.searchParams.get('to') ?? addDaysToDateStr(from, 34);
    ok(res, listCalendar(db, { from, to }));
  });
  router.post('/api/calendar/generate', async (req, res) => {
    const b = await readJson(req);
    ok(res, generateCalendar(db, getSettings(), { startDate: b.startDate ?? null, days: Number(b.days ?? 30), overwrite: Boolean(b.overwrite), skipDates: b.skipDates ?? [], leaveDaysWithPosts: Boolean(b.leaveDaysWithPosts) }));
  });
  router.put('/api/calendar/:id', async (req, res, { id }) => ok(res, updateSlot(db, id, await readJson(req))));
  router.post('/api/calendar/:id/produce', (req, res, { id }) => ok(res, produceFromSlot(db, getSettings(), id), 201));

  // ---- content / studio ----
  router.get('/api/content', (req, res, p, url) => {
    // Each row with its picture, render time and topic (the v2 Videos list shows the real cover): src/web/content-list.js.
    const state = url.searchParams.get('state') || null;
    const rows = listContent(db, { state });
    const items = listExtras(db, state ? rows : withAside(db, rows), paths.data); // what he set aside stays listed, to bring back
    // AI Edit at work on a video right now: its row says "AI Edit: transcribing". One query for the whole list; a
    // running step wins over a queued one.
    const steps = new Map();
    for (const j of db.all("SELECT json_extract(payload_json, '$.contentId') AS id, type, status FROM jobs WHERE type IN ('takes.transcribe', 'takes.plan', 'takes.join') AND status IN ('queued', 'running')")) {
      if (!steps.has(j.id) || j.status === 'running') steps.set(j.id, AI_EDIT_STEP[j.type]);
    }
    ok(res, items.map((c) => (steps.has(c.id) ? { ...c, aie_step: steps.get(c.id) } : c)));
  });
  // Set aside / bring back: his press only; nothing about the videos themselves changes (src/content/set-aside.js).
  router.post('/api/set-aside', async (req, res) => {
    const body = await readJson(req);
    ok(res, setAside(db, body.ids, body.planned, { onlyOld: body.old === true })); // planned: the plan dates his page showed
  });
  router.post('/api/bring-back', async (req, res) => ok(res, bringBack(db, (await readJson(req)).ids)));
  // What leaves this laptop when a take is saved for this video (the Record screen says it before he presses Use this take). Read only.
  router.get('/api/content/:id/record-truth', async (req, res, { id }) => {
    getItem(db, id);
    const truth = recordTruth(db, getSettings(), secrets, { contentId: id, viaPhone: Boolean(req.viaPhone) });
    ok(res, withReader(truth, await nextReaderOf({ db, secrets, getSettings }, id)));
  });
  router.get('/api/content/:id', async (req, res, { id }) => {
    const settings = getSettings();
    // How long the video gets that his takes make, before anything else is read.
    const measuring = clockNow({ db, settings, contentId: id, levelsOf, soon: true });
    const clock = measuring && await measuring;
    const found = contentDetail(db, id);
    const detail = { ...withUrls(found), filmDeleted: filmGone(db, id, found.render), finishedVideo: Boolean(found.version && hasFinishedVideo(db, found.version.id)),
      keepsFinishedReel: Boolean(found.version && finishedReelOf(db, found.version.id)), // also while its copy job waits: no start may replace it
      youtubeRepeat: repeatToSay(db, found) }; // the title or the file is on YouTube already: said before he plans it
    // How long the script runs at your measured pace (before recording: is it the right length?).
    const estimate = detail.version ? scriptEstimate(detail.version.package, settings, measuredPace(db)) : null;
    // Hinglish lines that would sound unfinished when you read them (shown before recording).
    const unfinished = detail.version?.package.language === 'hinglish' ? unfinishedLines(detail.version.package) : [];
    // The one thing to do next, in plain words.
    const jobs = db.all("SELECT type, status FROM jobs WHERE json_extract(payload_json, '$.contentId') = ? AND status IN ('queued', 'running')", id);
    const due = detail.posts.length ? numbersDue(db, settings, new Date(), { postIds: detail.posts.map((p) => p.id) }) : [];
    const recordingNeeded = recordingNeededFor(db, settings, id, detail.version);
    const planWait = !recordingNeeded && detail.version && planHeldFor(db, settings, id, detail.version.package);
    // Lines the AI Edit plan found in no take and he has not decided on: the next step says so (story-plan.js undecided).
    const plan = detail.version?.package?.takePlan;
    const aiEditWaitingCount = plan?.engine === LINES_ENGINE ? undecided(plan).length : 0;
    const approval = detail.approvals.find(a => a.decision === 'approved' && !a.revoked_at && a.version_id === detail.item.current_version_id && a.render_id === detail.render?.id);
    const acknowledged = approval?.acknowledged ?? [];
    const overrides = approval?.overrides ?? [];
    const reviewRequired = Boolean(detail.item.approved_version_id && (!detail.qc || !approval || detail.qc.render_id !== detail.render?.id || !qcCleared(detail.qc, { acknowledged, overrides }).ok));
    // Ids of the current QC's failing checks that he can override with a named reason.
    const qcOverridable = detail.qc
      ? detail.qc.checks.filter((c) => c.status === 'fail' && isTasteCheck(c)).map((c) => c.id)
      : [];
    // How many past approvals (for this item) overrode each overridable id — shown in the UI as
    // "You overrode this N times before" so a frequently overridden rule can be loosened later.
    const overrideCounts = {};
    if (qcOverridable.length) {
      for (const a of detail.approvals) {
        for (const o of (a.overrides ?? [])) {
          if (qcOverridable.includes(o.id)) overrideCounts[o.id] = (overrideCounts[o.id] ?? 0) + 1;
        }
      }
    }
    const context = { item: detail.item, version: detail.version, render: detail.render, qc: detail.qc, jobs, posts: detail.posts, due, estimate, mode: settings.publishing.mode, recordingNeeded, aiEditWaitingCount, planHeld: Boolean(planWait), accounts: Object.fromEntries(detail.item.targetPlatforms.map(p => [p, getAccount(db, p)])), ops: getOps(db), worker: ctx.worker?.status(), enabledPlatforms: settings.publishing.platforms, reviewRequired };
    const next = nextStep(context);
    const workflow = productionWorkflow(context);
    // Screens of the latest render still waiting for your privacy tick (ticked here, on the video).
    const privacyPending = (detail.render?.assets ?? []).filter((a) => ['screenshot', 'screen_recording', 'page_still'].includes(a.kind) && a.assetId)
      .map((a) => db.get('SELECT id, original_name, path, sha256, privacy_checked FROM assets WHERE id = ?', a.assetId)).filter((a) => a && !lookedAt(db, a))
      .map((a) => ({ id: a.id, name: a.original_name, url: mediaUrl(paths.data, a.path) }));
    // His one tick: the failing checks it may accept (with their findings) and the hard ones it may not, bound to this
    // render; the tick his approval holds, or the one a change made stale (src/qc/override.js).
    // privacy.media (owner_review): the flagged screens as evidence (where each plays, what the scan found, a picture for a
    // still) for his own confirmation, one box per screen, bound to this render and finding; screens = his confirmation's state.
    const here = { versionId: detail.version?.id, renderId: detail.render?.id, qc: detail.qc };
    const screenFail = detail.qc?.checks.find((c) => c.id === PRIVACY_CHECK && c.status === 'fail');
    // A flagged screen that cannot be shown (no asset id, no name) cannot be confirmed: no boxes, the check stays a plain blocker.
    const screens = screenFail && detail.render ? privacyGroups(db, detail.render, detail.version.package) : [];
    const privacy = screens.length && !screens.some((g) => g.unusable) ? {
      finding: findingOf(screenFail),
      groups: screens.map(({ path: file, ...g }) => ({ ...g, url: file && g.kind !== 'screen recording' ? mediaUrl(paths.data, file) : null })),
    } : null;
    const qcAccept = detail.qc ? { ...acceptView(detail.qc), versionId: detail.version.id, ...tickState(detail.approvals, here), privacy, screens: privacyState(detail.approvals, here) } : null;
    // The report still stops on screens he has since ticked (in another video): check it again, once per report.
    if (screenFail && !screens.length && detail.item.state === 'review_required') enqueue(db, { type: 'content.qc', payload: { contentId: id }, idempotencyKey: `qc:looked:${detail.qc.id}`, maxAttempts: 2 });
    // What the Check screen shows first, and which warnings it folds into one line (src/qc/usual.js).
    const qcFold = detail.qc ? foldOf(detail.qc.checks, usualFindings(db, id)) : null;
    ok(res, { ...(req.viaPhone ? withoutDiskPaths(detail) : detail), estimate, unfinished, next, working: isWorking(db, id), workflow, recordingNeeded, reviewRequired, qcOverridable, overrideCounts, qcAccept, qcFold, privacyPending, sourceChecks: sourceChecks(db, detail.version?.package), dmOffer: dmOfferOf(db, id), making: makingOf(db, settings, id, { clock }), editWaits: waitingEdit(db, id), news: versionNews(db, id, detail.version), noWords: isRecordingOrigin(detail.version?.package) ? filesMissing(db, [id]).get(id) ?? null : null });
  });
  // The + keeps idx_jobs_created (v39) out: walking it to find one video's jobs is slower than reading the table (30 ms, not 15).
  router.get('/api/content/:id/jobs', (req, res, { id }) => ok(res, db.all(
    `SELECT j.id, j.type, j.status, j.attempts, j.max_attempts, j.last_error, j.created_at, j.updated_at,
       (SELECT message FROM job_events e WHERE e.job_id = j.id ORDER BY e.id DESC LIMIT 1) AS last_event
     FROM jobs j WHERE json_extract(j.payload_json, '$.contentId') = ? ORDER BY +j.created_at DESC LIMIT 12`, id)));
  router.get('/api/content/:id/versions/:vid',(req, res, { id, vid }) => {
    const v = db.get('SELECT * FROM content_versions WHERE id = ? AND content_id = ?', vid, id);
    if (!v) throw notFound('Version');
    ok(res, { ...v, package: JSON.parse(v.package_json) });
  });
  router.put('/api/content/:id/package', async (req, res, { id }) => {
    const b = await readJson(req, 1_000_000);
    // Optional (the v5 Post screen sends it; v2 callers do not): the version the edit was made on. Another version saved
    // meanwhile = this package was built from an old copy and would overwrite the newer words, so it is refused.
    if (b.expectedVersionId != null && getItem(db, id).current_version_id !== String(b.expectedVersionId)) {
      // Its own code: addVersion's 409s (a post uploading, an unreadable version) mean something else and keep 'conflict'.
      throw new AppError('version_stale', 'This video changed since you opened it. Reload to see the latest version.', { status: 409 });
    }
    // Optional too: the OK and the waiting posts the page believed in. A new version takes the OK back and cancels those posts, so
    // a page that does not know about them (approved or set up on the phone meanwhile) reads the video again and asks him first.
    if ((b.expectedApprovalId !== undefined || b.expectedWaitingPostIds !== undefined) && !believedRight(editCost(db, id), b)) {
      throw new AppError('approval_changed', 'The OK or the waiting posts of this video changed since you opened it. Nothing was saved.', { status: 409 });
    }
    const settings = getSettings();
    const { version: v, keepsReel } = saveOwnerEdit(db, id, b.package, String(b.note ?? 'Edited in the studio').slice(0, 200));
    // Still waiting for your recording: keep the new script, render when the recording arrives (a finished reel waits for nothing: its job is queued).
    const wait = keepsReel ? null : holdIfWaiting(db, settings, id);
    if (!wait && !keepsReel) enqueue(db, { type: 'content.render', payload: { contentId: id, chain: true }, idempotencyKey: `render:${v.id}`, maxAttempts: 2 });
    ok(res, { versionId: v.id, versionNo: v.version_no, waitingFor: wait });
  });
  // He read the page: the source the re-check flagged still says what the video cites (Sources & claims tab).
  router.post('/api/content/:id/sources/:sid/confirm', async (req, res, { id, sid }) => {
    const { expectedVersionId } = await readJson(req);
    ok(res, confirmSource(db, id, sid, { expectedVersionId }));
  });
  router.post('/api/content/:id/regenerate', async (req, res, { id }) => {
    const b = await readJson(req);
    ok(res, regenerate(db, id, b.stage, { instructions: b.instructions ? String(b.instructions).slice(0, 600) : null }));
  });
  // The button on Check: the finished video of the version he has now, from whatever step is missing (make-video.js). No draft needed.
  router.post('/api/content/:id/make-video', (req, res, { id }) => ok(res, makeVideo(db, getSettings(), id)));
  // His note or reason goes into the feedback ledger at once (src/learning/ledger.js); a failure there never
  // undoes his approval or rejection.
  const keepWords = () => {
    try {
      syncLedger(db);
    } catch (err) {
      ctx.log?.warn?.(`feedback ledger not updated: ${String(err?.message ?? err).slice(0, 160)}`);
    }
  };
  router.post('/api/content/:id/approve', async (req, res, { id }) => {
    const b = await readJson(req);
    // Typed overrides (older clients) are [{id, reason, finding?}] with an optional renderId: at most one per check a reason
    // may name (TYPED_OVERRIDABLE in src/qc/override.js; approve() refuses more), held to the render and findings they name.
    // Override reasons are his private feedback and must never reach any AI, the learning ledger, cloud bundles or
    // Telegram: they are stored in overrides_json and read back only by the gates (export.js, publisher.js), this file
    // and src/qc/override.js. See src/qc/check-classes.js for which checks may be accepted at all.
    const rawOverrides = Array.isArray(b.overrides) ? b.overrides : [];
    // accept: his one tick on the video page ({ renderId, checks: [{ id, finding }] }); privacy: his screen confirmation
    // ({ renderId, finding, groups: [screen keys] }). Both are checked in approve() on the same path as the reasons. This
    // route is the only way in: a browser with his laptop session or his paired phone, the Origin and the CSRF token
    // (createGuard). The paired phone may approve, so it may tick and confirm; the device is recorded.
    // Ticking a check about how the video looks and sounds must name the render and the quality report he looked at,
    // otherwise a re-render between the tick and the click would be approved without a look (409 only fires when sent).
    const ackIds = Array.isArray(b.acknowledged) ? b.acknowledged : [];
    if (ackIds.some((x) => CREATOR_ONLY_CHECK_IDS.includes(x)) && (typeof b.renderId !== 'string' || !b.renderId || typeof b.qcId !== 'string' || !b.qcId)) {
      throw invalid('Review must name the render and quality report you checked');
    }
    const approval = await approve(db, id, { versionId: b.versionId, acknowledged: ackIds, overrides: rawOverrides, renderId: b.renderId, qcId: b.qcId, accept: b.accept ?? null, privacy: b.privacy ?? null, timeZone: getSettings().publishing.timezone, reviewer: 'owner', device: req.viaPhone ? 'phone' : 'laptop', note: b.note ? String(b.note).slice(0, 500) : null, minutesSpent: b.minutesSpent, withoutEdits: b.withoutEdits ?? null });
    // Standing decisions: the owner chose not to be asked again for this voice / standard AI label.
    const remember = Array.isArray(b.remember) ? b.remember : [];
    if (remember.length) {
      const s = getSettings();
      const render = db.get('SELECT assets_json FROM renders WHERE id = ?', approval.render_id);
      const voice = parseJson(render?.assets_json, []).find((a) => a.kind === 'tts_voice')?.name;
      const review = {
        acceptedVoices: remember.includes('assets.voice') && voice ? [...new Set([...s.review.acceptedVoices, voice])].slice(-20) : s.review.acceptedVoices,
        acceptStandardAiDisclosure: s.review.acceptStandardAiDisclosure || remember.includes('disclosure.ai'),
      };
      updateSettings(db, { review }, 'owner');
    }
    keepWords();
    ok(res, approval);
  });
  router.post('/api/content/:id/reject', async (req, res, { id }) => {
    const done = reject(db, id, { reason: (await readJson(req)).reason });
    keepWords();
    ok(res, done);
  });
  router.post('/api/content/:id/cancel', (req, res, { id }) => {
    // cancelItem does what reject does: revokes the approval, clears approved_version_id, cancels
    // not-yet-published posts and their queued jobs — all in one transaction. Posts already on a
    // platform come back as alreadyOnPlatforms: the page tells him where to remove it by hand.
    const { alreadyOnPlatforms } = cancelItem(db, id, req.viaPhone ? 'phone' : 'owner');
    db.run("UPDATE calendar_slots SET content_id = NULL, status = 'planned' WHERE content_id = ?", id);
    ok(res, { ...getItem(db, id), alreadyOnPlatforms });
  });
  router.post('/api/content/:id/reschedule', async (req, res, { id }) => {
    const b = await readJson(req);
    const s = getSettings();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '') || !/^\d{2}:\d{2}$/.test(b.time ?? '')) throw invalid('Give a date (YYYY-MM-DD) and time (HH:MM)');
    const at = zonedTimeToUtc(b.date, b.time, s.publishing.timezone).toISOString();
    ok(res, reschedule(db, s, id, at));
  });
  router.post('/api/content/:id/export', async (req, res, { id }) => {
    const { expectedApprovalId } = (await readJson(req, 1_000)) ?? {};
    const r = await exportPackage({ db, settings: getSettings(), contentId: id, ...(typeof expectedApprovalId === 'string' ? { expectedApprovalId } : {}) });
    ok(res, { ...r, videoUrl: mediaUrl(paths.data, path.join(r.dir, 'video.mp4')) });
  });

  // Script quality: read-only advisory report for the current version's package.
  // Used by the Videos page to show "AI jaisa lag raha hai" warnings before recording.
  router.get('/api/content/:id/script-quality', (req, res, { id }) => {
    const item = getItem(db, id);
    const ver = item.current_version_id
      ? db.get('SELECT package_json FROM content_versions WHERE id = ? AND content_id = ?', item.current_version_id, id)
      : null;
    if (!ver) return ok(res, { score: 1, warnings: [] });
    const pkg = JSON.parse(ver.package_json);
    ok(res, checkScriptQuality(pkg, { hinglish: item.language === 'hinglish' }));
  });

  // Hook gate: read-only advisory verdicts for the current version's package.
  // Three Hinglish questions run at the Script stage before recording (warn only).
  router.get('/api/content/:id/hookcheck', (req, res, { id }) => {
    const item = getItem(db, id);
    const ver = item.current_version_id
      ? db.get('SELECT package_json FROM content_versions WHERE id = ? AND content_id = ?', item.current_version_id, id)
      : null;
    if (!ver) return ok(res, { verdicts: [] });
    const pkg = JSON.parse(ver.package_json);
    const settings = getSettings();
    ok(res, { verdicts: scriptHookVerdicts(pkg, settings, measuredPace(db)?.wordsPerSecond) });
  });

  // Shot sheet: printable recording guide from the current package (hook → scenes → CTA).
  router.get('/api/content/:id/shotsheet', (req, res, { id }) => {
    const item = getItem(db, id);
    const ver = item.current_version_id
      ? db.get('SELECT package_json FROM content_versions WHERE id = ? AND content_id = ?', item.current_version_id, id)
      : null;
    if (!ver) return ok(res, { sheet: null });
    const pkg = JSON.parse(ver.package_json);
    ok(res, { sheet: buildShotSheet(pkg) });
  });

  // ---- assets ----
  /** A file's row for the page that asked: the phone does not get its place on the laptop's disk (it uses `url`). */
  const forPage = (req, { path: disk, ...row }) => (req.viaPhone ? row : { ...row, path: disk });
  router.get('/api/assets', (req, res, p, url) => {
    const contentId = url.searchParams.get('content_id');
    const rows = contentId ? db.all('SELECT * FROM assets WHERE content_id = ? OR content_id IS NULL ORDER BY created_at DESC', contentId) : db.all('SELECT * FROM assets ORDER BY created_at DESC LIMIT 200');
    ok(res, rows.map((a) => forPage(req, { ...a, meta_json: withoutScreenScan(a.meta_json), url: mediaUrl(paths.data, a.path), platforms: parseJson(a.platforms_allowed_json, []) })));
  });
  router.post('/api/assets', async (req, res, p, url) => {
    const q = Object.fromEntries(url.searchParams);
    const kind = ASSET_KINDS[q.kind];
    if (!kind) throw invalid('Unknown asset kind');
    if (!['owned', 'licensed', 'cc', 'ofl'].includes(q.usage_rights)) throw invalid('Record the usage rights: owned, licensed, cc or ofl');
    const name = safeFilename(q.filename ?? 'upload');
    const ext = path.extname(name).toLowerCase();
    if (!kind.exts.includes(ext)) throw invalid(`Allowed file types: ${kind.exts.join(', ')}`);
    if (q.kind === 'audio_narration' && q.voice_consent !== '1') throw invalid('Confirm that the narration is your own voice or that you have the speaker\'s consent');
    if (LIKENESS.has(q.kind) && q.voice_consent !== '1') throw invalid('Confirm that this is you (or that the person shown has given written consent)');
    if (q.kind === 'ai_video' && q.rules_ok !== '1') throw invalid('Confirm the AI clip shows no real or famous people, no logos or brands, and no real app screens');
    if (q.content_id && !db.get('SELECT 1 FROM content_items WHERE id = ?', q.content_id)) throw notFound('Content item'); // taken back: not "a setting changed"
    const readerTold = readerSaid(q.reader);
    const { key: truthKey, shown } = pageKey(q.truth_key);
    // Who he was told reads the words, against what the page showed and what is true at this moment (words-reader.js uploadYes).
    const readerNow = async () => {
      if (q.kind !== 'take_video' || !q.content_id || !readerTold) return () => 'keep';
      const shownNow = async (now, id) => readerShown(recordTruth(db, now.getSettings(), secrets, { contentId: id, viaPhone: Boolean(req.viaPhone) }), await nextReaderOf(now, id));
      const may = await readerNowOf({ db, secrets, getSettings }, shownNow, q.content_id);
      return () => uploadYes(readerTold, shown, may, getSettings());
    };
    // The Record page sends the key of what it told him leaves the laptop. If a setting changed since (another tab), nothing is stored: he reads the new note and presses again.
    const toldFirst = await readerNow();
    if (toldFirst() === 'changed' || uploadPromise(db, getSettings(), secrets, { kind: q.kind, contentId: q.content_id, viaPhone: Boolean(req.viaPhone), truthKey }).broken) {
      throw new AppError('record_changed', 'What happens to this take has changed since the page was opened.', { status: 409, hint: 'Read the new note under the take, then press Use this take again.' });
    }
    // Scene markers (seconds from the start): set while recording, or where each point starts in an avatar clip.
    const markers = ['audio_narration', 'presenter_video', 'avatar_video'].includes(q.kind) && q.markers ? String(q.markers).split(',').map(Number) : null;
    if (markers && (markers.length > 20 || markers.some((m, i) => !Number.isFinite(m) || m <= 0 || m > 3600 || (i && m <= markers[i - 1])))) throw invalid('Scene markers must be increasing seconds');
    // Where your face centre is in a clip recorded with the on-screen guide (0 = top, 1 = bottom).
    const focusY = ['presenter_video', 'avatar_video'].includes(q.kind) && q.focus_y !== undefined && q.focus_y !== '' ? Number(q.focus_y) : null;
    // Camera clips: the room as recorded or the studio background (this video's choice).
    const clipKind = ['presenter_video', 'avatar_video'].includes(q.kind);
    const background = clipKind && q.background ? String(q.background) : null;
    const studioGrade = clipKind && q.studio_grade ? String(q.studio_grade) : null;
    if (studioGrade !== null && !STUDIO_GRADE_NAMES.includes(studioGrade)) throw invalid(`studio_grade must be one of: ${STUDIO_GRADE_NAMES.join(', ')}`);
    if (background !== null && !['original', 'studio'].includes(background)) throw invalid('background must be original or studio');
    if (focusY !== null && !(focusY >= 0 && focusY <= 1)) throw invalid('focus_y must be a number from 0 to 1');
    if (q.kind === 'news_cutout' && (!String(q.attribution ?? '').trim() || !['cc', 'licensed'].includes(q.usage_rights))) {
      throw invalid('A news photo cut-out needs its credit (attribution: who took it and the licence) and usage rights cc or licensed');
    }
    const face = CUTOUTS.has(q.kind) ? faceBox(q.face) : null;
    const id = newId('ast');
    const file = partPath(id, ext);
    const converted = q.kind === 'screen_recording' && (ext === '.webm' || q.via === 'recorder');
    await streamToFile(req, file, kind.max, { copies: converted ? 2 : 1, ...(q.kind === 'take_video' ? { spare: MIN_FREE_BYTES } : {}) });
    const type = sniff(file);
    const okType = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.mp4': 'mp4', '.mov': 'mp4', '.wav': 'wav', '.mp3': 'mp3', '.m4a': 'mp4', '.webm': 'webm', '.ogg': 'ogg' }[ext];
    if (type !== okType) {
      fs.rmSync(file, { force: true });
      throw invalid('The file content does not match its extension');
    }
    if (face) {
      try {
        checkCutout(file, face);
      } catch (err) {
        fs.rmSync(file, { force: true });
        throw err;
      }
    }
    // A screen recording made in the browser (the laptop recorder, or any .webm) has no proper duration and may be
    // VP8/VP9, which an mp4 cannot hold: it becomes a plain H.264 mp4 here, so every later step can read and seek it.
    // No sound (a screen recording's sound is never used), and an encoder setting that keeps a long recording small.
    let savedFile = file;
    if (converted) {
      const converting = partPath(`${id}.converting`, '.mp4');
      try {
        await ffmpegRun(['-i', file, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', converting], { timeoutMs: 30 * 60_000 });
        fs.rmSync(file, { force: true });
      } catch {
        fs.rmSync(file, { force: true });
        fs.rmSync(converting, { force: true });
        throw invalid('The screen recording could not be converted to mp4');
      }
      savedFile = converting;
    }
    let probeInfo = null;
    if (['screen_recording', 'audio_narration', 'music', 'presenter_video', 'avatar_video', 'take_video', 'ai_video'].includes(q.kind)) {
      try {
        probeInfo = await probe(savedFile);
      } catch {
        fs.rmSync(savedFile, { force: true });
        throw invalid('FFmpeg could not read this media file');
      }
      if (['screen_recording', 'ai_video'].includes(q.kind) && !probeInfo.streams?.some((s) => s.codec_type === 'video')) {
        fs.rmSync(savedFile, { force: true });
        throw invalid('This file has only sound, no picture. Choose a video file.');
      }
      // Browser recordings (webm) often carry no duration; the render re-checks markers then.
      const seconds = Number(probeInfo?.format?.duration);
      if (markers && Number.isFinite(seconds) && markers.at(-1) >= seconds) {
        fs.rmSync(savedFile, { force: true });
        throw invalid('Scene markers must fall inside the recording');
      }
    }
    const platforms = q.kind === 'music' ? String(q.platforms ?? '').split(',').filter((x) => ['youtube', 'instagram'].includes(x)) : ['youtube', 'instagram'];
    const sha256 = await sha256File(savedFile);
    const toldNow = await readerNow(); // again: the file took its time. From here on nothing waits.
    // Taken back while its first file was still being checked (DELETE /api/recordings/:id): the file goes with the video.
    if (q.content_id && !db.get('SELECT 1 FROM content_items WHERE id = ?', q.content_id)) {
      fs.rmSync(savedFile, { force: true });
      throw notFound('Content item');
    }
    const checked = savedFile;
    savedFile = path.join(paths.uploads, `${id}${path.extname(checked)}`);
    renameHeld(checked, savedFile);
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      id, q.kind, savedFile, name, sha256, GENERATED.has(q.kind) ? 'generated' : 'user_upload', String(q.license ?? '').slice(0, 200), String(q.attribution ?? '').slice(0, 200), q.usage_rights,
      String(q.rights_note ?? '').slice(0, 300), JSON.stringify(platforms), q.voice_consent === '1' ? 1 : 0, GENERATED.has(q.kind) || q.illustrative === '1' ? 1 : 0, q.content_id || null, nowIso()
    );
    // [slice3-relink] Store duration so the relink verify can check duration tolerance
    // even when the original file is no longer on disk at relink time.
    const probedSeconds = probeInfo ? Number(probeInfo.format?.duration) : null;
    if (markers) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ markers, ...(Number.isFinite(probedSeconds) && probedSeconds > 0 ? { durationS: probedSeconds } : {}) }), id);
    else if (Number.isFinite(probedSeconds) && probedSeconds > 0) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ durationS: probedSeconds }), id);
    // A voice recorded in the app says which script it was read from; the server alone decides if that version is the current one.
    const stamp = q.kind === 'audio_narration' ? readStamp(db, q.content_id || null, q.read_version) : { meta: {} };
    if (Object.keys(stamp.meta).length) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', id)?.meta_json, {}), ...stamp.meta }), id);
    // A cut-out made from an AI-generated or AI-edited photo (ai_made=1) is labelled "AI photo" wherever it is shown big.
    // Read-merge-write so durationS (set above) survives the face UPDATE.
    if (face) {
      const aiMade = q.ai_made === '1';
      const existingForFace = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', id)?.meta_json, {});
      db.run('UPDATE assets SET meta_json = ?, origin = ?, illustrative = ? WHERE id = ?', JSON.stringify({ ...existingForFace, face, aiMade }), aiMade ? 'generated' : 'user_upload', aiMade ? 1 : 0, id);
    }
    // Read-merge-write so durationS survives the generator UPDATE.
    if (q.kind === 'ai_video') {
      const existingForGen = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', id)?.meta_json, {});
      db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...existingForGen, generator: String(q.generator ?? 'Google Veo 3.1').replace(/[^\w .()+-]/g, '').slice(0, 60) }), id);
    }
    // An avatar clip that speaks with your cloned voice (your AI twin): disclosed as a synthetic voice.
    // Read-merge-write so durationS survives the clone-voice UPDATE.
    if (q.kind === 'avatar_video' && q.voice === 'clone') {
      const existingForClone = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', id)?.meta_json, {});
      db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...existingForClone, ...(markers ? { markers } : {}), voice: 'clone' }), id);
    }
    // Screen recording with cursor track: stop the sampler and merge position data into meta_json.screen.cursor.
    // Only a whole screen of the same shape as the PC's main screen gets it: a window, or another monitor, cannot be
    // matched to the mouse's screen position, and a wrong zoom is worse than none.
    if (q.kind === 'screen_recording' && q.track) {
      const trackResult = stopCursorTrack(q.track);
      const recStart = Number(q.rec_start);
      const video = probeInfo?.streams?.find((s) => s.codec_type === 'video');
      const sameShape = video?.width && video?.height && trackResult?.bounds.w > 0 && trackResult.bounds.h > 0
        && Math.abs((video.width / video.height) / (trackResult.bounds.w / trackResult.bounds.h) - 1) <= CURSOR_ASPECT_TOLERANCE;
      if (q.surface === 'monitor' && sameShape && Number.isFinite(recStart)) {
        const probed = Number(probeInfo?.format?.duration);
        const events = cursorEvents(trackResult, { recStart, duration: Number.isFinite(probed) && probed > 0 ? probed : 60 });
        const existing = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', id)?.meta_json, {});
        const merged = { ...existing, screen: { ...existing.screen, cursor: { w: video.width, h: video.height, path: events.path, clicks: events.clicks } } };
        db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify(merged), id);
      }
    }
    // Scanned in the background right away (private details, loading, a filmed screen): the render that uses it later
    // finds the work done (docs/SCREEN-TUTORIAL.md).
    if (q.kind === 'screen_recording') enqueue(db, { type: 'screen.analyze', payload: { assetId: id }, idempotencyKey: `screen:${id}`, allowRepeat: true, maxAttempts: 2 });
    // Who he was told reads the words is kept with the take, as the promise below is (words-reader.js); a page that said nothing told him nothing.
    const told = toldNow();
    if (q.kind === 'take_video' && q.content_id && readerTold && told === 'keep') keepReader(db, q.content_id, readerTold, [id]);
    // A camera clip from the Studio's recorder goes through AI Edit by itself when it can (never from the phone: that
    // sends his recording to Kaggle); any other recording uploaded for a video is used straight away (new version + render).
    const settings = getSettings();
    // A slow upload can outlive a setting: asked again now that the file is stored, with the same reading the work below uses. A broken promise keeps the take and starts nothing.
    const promised = uploadPromise(db, settings, secrets, { kind: q.kind, contentId: q.content_id, viaPhone: Boolean(req.viaPhone), truthKey });
    // The promise lives with the take (the key he was shown, else the server's own of this moment): every later step that sends or renders reads it from here.
    const promise = promised.promise ?? promised.now;
    if (promise !== null) storePromise(db, id, promise);
    const saved = db.get('SELECT * FROM assets WHERE id = ?', id);
    if (promised.broken || told === 'changed') {
      keepWithoutSending(db, saved.content_id, q.kind);
      return ok(res, forPage(req, { ...saved, promiseBroken: true }), 201);
    }
    const viaRecorder = q.kind === 'presenter_video' && q.via === 'recorder' && !req.viaPhone && routesThroughAiEdit(settings, secrets);
    // For a finished reel it is only kept: used, it would replace the video with an app render.
    const notApplied = notAppliedNote(db, saved);
    const applied = notApplied ? null : (viaRecorder ? routeRecording(db, settings, saved, { focusY, background, studioGrade }) : null) ?? onAssetUploaded(db, settings, saved, { focusY, background, studioGrade, renderLimits: promise !== null ? limitsOf(q.kind, [promise]) : null });
    // Takes he adds for a video on the laptop: AI Edit transcribes, chooses and joins them by itself (from the phone
    // they wait for the laptop, as a Studio recording does).
    const take = { kind: q.kind, contentId: saved.content_id, viaPhone: req.viaPhone };
    const chain = !notApplied && takeUploadStartsChain(db, settings, secrets, take) ? queueUploadChain(db, saved.content_id, { takeId: saved.id }) : null;
    // A video started from his recording (P1C) whose chain does not start says what to do, here and on the video.
    const waits = chain || notApplied ? null : noteRecordingNotStarted(db, settings, secrets, take);
    ok(res, forPage(req, { ...saved, applied, ...(notApplied ? { notApplied } : {}), ...(stamp.note ? { narrationNote: stamp.note } : {}), ...(chain ? { aiEditStarts: chain.run_after } : {}), ...(waits ? { aiEditWaits: waits } : {}) }), 201);
  }, { raw: true });
  router.post('/api/assets/:id/privacy-checked', (req, res, { id }) => {
    if (!db.get('SELECT id FROM assets WHERE id = ?', id)) throw notFound('Asset');
    db.run('UPDATE assets SET privacy_checked = 1 WHERE id = ?', id);
    db.audit('owner', 'asset.privacy_checked', id);
    // The videos in review that show this file are checked again (the block clears without a new render).
    ok(res, forPage(req, { ...db.get('SELECT * FROM assets WHERE id = ?', id), rechecking: qcAfterPrivacyTick(db, id) }));
  });
  // A transcript of a recording (word times on its own clock, e.g. from a larger Whisper model,
  // romanised): the render times scenes and captions from it. The video using it renders again.
  router.post('/api/assets/:id/transcript', async (req, res, { id }) => {
    const a = db.get('SELECT * FROM assets WHERE id = ?', id);
    if (!a) throw notFound('Asset');
    if (!['presenter_video', 'avatar_video', 'audio_narration'].includes(a.kind)) throw invalid('A transcript belongs to a camera clip, an avatar clip or a voice recording');
    const duration = Number((await probe(a.path)).format?.duration);
    const transcript = parseTranscript(await readJson(req, 512 * 1024), { duration: Number.isFinite(duration) ? duration : Infinity });
    db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...parseJson(a.meta_json, {}), transcript }), id);
    db.audit('owner', 'asset.transcript', id, { words: transcript.words.length, source: transcript.source });
    const item = a.content_id ? getItem(db, a.content_id) : null;
    const version = item?.current_version_id ? db.get('SELECT id, package_json FROM content_versions WHERE id = ?', item.current_version_id) : null;
    const newestNarration = a.content_id ? db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' ORDER BY created_at DESC LIMIT 1", a.content_id)?.id : null;
    const uses = transcriptTriggersRender(a, version, newestNarration) && !planHeldFor(db, getSettings(), a.content_id, JSON.parse(version.package_json));
    const job = uses
      ? enqueue(db, { type: 'content.render', payload: { contentId: a.content_id, chain: true }, idempotencyKey: `render:${version.id}:transcript:${sha256(JSON.stringify(transcript.words)).slice(0, 16)}`, maxAttempts: 2 })
      : null;
    ok(res, { assetId: id, words: transcript.words.length, rendering: Boolean(job) });
  });
  router.del('/api/assets/:id', (req, res, { id }) => {
    const a = db.get('SELECT * FROM assets WHERE id = ?', id);
    if (!a) throw notFound('Asset');
    const used = db.all('SELECT package_json FROM content_versions').some((v) => v.package_json.includes(id));
    if (used) throw invalid('This asset is used in a content version and is kept for the audit trail');
    // A picture post, unsaved Edit work and Settings keep a file by its id too: deleting it there would break them.
    // A saved clip of a video ('made') can still be removed by who asks for it, as before; Your files does not offer it.
    const elsewhere = assetUses(db, [id]).get(id).filter((use) => use.type !== 'made');
    if (elsewhere.length) throw invalid(`This file is used in ${usedWords(elsewhere)}, so it is kept`);
    // Only a file inside the app's uploads is removed (a stored path is not trusted on its own).
    if (insideDir(paths.uploads, a.path)) fs.rmSync(a.path, { force: true });
    // A saved 3D shot's own sound (<id>.stem.wav and its receipt) sits beside it and goes with it.
    if (a.kind === 'ai_video' && insideDir(paths.uploads, a.path)) for (const name of [`${a.id}.stem.wav`, `${a.id}.sfx-receipt.json`]) fs.rmSync(path.join(path.dirname(a.path), name), { force: true });
    // A take's stills for the Takes tab go with it, and those of a clip for the Edit screen.
    const stills = a.kind === 'take_video' || isMoving(a.kind) ? takeFramesDir(a.id) : null;
    if (stills) fs.rmSync(stills, { recursive: true, force: true });
    // ...and its light copy for the Edit screen.
    if (a.kind === 'take_video') removeProxy(a.id);
    // A screen recording's blurred/steadied copies go with it.
    if (a.kind === 'screen_recording') removeScreenDerivatives(a);
    db.run('DELETE FROM assets WHERE id = ?', id);
    ok(res, { deleted: id });
  });
}
