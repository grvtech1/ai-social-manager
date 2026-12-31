// R4-V2 P4-B3: the status model. The one place that turns v1 data (content rows, posts, jobs, the overview) into stages, counts and
// problems. Every number on Today, the Videos list, the strip and the shell badge comes from snapshot(): nobody counts on their own
// (plan X5, X6). Pure and immutable: no DOM, no network, no clock except where `now` is a parameter. API: R4-P4-DATA-CORE-API.md.
import { plainError } from '../../js/plain-errors.js';

export const STAGES = Object.freeze(['idea', 'writing', 'record', 'editing', 'review', 'ready', 'scheduled', 'publishing', 'live', 'learned']);
export const FRAMES = Object.freeze([
  ['idea', 'Idea'], ['writing', 'Writing'], ['record', 'Record'], ['editing', 'Editing'],
  ['review', 'Review'], ['ready', 'Ready'], ['scheduled', 'Scheduled'], ['live', 'Live'],
].map(([key, label]) => Object.freeze({ key, label })));
export const YOU_STAGES = Object.freeze(['record', 'review', 'ready']);

// publishing reads as "going out" (Scheduled); learned is still a Live video: each video is in exactly one of the 8 frames
const FRAME_OF_STAGE = Object.freeze({ idea: 'idea', writing: 'writing', record: 'record', editing: 'editing', review: 'review', ready: 'ready', scheduled: 'scheduled', publishing: 'scheduled', live: 'live', learned: 'live' });
const BASE_STAGE = Object.freeze({ idea: 'idea', researched: 'idea', expired: 'idea', scripted: 'record', rejected: 'record', rendered: 'review', review_required: 'review', approved: 'ready', scheduled: 'scheduled', uploading: 'publishing' });
const BEFORE_APPROVAL = new Set(['idea', 'researched', 'scripted', 'rendered', 'review_required']);
const MAKING_STATES = new Set(['scripted', 'rendered', 'review_required']);
const ACTIVE_JOB = new Set(['queued', 'running', 'paused']);
const MAKING_JOB = /^(?:content\.(?:render|qc|preview|storyboard|scene|edit_chat|stock_autopick)|takes\.(?!face$)|editor\.first-edit$|voice\.|cloud\.)/; // takes.face looks for his face once the words are there: nothing waits for it
const PLATFORMS = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const ONE_TAP_POST = new Set(['failed', 'missed', 'held_for_review']);
const OPEN_POST = new Set(['pending', 'scheduled', 'uploading', 'scheduled_remote']);
const OPEN_THE_VIDEO = new Set(['approval_changed', 'held_after_approval', 'facebook_not_confirmed']);
const WHY = Object.freeze({ failed: 'did not take the video.', missed: 'missed its planned time.', held_for_review: 'is held until you look at the video.', retry: 'was busy. The app tries again by itself.' });
const STOP_ALERT = /^Emergency stop is ON/;
const PAUSED_ALERT = /^Background work is paused/;
const UPLOAD_ALERT = /^Posts (?:that failed|that missed their time|held for your review):/;
const SERVER_FAILED = /^Posts that failed: (\d+)/;
const SIGN_IN_ALERT = /sign-in (?:has ended|ends )/;
const ACTION_NAME = /^[a-z][a-z0-9-]*$/;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze(x)));

function payloadOf(job) {
  if (job.payload && typeof job.payload === 'object') return job.payload;
  try { return JSON.parse(job.payload_json ?? '{}') ?? {}; } catch { return {}; }
}

