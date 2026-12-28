// What his videos teach the next storyboard (AI Edit plan, stage 7): his own changes to what the
// AI chose — a card he swapped for his face, a half screen he made full, the words he added that he
// cut or kept — and where viewers left (YouTube's retention curve laid over each point of the video).
// Turned into a few plain rules for the storyboard and take prompts, and only once there is enough
// to go on: a rule needs at least two of his decisions, a numbers rule at least three videos that show both kinds.
import { newId, nowIso, parseJson } from '../core/util.js';
import { promptLines } from '../learning/rules.js';

export const DECISION_KINDS = ['storyboard.change', 'storyboard.approve', 'takes.switch', 'takes.drop', 'takes.line', 'takes.speed', 'takes.pauses', 'chat', 'point.move', 'point.remove', 'layout.split_order', 'look.presenter', 'card_style'];
const MIN_DECISIONS = 2;
const MIN_VIDEOS = 3;
const MIN_LEAD = 2;
const MAX_RULES = 8;
// Retention curves: the 7-day snapshot (168 h) when there is one, else the 3-day (72 h); never the first day's.
export const CURVE_WEEK_HOURS = 150;
export const CURVE_MIN_HOURS = 48;
const MAX_BRAND_RULES = 4;
const KIND_WORDS = { face: 'his face', page: 'the real page', quote: 'a quote card', big: 'a big value card', rules: 'a rules list', timeline: 'a timeline', access: 'an access map', end: 'the closing question card' };
const PROOF = Object.freeze(['page', 'quote']); // the source itself on screen: a claim needs it, whatever the numbers say

/** Keep one of his decisions on an AI Edit choice (best effort: a failed write never blocks his change). */
export function recordDecision(db, contentId, kind, detail = {}) {
  if (!DECISION_KINDS.includes(kind)) return;
  try {
    db.run('INSERT INTO edit_decisions (id, content_id, kind, detail_json, created_at) VALUES (?, ?, ?, ?, ?)', newId('dec'), contentId, kind, JSON.stringify(detail), nowIso());
  } catch {
    // the decision log is advice for the next storyboard, not part of the change itself
  }
}

/** A point's kind as the storyboard names it, from what the point shows. */
export function pointKind(scene) {
  const b = scene?.broll;
  if (b?.kind === 'page') return 'page';
  if (b?.kind === 'motion') return b.motion.type;
  return b?.kind ?? 'face';
}

/** Rules from his decisions: what he keeps undoing, and what he keeps adding. */
export function decisionRules(db) {
  const rows = db.all("SELECT kind, detail_json FROM edit_decisions WHERE kind IN ('storyboard.change', 'takes.drop') ORDER BY created_at DESC LIMIT 400").map((r) => ({ kind: r.kind, d: parseJson(r.detail_json, {}) }));
  const count = (pred) => rows.filter(pred).length;
  const out = [];
  const changes = rows.filter((r) => r.kind === 'storyboard.change' && r.d.from && r.d.to && r.d.from !== r.d.to);
  for (const from of Object.keys(KIND_WORDS)) {
    for (const to of Object.keys(KIND_WORDS)) {
      const n = changes.filter((r) => r.d.from === from && r.d.to === to).length;
      if (n >= MIN_DECISIONS) out.push({ n, text: `He replaced ${KIND_WORDS[from]} with ${KIND_WORDS[to]} ${n} times: choose ${KIND_WORDS[to]} where you would have chosen ${KIND_WORDS[from]}.` });
    }
  }
  const fullPages = count((r) => r.kind === 'storyboard.change' && r.d.to === 'page' && r.d.show === 'full');
  const halfPages = count((r) => r.kind === 'storyboard.change' && r.d.to === 'page' && r.d.show === 'half');
  if (fullPages >= MIN_DECISIONS && fullPages > halfPages) out.push({ n: fullPages, text: `He shows real pages full screen (${fullPages} of ${fullPages + halfPages} times).` });
  if (halfPages >= MIN_DECISIONS && halfPages > fullPages) out.push({ n: halfPages, text: `He keeps real pages on half the screen, his face above (${halfPages} of ${fullPages + halfPages} times).` });
  const drops = rows.filter((r) => r.kind === 'takes.drop');
  const dropped = drops.reduce((t, r) => t + (r.d.dropped ?? 0), 0);
  const kept = drops.reduce((t, r) => t + (r.d.kept ?? 0), 0);
  if (dropped + kept >= MIN_DECISIONS * 2) out.push({ n: dropped + kept, text: dropped > kept ? `He usually cuts the words he adds beyond the script (${dropped} of ${dropped + kept}).` : `He usually keeps the words he adds beyond the script (${kept} of ${dropped + kept}).` });
  return out.sort((a, b) => b.n - a.n).map((r) => r.text);
}

/**
 * How many of the viewers at a point's start were still there at its end, per point:
 * [{ sceneId, kind, seconds, keep }] — from the retention curve ({ ratio, audienceWatchRatio },
 * ratio = share of the video) and the render's point times.
 */
