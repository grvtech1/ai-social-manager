// Where viewers left, and maybe why (editor plan Phase 4.2): one published YouTube video's retention curve read for
// drops beyond its own decay, each placed next to what was on screen around it (a new point, a cut in his take, a
// B-roll starting, the end of the hook, the words he was saying) and written as a guess to test, never as the cause.
// A curve from few views is mostly chance: under RETENTION.minViews the report says so instead of naming drops. Read on
// the render that was published (the one he approved), like kindSignals (src/analytics/edit-learning.js).
import fs from 'node:fs';
import { parseJson } from '../core/util.js';
import { CURVE_MIN_HOURS, CURVE_WEEK_HOURS } from '../analytics/edit-learning.js';

export const RETENTION = Object.freeze({
  hookSeconds: 3, // the first seconds always drop steeply: the hook's own number, not a drop
  nearSeconds: 2, // what was on screen this long before a drop (and during it) can be next to it
  minDrop: 0.03, // a drop is at least 3% of the viewers
  steeper: 2.5, // ...lost at least this many times faster than the video's usual pace
  minViews: 100,
  endShare: 0.95, // the last 5% (end screens, the closing line) is left out
});

const MERGE_SECONDS = 0.75;
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

/** The curve on the video's clock: [{ t (s), r (share of viewers still watching) }], in order, a single-point blip smoothed. */
export function readCurve(points, duration) {
  const raw = (Array.isArray(points) ? points : [])
    .filter((p) => Number.isFinite(p?.ratio) && Number.isFinite(p?.audienceWatchRatio))
    .map((p) => ({ t: p.ratio * duration, r: p.audienceWatchRatio }))
    .sort((a, b) => a.t - b.t);
  // A three-point median: one noisy point is not a drop (and not a rewatch).
  return raw.map((p, i) => (i === 0 || i === raw.length - 1 ? p : { t: p.t, r: median([raw[i - 1].r, p.r, raw[i + 1].r]) }));
}

/** Viewers still watching at time t (linear between points). */
function at(curve, t) {
  const k = curve.findIndex((p) => p.t >= t);
  if (k <= 0) return k === 0 ? curve[0].r : curve.at(-1).r;
  const [a, b] = [curve[k - 1], curve[k]];
  return a.r + ((b.r - a.r) * (t - a.t)) / Math.max(1e-9, b.t - a.t);
}

/**
 * The drops beyond the curve's own decay, and where viewers went back: { hook: { at, kept }, pace (share lost per
 * second, the usual), drops: [{ from, to, lost, times }], rewatches: [{ at, gain }] }.
 */
export function findDrops(curve, duration, rules = RETENTION) {
  if (curve.length < 10 || !(duration > 0)) return { hook: null, pace: null, drops: [], rewatches: [] };
  const end = duration * rules.endShare;
  const steps = curve.slice(1).map((p, i) => ({ from: curve[i].t, to: p.t, lost: curve[i].r - p.r, rate: (curve[i].r - p.r) / Math.max(1e-9, p.t - curve[i].t) }));
  const body = steps.filter((s) => s.from >= rules.hookSeconds && s.to <= end);
  const pace = Math.max(0.001, median(body.map((s) => s.rate)) ?? 0.001);
  // Steep steps in the body, joined into runs: a gentler moment of up to MERGE_SECONDS (or a step and a half) inside a
  // run is still one drop, whatever the curve's step (a 15 s Short's steps are 0.15 s).
  const runs = [];
  for (const s of body) {
    const steep = s.rate >= rules.steeper * pace && s.lost > 0;
    const last = runs.at(-1);
    if (steep && last && s.from - last.to <= Math.max(MERGE_SECONDS, (s.to - s.from) * 1.5)) runs[runs.length - 1] = { ...last, to: s.to, lost: last.lost + s.lost };
    else if (steep) runs.push({ from: s.from, to: s.to, lost: s.lost });
  }
  const drops = runs
    .map((d) => ({ from: round(d.from, 1), to: round(d.to, 1), lost: round(at(curve, d.from) - at(curve, d.to), 3), times: round((at(curve, d.from) - at(curve, d.to)) / Math.max(1e-9, d.to - d.from) / pace, 1) }))
    .filter((d) => d.lost >= rules.minDrop)
    .sort((a, b) => b.lost - a.lost);
  const rewatches = body.filter((s) => -s.lost >= 0.02).map((s) => ({ at: round(s.to, 1), gain: round(-s.lost, 3) }));
  // YouTube's share can pass 1 early on (replays count): shown as all of them, and said so.
  const kept = at(curve, rules.hookSeconds);
  return { hook: { at: rules.hookSeconds, kept: round(Math.min(1, kept), 3), replays: kept > 1 }, pace: round(pace, 4), drops, rewatches };
}