// manualCheck: the app cannot tell whether the platform has the video, so he looks (the server's needsManualCheck);
// checking: a job works on that post right now; retryBlocked: the server would refuse its Retry.
const toPost = (p) => ({ id: p.id, platform: p.platform, state: p.state, error: p.last_error ?? '', hint: p.recovery_hint ?? '', versionId: p.version_id ?? null, approvalId: p.approval_id ?? null, updatedAt: p.updated_at ?? '', scheduledAt: p.scheduled_at ?? null, publishedAt: p.published_at ?? null, manualCheck: Boolean(p.needsManualCheck), checking: Boolean(p.checking), retryBlocked: Boolean(p.retryBlocked) });
const toJob = (j) => ({ id: j.id, type: j.type, status: j.status, contentId: payloadOf(j).contentId ?? null, runAfter: j.run_after ?? null, quota: String(j.idempotency_key ?? '').startsWith('quota:'), network: String(j.idempotency_key ?? '').startsWith('net:'), error: j.last_error ?? '' });

/**
 * The posts that count for this version of the video: current version only, and only the newest row of each platform. A
 * post waiting for his check counts whatever version it was made with (only he can close it), beside this version's own.
 */
function currentPosts(rows, versionId) {
  const newest = new Map();
  rows.map(toPost).forEach((p, i) => {
    const earlier = Boolean(versionId && p.versionId && p.versionId !== versionId);
    if (earlier && !p.manualCheck) return;
    const key = earlier ? `${p.platform} ${p.id}` : p.platform;
    const have = newest.get(key);
    if (!have || p.updatedAt >= have.p.updatedAt) newest.set(key, { p, i });
  });
  return [...newest.values()].sort((a, b) => a.i - b.i).map((x) => x.p);
}

function targetsOf(item) {
  let list = item.targetPlatforms;
  if (!Array.isArray(list)) { try { list = JSON.parse(item.target_platforms_json ?? '[]'); } catch { list = []; } }
  return Array.isArray(list) ? list.filter((p) => PLATFORMS[p]) : [];
}