export function pointRetention(curve, sceneTimings, duration, kinds) {
  const pts = [...curve].filter((p) => Number.isFinite(p.ratio) && Number.isFinite(p.audienceWatchRatio)).sort((a, b) => a.ratio - b.ratio);
  if (pts.length < 5 || !(duration > 0)) return [];
  const at = (sec) => {
    const r = Math.min(1, Math.max(0, sec / duration));
    const k = pts.findIndex((p) => p.ratio >= r);
    if (k === -1) return pts.at(-1).audienceWatchRatio; // past the curve's last point: its end
    if (k === 0) return pts[0].audienceWatchRatio;
    const [a, b] = [pts[k - 1], pts[k]];
    return a.audienceWatchRatio + ((b.audienceWatchRatio - a.audienceWatchRatio) * (r - a.ratio)) / Math.max(1e-6, b.ratio - a.ratio);
  };
  return sceneTimings.filter((t) => t.end > t.start).map((t) => {
    const start = at(t.start);
    return { sceneId: t.sceneId, kind: kinds[t.sceneId] ?? 'face', seconds: t.end - t.start, keep: start > 0 ? Math.min(1, at(t.end) / start) : null };
  }).filter((p) => p.keep !== null);
}

/** Retention by point kind in each of his published YouTube videos that has a curve: [{ [kind]: { points, lostPerSecond } }], newest first. */
export function kindSignals(db) {
  // The render that was published (the one he approved): a later render of the same version has other point times.
  const posts = db.all(`SELECT p.id, p.content_id, p.version_id, a.render_id FROM posts p LEFT JOIN approvals a ON a.id = p.approval_id
    WHERE p.platform = 'youtube' AND p.state = 'published' ORDER BY p.published_at DESC LIMIT 40`);
  const videos = new Map(); // by content: a video posted again as a new version counts once, by its newest
  for (const post of posts) {
    if (videos.has(post.content_id)) continue;
    // The 7-day curve, else the 3-day one (a curve of unknown age last): the first day's has too few viewers to read.
    const obs = db.get(`SELECT raw_json FROM metric_observations WHERE post_id = ? AND metric = 'retention_curve' AND (post_age_hours IS NULL OR post_age_hours >= ?)
      ORDER BY CASE WHEN post_age_hours >= ? THEN 0 WHEN post_age_hours IS NOT NULL THEN 1 ELSE 2 END, collected_at DESC LIMIT 1`, post.id, CURVE_MIN_HOURS, CURVE_WEEK_HOURS);
    // A post without its approval (one made before approvals were kept) falls back to the version's newest render.
    const render = (post.render_id && db.get("SELECT duration_s, timings_json FROM renders WHERE id = ? AND status = 'succeeded'", post.render_id))
      || db.get("SELECT duration_s, timings_json FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", post.version_id);
    const version = db.get('SELECT package_json FROM content_versions WHERE id = ?', post.version_id);
    if (!obs || !render || !version) continue;
    const pkg = parseJson(version.package_json, null);
    const kinds = Object.fromEntries((pkg?.scenes ?? []).map((s) => [s.id, pointKind(s)]));
    const points = pointRetention(parseJson(obs.raw_json, []), parseJson(render.timings_json, {}).scenes ?? [], render.duration_s, kinds);
    if (!points.length) continue;
    const per = {};
    for (const p of points.slice(1)) { // the hook's own drop is about the hook, not its kind
      const k = (per[p.kind] ??= { points: 0, lost: 0, seconds: 0 });
      k.points += 1;
      k.lost += 1 - p.keep;
      k.seconds += p.seconds;
    }
    videos.set(post.content_id, Object.fromEntries(Object.entries(per).map(([k, v]) => [k, { points: v.points, lostPerSecond: v.lost / v.seconds }])));
  }
  return [...videos.values()];
}

/**
 * A rule from the numbers: a kind that viewers leave clearly faster (or slower) than his face in most of the videos that
 * show both, one vote each, with at least MIN_LEAD more videos for it than against. Two different videos, one of pages and one of his face, differ in far more than the kind.
 */
export function numbersRules(videos) {
  return Object.entries(KIND_WORDS).filter(([k]) => k !== 'face').flatMap(([k, words]) => {
    const both = videos.filter((v) => v[k] && v.face);
    if (both.length < MIN_VIDEOS) return [];
    const faster = both.filter((v) => v[k].lostPerSecond > v.face.lostPerSecond * 1.25).length;
    const held = both.filter((v) => v[k].lostPerSecond < v.face.lostPerSecond * 0.8).length;
    const count = (n) => `In ${n} of his ${both.length} videos that show both,`;
    if (faster > both.length / 2 && faster - held >= MIN_LEAD) return [`${count(faster)} viewers left faster during ${words} than during his face: ${PROOF.includes(k) ? 'check its size and time on screen' : 'use it less'}.`];
    if (held > both.length / 2 && held - faster >= MIN_LEAD) return [`${count(held)} ${words} held viewers better than his face: use it where it fits.`];
    return [];
  });
}

/**
 * The standing preferences for the next storyboard: the rules he confirmed (always; the registry's own sentences,
 * never his words), then his brand rules, his decisions and the numbers (at most 8 of those).
 */
export function editPreferences(db, memory = { doList: [], avoidList: [] }) {
  const brand = [...(memory.doList ?? []).map((d) => `Always: ${d}`), ...(memory.avoidList ?? []).map((d) => `Never: ${d}`)];
  let numbers = [];
  try {
    numbers = numbersRules(kindSignals(db));
  } catch {
    numbers = [];
  }
  let confirmed = [];
  try {
    confirmed = promptLines(db);
  } catch {
    confirmed = []; // a database from before the learning loop (no learned_rules table) has none
  }
  const learned = [...decisionRules(db), ...numbers];
  const brandRoom = Math.max(MAX_BRAND_RULES, MAX_RULES - learned.length);
  return [...confirmed, ...[...brand.slice(0, brandRoom), ...learned].slice(0, MAX_RULES)];
}
