// R4-V2 P4-B2: the data and the logic of the Videos pages. Pure at import (no document, no network): the views draw, this file decides.
// Every number comes from the data core (shared/status-model.js, R4-P4-DATA-CORE-API.md): the groups here are a partition of the
// core's own needsYou() / counts(), so the page, the strip on Today and the shell badge cannot disagree (plan X5, X6).
import { STRINGS } from '../../strings/en.js';
import { FRAMES, stage as stageOf, frameOf, partition, overlay as overlayOf } from '../../shared/status-model.js';
import { SHOW_KEYS, postedMs, recentAt, newestFirst, filterVideos } from './videos.recent.js';
import { getAppData } from '../../core/store.js';
import { query as ask, invalidate } from '../../core/query.js';
import { slotText, zonedMs, approveCardState } from '../../../js/publish-spacing.js';

const T = STRINGS.videos;
const DEFAULT_TZ = 'Asia/Kolkata';
const DAY_MS = 86_400_000;

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const plural = (n, forms, vars = {}) => fmt(forms[n === 1 ? 'one' : 'other'], { n, ...vars });
const ms = (iso) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? t : 0; };

export const TABS = Object.freeze(['checks', 'script', 'takes', 'details']);
export const GROUP_KEYS = Object.freeze(['needs', 'working', 'scheduled', 'live', 'ideas']);
export const LIVE_CAP = Object.freeze({ wide: 6, phone: 3 });
export const RECORD_CAP_PHONE = 2;
// the Newest view (the default): videos.recent.js, re-exported so the page has one door to its data
export { RECENT_CAP, SHOW_KEYS, recentAt, newestFirst, filterVideos, chipCounts, recentVideos, recentPlan, topicLine, livePlatforms } from './videos.recent.js';
const VIEWS = Object.freeze(['recent', 'stage', 'schedule']);
const FRAME_KEYS = FRAMES.map((f) => f.key);
export const frameLabel = (key) => FRAMES.find((f) => f.key === key)?.label ?? key;

/** The address: #/videos[/<id>][?view=stage|schedule&show=<chip>&stage=<strip frame>&tab=checks]. Newest is the default view; anything not valid is dropped. */
export function parseAddress(rest = [], params = {}) {
  return Object.freeze({
    id: rest[0] ?? null,
    stage: FRAME_KEYS.includes(params.stage) ? params.stage : null,
    view: VIEWS.includes(params.view) ? params.view : 'recent',
    show: SHOW_KEYS.includes(params.show) ? params.show : null,
    tab: TABS.includes(params.tab) ? params.tab : null,
  });
}

// ---------- the list: newest first, groups, shelves, J / K ----------
const isFix = (video) => overlayOf(video)?.kind === 'fix';
const isRecordOnly = (video) => stageOf(video) === 'record' && !isFix(video);
const NEED_RANK = Object.freeze({ ready: 0, review: 1, record: 3 });
const needRank = (video) => (isFix(video) ? 2 : NEED_RANK[stageOf(video)] ?? 4);
const liveAt = (video) => {
  const out = video.posts.map((p) => ms(p.publishedAt)).filter(Boolean);
  return out.length ? Math.max(...out) : ms(video.updatedAt);
};

/**
 * The groups of the list are the core's partition(): every video in exactly one of needs (the core needsYou()), working, scheduled, live
 * (the live videos that do not also need a tap) and ideas; then the search and the stage filter and the order of each group. The ideas
 * live on the Ideas page, so that group is empty unless the stage is Idea (the strip on Today links its Idea frame here).
 */
export function groupVideos(videos, { query: text = '', stage = null } = {}) {
  const parts = partition(videos);
  const pick = (list) => filterVideos(list, { query: text, stage });
  const soonest = (v) => scheduledMs(v) ?? Number.MAX_SAFE_INTEGER;
  const lists = {
    needs: pick(parts.needs).sort((a, b) => needRank(a) - needRank(b) || recentAt(b) - recentAt(a)),
    working: newestFirst(pick(parts.working)),
    scheduled: pick(parts.scheduled).sort((a, b) => soonest(a) - soonest(b)),
    live: pick(parts.live).sort((a, b) => liveAt(b) - liveAt(a)),
    ideas: stage === 'idea' ? pick(parts.ideas).sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt)) : [],
  };
  return Object.freeze(Object.fromEntries(GROUP_KEYS.map((k) => [k, Object.freeze(lists[k])])));
}