// The picture of a video (GET /api/content coverUrl, src/web/content-list.js): only a same-origin /files/ path is ever drawn.
const COVER_PATH = /^\/files\/[^\s"'<>\\?#]+$/;
const coverOf = (url) => (typeof url === 'string' && COVER_PATH.test(url) && !url.split('/').includes('..') ? url : null);
// The still of his take, for a video with no cover yet (GET /api/content frameUrl): that one address shape only.
const STILL_PATH = /^\/api\/takes\/[a-z]{2,4}_[a-z0-9]{6,40}\/frame\?t=0$/;
const stillOf = (url) => (typeof url === 'string' && STILL_PATH.test(url) ? url : null);

/** One content item (+ its posts and jobs, already picked for it) as a frozen Video. */
export function toVideo(item, { posts = [], jobs = [], learned = false } = {}) {
  const versionId = item.current_version_id ?? null;
  return Object.freeze({
    id: item.id, title: item.title ?? '', lang: item.language === 'hinglish' ? 'hi-Latn' : '', // lang: the lang attribute of the title (P4-B2-NEEDS)
    state: item.state, reason: item.state_reason ?? '', updatedAt: item.updated_at ?? '', sample: Boolean(item.sample), versionId, approvalId: item.approvalId ?? null, targets: Object.freeze(targetsOf(item)),
    // the Videos list (newest first, with the picture and the topic): none of these changes a stage or a number
    createdAt: item.created_at ?? '', renderedAt: item.renderedAt ?? null, coverUrl: coverOf(item.coverUrl), frameUrl: stillOf(item.frameUrl), topic: String(item.topic ?? ''),
    editable: item.editable === true, // the v5 Edit screen can open it (GET /api/content, src/web/content-list.js)
    fromRecording: item.fromRecording === true, // it starts from his recording, not from a script (the v5 Home links it to Edit, not Make)
    cloudRender: ['queued', 'running'].includes(item.cloudRender) ? item.cloudRender : null, // a cloud batch is making it: its jobs do not name the video
    planWaits: item.planWaits === true, // its picture plan waits for his OK (GET /api/content)
    filmDeleted: item.filmDeleted ?? null, // he deleted its film file: { at, links } (GET /api/content)
    editWaits: item.editWaits === true, // he changed it in Edit after it was made (GET /api/content)
    soundWaits: item.soundWaits === true, // that change was made on "Captions and sound"
    noWords: item.noWords ?? null, // files of his that are in no edit: { files, names } (GET /api/content)
    aside: item.aside ?? null, // unfinished work: { at (set aside then, else null), canSetAside, old, planned, ready, recording }
    hears: String(item.hears ?? ''), // the sentence while his edit waits for the words of a file
    hearsBeside: String(item.hearsBeside ?? ''), // the same beside his own edit, which waits for nothing
    posts: freezeAll(currentPosts(posts, versionId)),
    jobs: freezeAll(jobs.map(toJob).filter((j) => ACTIVE_JOB.has(j.status))),
    learned: Boolean(learned),
  });
}

/** items (GET /api/content) + posts + jobs -> Video[]. Input order kept; cancelled items are not part of the pipeline. */
export function buildVideos({ items = [], posts = [], jobs = [], learned = [] } = {}) {
  const byContent = (rows, pick) => rows.reduce((m, r) => { const k = pick(r); if (k) m.set(k, [...(m.get(k) ?? []), r]); return m; }, new Map());
  const postsOf = byContent(posts, (p) => p.content_id);
  const jobsOf = byContent(jobs, (j) => payloadOf(j).contentId);
  const done = new Set(learned);
  return Object.freeze(items.filter((i) => i.state !== 'cancelled').map((i) => toVideo(i, { posts: postsOf.get(i.id) ?? [], jobs: jobsOf.get(i.id) ?? [], learned: done.has(i.id) })));
}

// The server moves the state with the LAST platform's event (publisher.js moveContent): while Instagram uploads after YouTube went live, the
// state says uploading, scheduled or even failed. A video with a published post is live whatever the state says (DEFINITIONS.live), so the
// strip's Live frame and Stats' "published videos" are the same set.
const LIVE_ELSEWHERE = new Set(['uploading', 'scheduled', 'approved', 'failed']);
/** A cancelled post is over: a failed video with nothing else is the video's own failure, not an upload's. */
const hasOpenPosts = (video) => video.posts.some((p) => p.state !== 'cancelled');
const isLive = (video) => video.state === 'published' || (LIVE_ELSEWHERE.has(video.state) && video.posts.some((p) => p.state === 'published'));

/** The queued, running or paused jobs that make this video (its voice, shots, render or checks). */
export const makingJobs = (video) => video.jobs.filter((j) => MAKING_JOB.test(j.type));

/** The one stage of a video (null only for a cancelled one). An unknown state shows as an idea: visible, never dropped. */
export function stage(video) {
  const s = video.state;
  if (s === 'cancelled') return null;
  if (BEFORE_APPROVAL.has(s)) {
    if (video.jobs.some((j) => j.type === 'content.script')) return 'writing';
    if (MAKING_STATES.has(s) && makingJobs(video).length) return 'editing';
  }
  if (isLive(video)) return video.learned ? 'learned' : 'live';
  if (s === 'failed') return hasOpenPosts(video) ? 'ready' : 'editing';
  return BASE_STAGE[s] ?? 'idea';
}

/** The strip frame of a video or of a stage name. */
export function frameOf(x) {
  const key = typeof x === 'string' ? x : stage(x);
  return FRAME_OF_STAGE[key] ?? null;
}

export function groupByFrame(videos) {
  const groups = Object.fromEntries(FRAMES.map((f) => [f.key, []]));
  for (const v of videos) { const k = frameOf(v); if (k) groups[k].push(v); }
  return Object.freeze(Object.fromEntries(Object.entries(groups).map(([k, list]) => [k, Object.freeze(list)])));
}

// ---------- failures: one tap, or the app retries ----------
function postFailure(video, post) {
  const name = PLATFORMS[post.platform] ?? post.platform;
  if (post.manualCheck) return { videoId: video.id, platform: post.platform, source: 'post', oneTap: true, fix: 'check', why: `${name} needs your check.` };
  const oneTap = ONE_TAP_POST.has(post.state);
  if (!oneTap && !(OPEN_POST.has(post.state) && post.error)) return null;
  const plain = plainError(post.error, { contentId: video.id });
  let fix = 'retry';
  if (post.state === 'held_for_review' || OPEN_THE_VIDEO.has(plain?.code)) fix = 'open';
  else if (plain?.code === 'facebook_too_long') fix = 'make90';
  else if (plain?.code === 'other_post') fix = 'tools'; // held for another post: Cancel and Retry are in the publishing tools
  return { videoId: video.id, platform: post.platform, source: 'post', oneTap, fix: oneTap ? fix : 'retry', why: plain?.what ?? `${name} ${WHY[oneTap ? post.state : 'retry']}` };
}

/** Failed uploads (and a failed render) of one video, each marked one tap (he must act) or not (the app tries again by itself). */
export function failures(video) {
  // A post is retried only with the approval it was made with, and a new approval re-binds it on publish (publisher.js). So back in review,
  // or after a newer approval, the failure of an OLD approval is not a fix to tap: its Try again could only be refused.
  const stale = (p) => ONE_TAP_POST.has(p.state) && Boolean(video.approvalId && p.approvalId && p.approvalId !== video.approvalId);
  // A manual check may hide a post that is already public: it shows in every state, ahead of any other failure.
  const posts = video.state === 'review_required' ? video.posts.filter((p) => p.manualCheck) : video.posts.filter((p) => !stale(p));
  const list = [...posts.filter((p) => p.manualCheck), ...posts.filter((p) => !p.manualCheck)].map((p) => postFailure(video, p)).filter(Boolean);
  if (video.state === 'failed' && !list.some((f) => f.oneTap)) {
    list.push({ videoId: video.id, platform: null, source: hasOpenPosts(video) ? 'post' : 'render', oneTap: true, fix: 'retry', why: video.reason || 'The video could not be made.' });
  }
  return list;
}

const hasOneTap = (video) => failures(video).some((f) => f.oneTap);

/** What sits on top of a stage: a failure he must fix, or a wait. Fix wins. null when neither. */
export function overlay(video, { workerPaused = false, now = Date.now() } = {}) {
  const all = failures(video);
  const tap = all.filter((f) => f.oneTap);
  if (tap.length) return { kind: 'fix', failures: tap };
  if (video.jobs.some((j) => j.status === 'paused')) return { kind: 'wait', why: 'paused', until: null };
  const quota = video.jobs.find((j) => j.quota && j.status === 'queued' && Date.parse(j.runAfter ?? '') > now);
  if (quota) return { kind: 'wait', why: 'quota', until: quota.runAfter };
  const net = video.jobs.find((j) => j.network && j.status === 'queued' && Date.parse(j.runAfter ?? '') > now); // no internet: the script waits a few minutes
  if (net) return { kind: 'wait', why: 'network', until: net.runAfter };
  if (workerPaused && video.jobs.length) return { kind: 'wait', why: 'worker', until: null };
  if (all.length) return { kind: 'wait', why: 'retry', until: null };
  return null;
}

// ---------- counts ----------
/** Videos per strip frame: all 8 keys, whole numbers. */
export function counts(videos) {
  const c = Object.fromEntries(FRAMES.map((f) => [f.key, 0]));
  for (const v of videos) { const k = frameOf(v); if (k) c[k] += 1; }
  return Object.freeze(c);
}
export const countsTotal = (c) => FRAMES.reduce((sum, f) => sum + (c[f.key] ?? 0), 0);

/** DISTINCT videos waiting for him: Record, Review or Ready, or any video with a one-tap failure. The retried failures do not count. */
export function needsYou(videos) {
  const seen = new Set();
  return Object.freeze(videos.filter((v) => {
    if (seen.has(v.id) || !(YOU_STAGES.includes(stage(v)) || hasOneTap(v))) return false;
    seen.add(v.id);
    return true;
  }));
}

// ---------- problems ----------
export const isStopped = (overview) => (overview?.alerts ?? []).some((a) => STOP_ALERT.test(a.text));

// "Big story" alerts point at Ideas ('research'): news, not a problem (same split as splitAlerts in public/js/views/overview.js, R4-W1 Q2b).
const NEWS_ACTION = 'research';
const isNews = (alert) => alert.action === NEWS_ACTION;
/** The overview alerts that are news for the Ideas lane. They never count as problems. */
export const newsAlerts = (overview) => Object.freeze((overview?.alerts ?? []).filter(isNews));

function splitSentence(text) {
  const m = /^(.+?)[.!?]\s+(.+)$/s.exec(String(text ?? '').trim());
  return m ? { short: m[1], detail: m[2] } : { short: String(text ?? '').trim().replace(/[.!?]$/, ''), detail: '' };
}

function uploadsRow(fails) {
  const tap = fails.filter((f) => f.oneTap).length;
  const rest = fails.length - tap;
  const detail = tap
    ? `${tap} need one tap from you${rest ? `; the app retries the other ${rest} by itself.` : '.'}`
    : `None need you; the app retries all ${rest} by itself.`;
  return { id: 'uploads', severity: 'danger', icon: 'x', short: `${plural(fails.length, 'upload')} failed${tap ? ` · ${tap} need you` : ''}`, detail, button: { label: tap ? 'Fix uploads' : 'See uploads', action: 'uploads' } };
}

function alertRow(alert, i) {
  const signIn = SIGN_IN_ALERT.test(alert.text);
  const { short, detail } = splitSentence(alert.text);
  const href = ACTION_NAME.test(alert.action ?? '') ? `#/${alert.action}` : '#/';
  return { id: `alert-${i}`, severity: alert.level === 'danger' ? 'danger' : 'warning', icon: 'alert', short, detail, button: signIn ? { label: 'Reconnect', href: '#/settings/accounts' } : { label: 'Open', href } };
}

/**
 * Rows for the problems band. Danger first (X4), then warning; inside each: stopped, uploads, paused work, the other alerts.
 * With `videos` the failed uploads are counted from the posts and split; without it the server's own count is kept.
 * Every alert that has no row of its own becomes one: a problem is never dropped.
 */
export function problems(overview, { videos = null, workerPaused, aiPause = null, now = Date.now() } = {}) {
  const alerts = Array.isArray(overview?.alerts) ? overview.alerts : [];
  const taken = new Set();
  const rows = [];
  const claim = (re) => alerts.forEach((a, i) => { if (re.test(a.text)) taken.add(i); });
  if (isStopped(overview)) { claim(STOP_ALERT); rows.push({ id: 'stopped', severity: 'danger', icon: 'stop', short: 'Publishing is stopped', detail: 'Nothing goes out until you release it.', button: { label: 'Release', action: 'release' } }); }
  // A manual check is not a failed upload: the server's "Posts that need a check" alert is its row.
  const fails = videos ? videos.flatMap(failures).filter((f) => f.source === 'post' && f.fix !== 'check') : [];
  if (fails.length) { claim(UPLOAD_ALERT); rows.push(uploadsRow(fails)); } else if (!videos) {
    const i = alerts.findIndex((a) => SERVER_FAILED.test(a.text));
    if (i >= 0) { taken.add(i); rows.push({ id: 'uploads', severity: 'danger', icon: 'x', short: `${plural(Number(SERVER_FAILED.exec(alerts[i].text)[1]), 'upload')} failed`, detail: 'Open the uploads to see which ones need you.', button: { label: 'See uploads', action: 'uploads' } }); }
  }
  const pausedAlert = alerts.some((a) => PAUSED_ALERT.test(a.text));
  if (pausedAlert || workerPaused === true) { claim(PAUSED_ALERT); rows.push({ id: 'worker-paused', severity: 'warning', icon: 'pause', short: 'Background work is paused', detail: 'No scripts, voices or renders are being made.', button: { label: 'Resume', action: 'resume' } }); }
  else if (overview?.worker?.running === false) rows.push({ id: 'worker-not-running', severity: 'warning', icon: 'pause', short: 'Background work is not running', detail: 'Restart the app to bring it back.' });
  if (aiPause?.until) {
    const untilMs = new Date(aiPause.until).getTime();
    if (!Number.isNaN(untilMs) && untilMs > now) rows.push({ id: 'ai-paused', severity: 'warning', icon: 'pause', short: 'Main AI is paused', detail: 'Until it resumes, the free AIs do this work if they are on; otherwise it waits.', button: { label: 'Change AI', action: 'ai-settings', href: '#/settings/ai?tab=ai&field=ai.provider' } });
  }
  alerts.forEach((a, i) => { if (!taken.has(i) && !isNews(a)) rows.push(alertRow(a, i)); });
  const rank = (r) => (r.severity === 'danger' ? 0 : 1);
  return Object.freeze(rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => Object.freeze(x.r)));
}