/** The cues of an SRT file: [{ start, end, text }]. */
export function srtCues(text) {
  const time = (s) => {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s);
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : Number.NaN;
  };
  return String(text ?? '').split(/\r?\n\r?\n/).map((block) => {
    const lines = block.split(/\r?\n/).filter(Boolean);
    const timing = lines.find((l) => l.includes('-->'));
    if (!timing) return null;
    const [a, b] = timing.split('-->');
    return { start: time(a), end: time(b), text: lines.slice(lines.indexOf(timing) + 1).join(' ').trim() };
  }).filter((c) => c && Number.isFinite(c.start) && Number.isFinite(c.end) && c.text);
}

const BROLL_WORDS = { page: 'a web page', motion: 'a motion card', stock: 'a stock clip', ai: 'an AI clip', media: 'his recording' };

/** What happened on screen and when, from the render's timings, the script and the captions: [{ at, kind, label }]. */
export function eventsOf({ timings = {}, pkg = null, cues = [] }) {
  const scenes = Array.isArray(timings.scenes) ? timings.scenes.filter((s) => Number.isFinite(s.start)) : [];
  const sceneOf = new Map((pkg?.scenes ?? []).map((s, i) => [s.id, { ...s, n: i + 1 }]));
  const events = [];
  scenes.forEach((s, i) => {
    const scene = sceneOf.get(s.sceneId);
    if (i === 0 && Number.isFinite(s.end)) events.push({ at: s.end, kind: 'hook_end', label: 'the hook ends' });
    if (i > 0) events.push({ at: s.start, kind: 'point', label: `point ${scene?.n ?? i + 1} starts${scene?.narration ? `: "${String(scene.narration).split(/\s+/).slice(0, 8).join(' ')}…"` : ''}` });
    const kind = scene?.broll?.kind;
    if (kind && kind !== 'none') events.push({ at: s.start, kind: 'broll', label: `${BROLL_WORDS[kind] ?? `a ${kind} B-roll`} comes on` });
  });
  for (const t of Array.isArray(timings.cutTimes) ? timings.cutTimes : []) if (Number.isFinite(t)) events.push({ at: t, kind: 'cut', label: 'a cut in your take' });
  for (const c of cues) events.push({ at: c.start, until: c.end, kind: 'words', label: `"${c.text.slice(0, 90)}"` });
  return events.sort((a, b) => a.at - b.at);
}

// A guess to test for what lies next to a drop: the strongest first. Never a cause.
const GUESS = {
  hook_end: 'right after the hook: the video may not get to its promise fast enough. A guess to test: show the payoff sooner.',
  point: 'as a new point starts: its set-up may be slow. A guess to test: open the point with its result.',
  broll: 'as the picture changes to B-roll: it may not show what you are saying. A guess to test: a more literal picture, or your face.',
  cut: 'at a jump cut in your take: it may jar. A guess to test: a punch-in on the cut, or a pause kept.',
  words: 'while you said this line: it may be slow or unclear. A guess to test: say it shorter.',
};
const ORDER = ['hook_end', 'point', 'broll', 'cut', 'words'];