export const groupTotals = (groups) => Object.freeze(Object.fromEntries(GROUP_KEYS.map((k) => [k, groups[k].length])));
export const searchSummary = (n) => plural(n, T.found);
/** The videos the list can show: the core's `listed` (every video but the ideas, which are on the Ideas page). */
export const shownCount = (snapshot) => snapshot.listed;
/** The page header: "Videos · 60 videos, 9 more are ideas", so this number and Today's strip (69) read as the same thing. */
export const stripText = (snapshot) => plural(snapshot.listed, T.strip) + (snapshot.ideas > 0 ? plural(snapshot.ideas, T.stripIdeas) : '');
/**
 * What the Live group says about itself: the strip's number (all live videos) and how many of them are listed under Needs you instead
 * (their upload needs a tap). Only while nothing narrows the list; a search or another stage says the rows it holds (null).
 */
export function liveHeader({ snapshot, query = '', stage = null }) {
  if (String(query).trim() !== '' || (stage && stage !== 'live')) return null;
  return Object.freeze({ count: snapshot.live, needsYou: snapshot.liveNeedsYou });
}

/** What is drawn: Live shows 6 (3 on the phone), and on the phone 2 waiting recordings; a search or a stage filter never hides a row. */
export function shelfPlan(groups, { phone = false, showAllLive = false, showAllRecord = false, filtered = false } = {}) {
  const cap = phone ? LIVE_CAP.phone : LIVE_CAP.wide;
  return GROUP_KEYS.map((key) => {
    const all = groups[key];
    let rows = all;
    let hiddenKind = null;
    if (key === 'needs' && phone && !showAllRecord && !filtered) {
      const dropped = new Set(all.filter(isRecordOnly).slice(RECORD_CAP_PHONE).map((v) => v.id));
      if (dropped.size) { rows = all.filter((v) => !dropped.has(v.id)); hiddenKind = 'record'; }
    }
    if (key === 'live' && !showAllLive && !filtered && all.length > cap) { rows = all.slice(0, cap); hiddenKind = 'live'; }
    return Object.freeze({ key, total: all.length, rows: Object.freeze(rows), hidden: all.length - rows.length, hiddenKind });
  }).filter((g) => g.total > 0);
}

export const visibleIds = (plan) => plan.flatMap((g) => g.rows.map((v) => v.id));

/** J (dir 1) and K (dir -1): one row on, stopping at the ends; with nothing selected both start at the first row. */
export function moveSelection(ids, current, dir) {
  if (!ids.length) return null;
  return ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(current) + (dir < 0 ? -1 : 1)))];
}

// ---------- rows and the schedule ----------
export function agoText(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const days = Math.max(0, Math.floor((now - t) / DAY_MS));
  if (days === 0) return T.ago.today;
  return days === 1 ? T.ago.yesterday : fmt(T.ago.days, { n: days });
}