// ---------- the next thing (X5) ----------
const publishable = (v) => {
  const targets = v.targets.length ? v.targets : ['youtube', 'instagram'];
  return targets.includes('instagram') && !targets.includes('facebook') ? [...targets, 'facebook'] : targets; // Facebook follows Instagram (publishablePlatforms in src/content/next-step.js)
};

/** The platforms that stop this video leaving, or null when it can leave. Only judged when `accounts` is known. */
function accountBlock(video, accounts, settings) {
  if (!accounts) return null;
  const enabled = settings?.publishing?.platforms ?? null;
  const targets = publishable(video).filter((p) => !enabled || enabled.includes(p));
  if (targets.some((p) => accounts[p]?.status === 'connected')) return null;
  return targets.length ? targets : publishable(video);
}

const oldestFirst = (list) => list.map((v, i) => ({ v, i })).sort((a, b) => (a.v.updatedAt < b.v.updatedAt ? -1 : a.v.updatedAt > b.v.updatedAt ? 1 : a.i - b.i)).map((x) => x.v);
/** Newest first: an approved video that has waited for weeks must not hide the one approved today (news loses its value within hours). */
export const newestFirst = (list) => list.map((v, i) => ({ v, i })).sort((a, b) => (a.v.updatedAt > b.v.updatedAt ? -1 : a.v.updatedAt < b.v.updatedAt ? 1 : a.i - b.i)).map((x) => x.v);