/** One drop with what was next to it and a guess to test. */
function explain(drop, events, rules) {
  const near = events.filter((e) => (e.kind === 'words' ? e.at <= drop.from + 0.5 && (e.until ?? e.at) >= drop.from - 0.5 : e.at >= drop.from - rules.nearSeconds && e.at <= drop.to + 0.5));
  const lead = ORDER.find((k) => near.some((e) => e.kind === k));
  const share = `${Math.round(drop.lost * 100)}% of viewers left between ${drop.from} s and ${drop.to} s (about ${drop.times}x the video's usual pace)`;
  return { ...drop, near: near.map(({ at: t, kind, label }) => ({ at: round(t, 1), kind, label })), guess: lead ? `${share}, ${GUESS[lead]}` : `${share}. Nothing in the edit lines up with it: it may be the topic itself, or chance.` };
}

/**
 * The report for a published YouTube post: { views, duration, hook, pace, drops: [{ from, to, lost, times, near,
 * guess }], rewatches, notes }, or null when it has no curve (or no published render to read it on).
 */
export function retentionReport(db, postId, rules = RETENTION) {
  const post = db.get(`SELECT p.id, p.version_id, a.render_id FROM posts p LEFT JOIN approvals a ON a.id = p.approval_id WHERE p.id = ? AND p.platform = 'youtube'`, postId);
  if (!post) return null;
  // The 7-day curve, else the 3-day one, as kindSignals reads them; an earlier one only when it is all there is.
  const obs = db.get(`SELECT raw_json, post_age_hours FROM metric_observations WHERE post_id = ? AND metric = 'retention_curve'
    ORDER BY CASE WHEN post_age_hours >= ? THEN 0 WHEN post_age_hours >= ? THEN 1 WHEN post_age_hours IS NULL THEN 2 ELSE 3 END, collected_at DESC LIMIT 1`, postId, CURVE_WEEK_HOURS, CURVE_MIN_HOURS);
  if (!obs) return null;
  const render = (post.render_id && db.get("SELECT duration_s, timings_json, srt_path FROM renders WHERE id = ? AND status = 'succeeded'", post.render_id))
    || db.get("SELECT duration_s, timings_json, srt_path FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", post.version_id);
  if (!render?.duration_s) return null;
  const views = db.get("SELECT value FROM metric_observations WHERE post_id = ? AND metric = 'views' ORDER BY collected_at DESC LIMIT 1", postId)?.value ?? null;
  const duration = Number(render.duration_s);
  const curve = readCurve(parseJson(obs.raw_json, []), duration);
  const found = findDrops(curve, duration, rules);
  const notes = [];
  if (Number.isFinite(obs.post_age_hours) && obs.post_age_hours < CURVE_MIN_HOURS) notes.push(`This curve is from ${Math.round(obs.post_age_hours)} h after posting: too early to be steady (${CURVE_MIN_HOURS} h or more reads better). Treat what it shows as rough.`);
  const fewViews = Number.isFinite(views) && views < rules.minViews;
  if (fewViews) notes.push(`From ${views} views: too few to tell a drop from chance (${rules.minViews} or more needed). The hook's number is shown; drops are not named.`);
  const timings = parseJson(render.timings_json, {});
  let cues = [];
  try {
    cues = render.srt_path && fs.existsSync(render.srt_path) ? srtCues(fs.readFileSync(render.srt_path, 'utf8')) : [];
  } catch {
    cues = [];
  }
  const pkg = parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', post.version_id)?.package_json, null);
  const events = eventsOf({ timings, pkg, cues });
  if (!events.length) notes.push('This video was finished outside the app: there is no timeline of it here, so drops are given by their time only.');
  notes.push('One video says little: the same drop at the same kind of moment on 3 videos or more would be a pattern.');
  return {
    views, duration, ageHours: obs.post_age_hours ?? null, hook: found.hook, pace: found.pace,
    drops: fewViews ? [] : found.drops.map((d) => explain(d, events, rules)),
    rewatches: fewViews ? [] : found.rewatches,
    notes,
  };
}