export function localParts(at, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const whenText = (at, now, tz) => slotText(localParts(at, tz), { now, tz });
const addDays = (date, n) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const OPEN_POST = new Set(['pending', 'scheduled', 'scheduled_remote', 'uploading']);
const ONE_TAP_POST = new Set(['failed', 'missed', 'held_for_review']);

/** The earliest planned time (ms) of a video's open posts, or null. */
export function scheduledMs(video) {
  const times = video.posts.filter((p) => OPEN_POST.has(p.state)).map((p) => Date.parse(p.scheduledAt ?? '')).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

const platformName = (key) => T.platforms[key] ?? key;
const failureText = (f) => (f?.platform ? fmt(T.row.uploadFailed, { platform: platformName(f.platform) }) : T.row.renderFailed);

/** The sticker and the sentence of a list row: { stage, text }. A fix wins over the stage (the tag says Needs fix). */
export function rowMeta(video, { now = Date.now(), tz = DEFAULT_TZ } = {}) {
  const fix = overlayOf(video);
  if (fix?.kind === 'fix') return Object.freeze({ stage: 'fix', text: failureText(fix.failures[0]) });
  const s = stageOf(video);
  const ago = agoText(video.updatedAt, now);
  const at = scheduledMs(video);
  const text = {
    ready: fmt(T.row.approved, { ago }), review: fmt(T.row.review, { ago }), record: fmt(T.row.record, { ago }), writing: T.row.writing, editing: T.row.editing,
    publishing: T.row.publishing, scheduled: at === null ? '' : whenText(at, now, tz),
    live: fmt(T.row.live, { ago: agoText(new Date(liveAt(video)).toISOString(), now) }),
  };
  return Object.freeze({ stage: s, text: text[s === 'learned' ? 'live' : s] ?? '' });
}

/** "today", "yesterday", "3 Nov", or "3 Oct 2025" when it is not this year (in the publishing time zone). */
function dayText(at, now, tz) {
  const day = localParts(at, tz).date;
  const today = localParts(now, tz).date;
  if (day === today) return T.ago.today;
  if (day === addDays(today, -1)) return T.ago.yesterday;
  const year = day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' };
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', ...year }).format(new Date(at));
}

/**
 * The date line of a row: "Posted 8 Nov" (the last post), "Created 7 Nov" (not posted yet), "Goes out tomorrow, 6:30 PM" (scheduled);
 * a failure says what failed and the app's own work says what it does (the tag next to it says the stage).
 */
export function rowDate(video, { now = Date.now(), tz = DEFAULT_TZ } = {}) {
  const fix = overlayOf(video);
  if (fix?.kind === 'fix') return failureText(fix.failures[0]);
  const s = stageOf(video);
  if (s === 'scheduled') { const at = scheduledMs(video); return at === null ? '' : fmt(T.row.goesOut, { when: whenText(at, now, tz) }); }
  if (s === 'writing' || s === 'editing' || s === 'publishing') return T.row[s];
  const posted = postedMs(video);
  if (posted) return fmt(T.row.posted, { date: dayText(posted, now, tz) });
  const made = ms(video.createdAt) || ms(video.updatedAt);
  return made ? fmt(T.row.created, { date: dayText(made, now, tz) }) : '';
}

/** "YouTube and Instagram". */
export const platformWords = (keys) => list(keys.map(platformName));

/** The next `count` usual-time slots, the video in each (or a free slot), and the other scheduled videos after them. */
export function scheduleSlots(videos, { now = Date.now(), tz = DEFAULT_TZ, time = '18:30', count = 3 } = {}) {
  const dated = videos.filter((v) => frameOf(v) === 'scheduled').map((v) => ({ v, at: scheduledMs(v) })).filter((x) => x.at !== null).sort((a, b) => a.at - b.at);
  const slots = [];
  for (let day = localParts(now, tz).date, i = 0; slots.length < count && i < 14; day = addDays(day, 1), i += 1) {
    if (!(zonedMs(day, time, tz) > now)) continue;
    const hit = dated.find((x) => localParts(x.at, tz).date === day);
    slots.push(Object.freeze({ label: slotText({ date: day, time }, { now, tz }), videoId: hit?.v.id ?? null, title: hit?.v.title ?? '', lang: hit?.v.lang ?? '' }));
  }
  const used = new Set(slots.map((s) => s.videoId));
  const later = dated.filter((x) => !used.has(x.v.id)).map((x) => Object.freeze({ id: x.v.id, title: x.v.title, lang: x.v.lang ?? '', label: whenText(x.at, now, tz) }));
  return Object.freeze({ slots: Object.freeze(slots), later: Object.freeze(later) });
}

// ---------- one video: checks, the approve gate, the sentence and the button ----------
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** "22.70 s" in a check's words becomes a chip that plays from there (the same pattern as src/critic/timestamps.js). */
export function timeChips(text) {
  const seen = new Map();
  for (const m of String(text ?? '').matchAll(/(\d+\.\d+) s/g)) {
    const t = parseFloat(m[1]);
    if (!seen.has(t)) seen.set(t, Object.freeze({ t, label: clock(t) }));
  }
  return [...seen.values()].sort((a, b) => a.t - b.t);
}

export function qcView(d) {
  const qc = d?.qc;
  if (!qc) return null;
  const checks = qc.checks ?? [];
  const by = (status) => checks.filter((c) => c.status === status);
  const allowed = new Set(d.qcOverridable ?? []);
  const fails = by('fail');
  return Object.freeze({ id: qc.id, result: qc.result, passed: by('pass'), warns: by('warn'), manual: by('manual'), fails, mustFix: fails.filter((c) => !allowed.has(c.id)), overridable: fails.filter((c) => allowed.has(c.id)) });
}

const roleWord = (role) => T.detail.roles[role] ?? (String(role ?? '') ? String(role)[0].toUpperCase() + String(role).slice(1) : '');
/** One step per scene at its start time; a role used twice is numbered ("Explanation 1"). No timings, no steps. */
export function chaptersFrom(d) {
  const timings = d?.render?.timings?.scenes ?? [];
  const scenes = d?.version?.package?.scenes ?? [];
  const words = timings.map((t, i) => roleWord(scenes[i]?.role) || fmt(T.detail.scene, { n: i + 1 }));
  const seen = new Map();
  return timings.map((t, i) => {
    seen.set(words[i], (seen.get(words[i]) ?? 0) + 1);
    return Object.freeze({ at: Number.isFinite(t.start) ? t.start : 0, label: words.filter((w) => w === words[i]).length > 1 ? `${words[i]} ${seen.get(words[i])}` : words[i] });
  });
}

/** Why Approve is grey, in the order he can act on it: a check to fix, a reason to write, then the ticks. */
export function approveGate({ manual = 0, ticked = 0, mustFix = 0, needReason = 0 } = {}) {
  const left = Math.max(0, manual - ticked);
  let reason = '';
  if (mustFix > 0) reason = plural(mustFix, T.gate.mustFix);
  else if (needReason > 0) reason = plural(needReason, T.gate.needReason);
  else if (left > 0) reason = plural(left, ticked > 0 ? T.gate.tickMore : T.gate.tick);
  return Object.freeze({ enabled: reason === '', reason, left });
}

/** The v1 rule (studio.js approveAllowed): in review, checks ran on the latest render, nothing fails that he may not override. */
export function canApprove(d) {
  const qc = d?.qc;
  if (d?.item?.state !== 'review_required' || !qc || qc.render_id !== d.render?.id) return false;
  const fails = (qc.checks ?? []).filter((c) => c.status === 'fail');
  const allowed = new Set(d.qcOverridable ?? []);
  return qc.result !== 'fail' || (fails.length > 0 && fails.every((c) => allowed.has(c.id)));
}

export const reasonOk = (text) => (String(text ?? '').match(/[\p{L}\p{N}]/gu) ?? []).length >= 3 && String(text).trim().length <= 300;

function gateFor(d, ticked, reasons) {
  const q = qcView(d);
  if (!q) return approveGate();
  const ids = new Set(q.manual.map((c) => c.id));
  return approveGate({ manual: ids.size, ticked: [...ticked].filter((id) => ids.has(id)).length, mustFix: q.mustFix.length, needReason: q.overridable.filter((c) => !reasonOk(reasons[c.id])).length });
}

/** The body of POST /api/content/:id/approve. Approving acknowledges every warning (the Checks tab says so) and the ticked manual checks. */
export function approvePayload(d, reasons = {}) {
  const q = qcView(d);
  return {
    versionId: d.version.id,
    acknowledged: [...q.warns, ...q.manual].map((c) => c.id),
    overrides: q.overridable.map((c) => ({ id: c.id, reason: String(reasons[c.id] ?? '').trim() })).filter((o) => o.reason),
  };
}

const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const platformsOf = (video, pick) => list([...new Set(video.posts.filter(pick).map((p) => platformName(p.platform)))]) || list(video.targets.map(platformName));
const FIX_BUTTON = Object.freeze({ retry: ['retry', 'retry-post'], make90: ['makeFb', 'make-fb'], open: ['checkAgain', 'open-checks'] });

function fixStatus(video, over) {
  const f = over.failures[0];
  const [label, action] = f.source === 'render' ? ['retryRender', 'retry-render'] : FIX_BUTTON[f.fix] ?? FIX_BUTTON.retry;
  const post = video.posts.find((p) => p.platform === f.platform && ONE_TAP_POST.has(p.state));
  const others = video.posts.some((p) => p !== post && p.state === 'published');
  return { line: fmt(T.status.fix, { why: f.why }), sub: others ? T.status.fixSub : T.status.fixSubAll, primary: { label: T.actions[label], action, ...(post && action === 'retry-post' ? { postId: post.id } : {}) } };
}

function reviewStatus(d, gate) {
  const q = qcView(d);
  const card = approveCardState({ state: d.item.state, allowed: canApprove(d), mustFix: q?.mustFix.length ?? 0, qcFresh: Boolean(d.qc) && d.qc.render_id === d.render?.id });
  const reason = card.reason || gate.reason;
  return {
    line: T.status.review, sub: fmt(T.status.reviewSub, { passed: plural(q?.passed.length ?? 0, T.status.checksPassed), warns: plural(q?.warns.length ?? 0, T.status.warnsToAccept), manual: q?.manual.length ?? 0 }),
    primary: { label: T.actions.approve, action: 'approve', ...(reason ? { disabledReason: reason } : {}), ...(card.reason ? { locked: true } : {}) },
  };
}

function stageStatus(stage, d, video, gate, { now, tz }) {
  const q = qcView(d);
  const at = scheduledMs(video);
  const due = d.next?.action === 'numbers';
  const table = {
    idea: () => ({ line: T.status.idea, sub: T.status.ideaSub, primary: { label: T.actions.openIdeas, href: '#/ideas' } }),
    writing: () => ({ line: T.status.writing, sub: T.status.writingSub, primary: null }),
    record: () => ({ line: T.status.record, sub: d.next?.text || T.status.recordSub, primary: { label: T.actions.record, action: 'record' } }),
    editing: () => ({ line: T.status.editing, sub: T.status.editingSub, primary: null }),
    review: () => reviewStatus(d, gate),
    ready: () => ({ line: T.status.ready, sub: q ? fmt(T.status.readySub, { passed: plural(q.passed.length, T.status.checksPassed), warns: plural(q.warns.length, T.status.warnsAccepted) }) : T.status.readySubNone, primary: { label: T.actions.publish, action: 'publish' } }),
    scheduled: () => ({ line: fmt(T.status.scheduled, { when: at === null ? T.status.whenUnknown : whenText(at, now, tz) }), sub: fmt(T.status.scheduledSub, { platforms: platformsOf(video, (p) => OPEN_POST.has(p.state)) }), primary: { label: T.actions.changeTime, action: 'reschedule' } }),
    publishing: () => ({ line: T.status.publishing, sub: T.status.publishingSub, primary: null }),
    live: () => ({ line: fmt(T.status.live, { platforms: platformsOf(video, (p) => p.state === 'published') }), sub: due ? T.status.liveDue : T.status.liveDone, primary: due ? { label: T.actions.addNumbers, href: '#/stats' } : null }),
  };
  return (table[stage === 'learned' ? 'live' : stage] ?? table.idea)();
}

const WAIT = Object.freeze({ paused: 'waitPaused', worker: 'waitPaused', quota: 'waitQuota', retry: 'waitRetry' });

function detailOverlay(d, video, { workerPaused }) {
  // While the video is back in review, the approval gate is the next action.
  if (video.state === 'review_required') return overlayOf({ ...video, posts: [] }, { workerPaused });

  if (video.state !== 'approved' || d.reviewRequired) return overlayOf(video, { workerPaused });
  const approval = d.approvals?.find((a) => a.decision === 'approved' && !a.revoked_at
    && a.version_id === d.item.current_version_id && a.render_id === d.render?.id);
  if (!approval) return overlayOf(video, { workerPaused });

  // Retry requires the post's original approval. Publish or schedule binds a new attempt to the fresh approval.
  const stale = new Set((d.posts ?? []).filter((p) => ONE_TAP_POST.has(p.state)
    && p.approval_id && p.approval_id !== approval.id).map((p) => p.id));
  return overlayOf({ ...video, posts: video.posts.filter((p) => !stale.has(p.id)) }, { workerPaused });
}

/** The status box of a video page: { stage, overlay, line, sub, primary } with one sentence and at most one button. */
export function statusModel(d, video, { now = Date.now(), tz = DEFAULT_TZ, ticked = new Set(), reasons = {}, workerPaused = false } = {}) {
  const stage = stageOf(video);
  const over = detailOverlay(d, video, { workerPaused });
  const body = over?.kind === 'fix' ? fixStatus(video, over) : stageStatus(stage, d, video, gateFor(d, ticked, reasons), { now, tz });
  const sub = over?.kind === 'wait' ? T.status[WAIT[over.why] ?? 'waitRetry'] : body.sub;
  return Object.freeze({ stage, overlay: over?.kind ?? null, line: body.line, sub, primary: body.primary ?? null });
}

/** What the player and the tabs are made of: they are rebuilt only when this changes (another video, version, render or video file). */
export const mediaKey = (d) => [d.item?.id, d.version?.id, d.render?.id, d.urls?.video, d.urls?.cover].map((x) => x ?? '').join('|');

const APPROVED = new Set(['approved', 'scheduled', 'uploading', 'published', 'failed']);
const money = (n) => `$${Number(n ?? 0).toFixed(Number(n) < 1 ? 3 : 2)}`;
const langOf = (d, video) => (d.item?.language === 'hinglish' || d.version?.package?.language === 'hinglish' || video?.lang === 'hi-Latn' ? 'hi-Latn' : '');

function playerModel(d, q) {
  if (!d.urls?.video) return null;
  const state = APPROVED.has(d.item.state) ? 'ok' : 'open';
  const warnings = (q?.warns ?? []).flatMap((c) => timeChips(c.detail).map((chip) => Object.freeze({ id: `${c.id}@${chip.t}`, at: chip.t, label: c.label, state })));
  return Object.freeze({ src: d.urls.video, poster: d.urls.cover ?? undefined, duration: d.render?.duration_s ?? 0, chapters: chaptersFrom(d), warnings });
}

function detailRows(d, video) {
  const gen = d.version?.package?.generation;
  const rows = [
    d.version ? [T.details.version, String(d.version.version_no)] : null,
    gen?.method ? [T.details.madeWith, [gen.method, gen.model].filter(Boolean).join(' · ')] : null,
    [T.details.cost, money(d.costs)],
    [T.details.platforms, list(video.targets.map(platformName))],
  ].filter((r) => r && r[1]);
  return Object.freeze(rows.map(([k, v]) => Object.freeze({ k, v })));
}

/** Everything the video page draws, from one GET /api/content/:id answer plus the core's Video. The view escapes; nothing here is markup. */
export function buildDetailModel(d, video, ctx = {}) {
  const { ticked = new Set(), reasons = {}, now = Date.now() } = ctx;
  const q = qcView(d);
  const status = statusModel(d, video, ctx);
  const lang = langOf(d, video);
  const seconds = Math.round(d.render?.duration_s ?? 0);
  return Object.freeze({
    id: d.item.id, title: d.item.title ?? video.title, lang, stage: status.stage, overlay: status.overlay, status,
    eyebrow: seconds ? fmt(T.detail.eyebrow, { seconds }) : '', editHref: d.urls?.video ? `#/videos/${encodeURIComponent(d.item.id)}/edit` : null,
    player: playerModel(d, q), coverUrl: video?.coverUrl ?? null, gate: gateFor(d, ticked, reasons), approved: APPROVED.has(d.item.state), versionNo: d.version?.version_no ?? null,
    checks: q && Object.freeze({
      ...q, manual: q.manual.map((c) => Object.freeze({ ...c, checked: ticked.has(c.id) })), warns: q.warns.map((c) => Object.freeze({ ...c, chips: timeChips(c.detail) })),
      overridable: q.overridable.map((c) => Object.freeze({ ...c, reason: reasons[c.id] ?? '' })),
    }),
    script: Object.freeze({ lines: (d.version?.package?.scenes ?? []).map((s) => s.narration), lang, canRecord: status.stage === 'record' }),
    details: detailRows(d, video), defaultTab: ['record', 'writing'].includes(status.stage) ? 'script' : 'checks', at: now,
  });
}

// ---------- the network (lazy: nothing is fetched at import) ----------
const http = async (method, path, body) => (await import('../../core/dom.js')).api(method, path, body);
const enc = encodeURIComponent;
export const isWorkerPaused = (snap) => (snap?.problems ?? []).some((r) => r.id === 'worker-paused');

/** The shared snapshot of all videos (one load shared with Today and the badges). Never rejects: read `status` and `error`. */
export async function loadVideos({ force = false } = {}) {
  const app = getAppData();
  await app.load({ force });
  return app.store.get();
}
export const onVideosChange = (fn) => getAppData().store.subscribe(fn);
export const loadDetail = (id, { signal } = {}) => ask(['videos:detail', id], () => http('GET', `/api/content/${enc(id)}`), { signal });
export const dropDetail = (id) => invalidate(['videos:detail', id]);
/** Accounts and posts for the Publish dialog. Posts that cannot be read are null: the sheet reads them itself and tolerates a failure. */
export const loadPublishInputs = () => Promise.all([http('GET', '/api/accounts'), http('GET', '/api/posts').catch(() => null)]).then(([accounts, posts]) => ({ accounts, posts }));

/** A change on one video, then the shared data and this video page are read again. */
async function change(id, send) {
  const done = await send();
  dropDetail(id);
  await loadVideos({ force: true });
  return done;
}
export const approveVideo = (d, reasons) => change(d.item.id, () => http('POST', `/api/content/${enc(d.item.id)}/approve`, approvePayload(d, reasons)));
export const retryPost = (id, postId) => change(id, () => http('POST', `/api/posts/${enc(postId)}/retry`));
export const regenerate = (id, stage) => change(id, () => http('POST', `/api/content/${enc(id)}/regenerate`, { stage }));
export const makeFacebookVersion = (id) => change(id, () => http('POST', `/api/content/${enc(id)}/fb-version`));
export const reloadVideo = (id) => change(id, async () => null);