/** X5: publishing stopped -> an account blocks the ready video -> Ready -> Review -> Record -> nothing. The ready lead is the NEWEST ready video. */
export function nextAction({ videos = [], overview = null, accounts = null, settings = null } = {}) {
  const answer = (kind, list = [], platforms = [], pick = oldestFirst) => Object.freeze({ kind, video: list.length ? pick(list)[0] : null, count: list.length, platforms: Object.freeze(platforms) });
  if (isStopped(overview)) return answer('stopped');
  // A video waiting for his check is never offered as the next one to publish or make.
  const at = (s) => videos.filter((v) => stage(v) === s && !v.posts.some((p) => p.manualCheck));
  const ready = at('ready');
  if (ready.length) {
    const blocked = accountBlock(newestFirst(ready)[0], accounts, settings);
    return blocked ? answer('account', ready, blocked, newestFirst) : answer('ready', ready, [], newestFirst);
  }
  for (const kind of ['review', 'record']) if (at(kind).length) return answer(kind, at(kind));
  return answer('none');
}

// ---------- ONE definition of "videos", "live" and "needs you" ----------
// Written in plain English so a page's words and a test can quote them. Every page (Today strip and day line, the Videos header, list and
// Live shelf, the shell badges, Stats "published videos") takes its numbers from snapshot() below; none of them filters or counts on its own.
export const DEFINITIONS = Object.freeze({
  video: 'A video is any piece of content that is not cancelled. Ideas count too: an idea is a video at the Idea stage. Posts are not videos: a video on three platforms is one video.',
  listed: 'The Videos page lists every video except the ideas, which live on the Ideas page. Its number is the total minus the ideas.',
  live: 'A video is live when at least one platform has it. It counts once, even when it is on several platforms or one of its uploads failed. Stats counts these same videos as "published".',
  needsYou: 'A video needs you when it waits for your recording, your review or your publish, or when one of its uploads needs one tap from you. It counts once, whatever else it is.',
});

/** The videos that are live (stage live or learned): the same set as the strip's Live frame, and Stats' "published videos". */
export const liveVideos = (videos) => Object.freeze(videos.filter((v) => frameOf(v) === 'live'));

/**
 * Every video in exactly one group, in this order of priority: needs (the core needsYou()), then by frame: working (writing, editing),
 * scheduled, live (the ones that do not also need you), ideas. The Videos list is this partition; its Live shelf is `live`, the other live
 * videos are in `needs` with their Needs fix tag.
 */
export function partition(videos) {
  const needs = needsYou(videos);
  const need = new Set(needs.map((v) => v.id));
  const rest = (frames) => Object.freeze(videos.filter((v) => !need.has(v.id) && frames.includes(frameOf(v))));
  return Object.freeze({ needs, working: rest(['writing', 'editing']), scheduled: rest(['scheduled']), live: rest(['live']), ideas: rest(['idea']) });
}

// ---------- the one source of every number ----------
export function snapshot({ videos = [], overview = null, workerPaused } = {}) {
  const c = counts(videos);
  const you = needsYou(videos);
  const rows = problems(overview, { videos, workerPaused });
  const p = partition(videos);
  const parts = Object.freeze({ needs: p.needs.length, working: p.working.length, scheduled: p.scheduled.length, live: p.live.length, ideas: p.ideas.length });
  return Object.freeze({
    videos, counts: c, total: countsTotal(c), needsYou: you.length, needsYouIds: Object.freeze(you.map((v) => v.id)),
    problems: rows, problemCount: rows.length, stopped: isStopped(overview), scheduled: c.scheduled,
    ideas: c.idea, listed: countsTotal(c) - c.idea, // DEFINITIONS.video / listed
    live: c.live, liveShelf: parts.live, liveNeedsYou: c.live - parts.live, // DEFINITIONS.live: live = liveShelf + liveNeedsYou
    parts, // the sizes of partition(): they add up to total
  });
}

/** The Today day line: "2 problems to fix first · 12 videos need you · 3 videos scheduled", or the all-clear sentence. */
export function daySummary(s) {
  const parts = [];
  if (s.problemCount) parts.push({ strong: plural(s.problemCount, 'problem'), rest: ' to fix first', tone: 'bad' });
  parts.push({ strong: plural(s.needsYou, 'video'), rest: s.needsYou === 1 ? ' needs you' : ' need you' });
  parts.push(s.scheduled ? { strong: plural(s.scheduled, 'video'), rest: ' scheduled' } : { strong: 'nothing', rest: ' scheduled yet' });
  const empty = s.problemCount === 0 && s.needsYou === 0 && s.scheduled === 0;
  return Object.freeze({ empty, text: empty ? 'All clear. No problems, nothing waiting for you, nothing scheduled.' : parts.map((p) => `${p.strong}${p.rest}`).join(' · '), parts: Object.freeze(parts), needsYou: s.needsYou, problems: s.problemCount, scheduled: s.scheduled });
}

/** The `app:counts` window event payload (the shell badges): inbox and posts only when the caller knows them. */
export const appCountsDetail = (s, { inbox, posts } = {}) => ({ problems: s.problemCount, videos: s.needsYou, ...(Number.isInteger(inbox) ? { inbox } : {}), ...(Number.isInteger(posts) ? { posts } : {}) });
