// 30-day editorial calendar. Content mix is a hypothesis (largest-remainder allocation,
// interleaved); one experiment variable per week; no repeats against topic history.
import { getIdea, loadIdeas } from '../research/ideas.js';
import { historyKeywords } from '../research/collector.js';
import { addDaysToDateStr, jaccard, keywords, localDate, newId, nowIso, parseJson } from '../core/util.js';
import { invalid } from '../core/errors.js';
import { getLearningState } from '../analytics/learning-loop.js';

export const WEEKLY_EXPERIMENTS = [
  { variable: 'baseline', variants: ['standard'], hypothesis: 'Establish a baseline for each series before changing anything.' },
  { variable: 'hook_angle', variants: ['question', 'outcome'], hypothesis: 'Question hooks hold viewers past the first 3 seconds better than outcome-promise hooks for beginner topics.' },
  { variable: 'duration', variants: ['short', 'standard'], hypothesis: 'Shorter cuts (one fewer explanation scene) raise average percentage viewed without lowering shares.' },
  { variable: 'cta_type', variants: ['save', 'follow'], hypothesis: 'A "save this" CTA earns more saves and similar follows compared with a "follow" CTA.' },
];

/** Smooth weighted round-robin: interleaves pillars in proportion to the mix. */
export function pillarSequence(mix, n) {
  const pillars = Object.keys(mix).filter((k) => mix[k] > 0);
  const total = pillars.reduce((s, p) => s + mix[p], 0);
  const current = Object.fromEntries(pillars.map((p) => [p, 0]));
  const seq = [];
  for (let i = 0; i < n; i += 1) {
    for (const p of pillars) current[p] += mix[p];
    const best = pillars.reduce((a, b) => (current[b] > current[a] ? b : a));
    current[best] -= total;
    seq.push(best);
  }
  return seq;
}

function experimentFor(db, weekIndex, dayIndex, startDate) {
  const spec = WEEKLY_EXPERIMENTS[weekIndex % WEEKLY_EXPERIMENTS.length];
  if (spec.variable === 'baseline') return null;
  const name = `${spec.variable} — week of ${addDaysToDateStr(startDate, weekIndex * 7)}`;
  let exp = db.get('SELECT * FROM experiments WHERE name = ?', name);
  if (!exp) {
    const id = newId('exp');
    db.run(
      'INSERT INTO experiments (id, name, hypothesis, variable, variants_json, primary_metric, compare_at_hours, min_posts_per_arm, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 72, 3, ?, ?, ?)',
      id, name, spec.hypothesis, spec.variable, JSON.stringify(spec.variants), spec.variable === 'cta_type' ? 'saved_per_1k_reach' : 'avg_view_pct', 'planned', nowIso(), nowIso()
    );
    exp = db.get('SELECT * FROM experiments WHERE id = ?', id);
  }
  return { id: exp.id, variable: spec.variable, variant: spec.variants[dayIndex % spec.variants.length] };
}

const MAX_SKIP_DATES = 400;
const realDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
// The posts that take a day on the calendar (the states the v5 week strip counts); a failed or cancelled post fills no day.
const DAY_TAKING_POSTS = "('published', 'needs_reconciliation', 'uploading', 'processing_remote', 'scheduled_remote', 'uploaded_private', 'uploaded_unlisted', 'pending', 'scheduled')";

/** The days (in time zone `tz`) that have a scheduled or published post. */
function daysWithPosts(db, tz) {
  const days = new Set();
  for (const p of db.all(`SELECT state, scheduled_at, published_at, updated_at FROM posts WHERE state IN ${DAY_TAKING_POSTS}`)) {
    const at = Date.parse((p.state === 'published' ? p.published_at : p.scheduled_at) ?? p.updated_at ?? '');
    if (Number.isFinite(at)) days.add(localDate(new Date(at), tz));
  }
  return days;
}

/**
 * skipDates: days to leave exactly as they are (no slot made, no unstarted slot replaced). leaveDaysWithPosts: the same for every day that has a
 * scheduled or published post, so a caller's own list is not the only guard (off by default: older callers keep what they always got).
 * Returns { start, end, created, dates }: dates = the days that got a slot.
 */
export function generateCalendar(db, settings, { startDate = null, days = 30, overwrite = false, skipDates = [], leaveDaysWithPosts = false } = {}) {
  if (days < 1 || days > 90) throw invalid('Plan between 1 and 90 days');
  if (!Array.isArray(skipDates) || skipDates.length > MAX_SKIP_DATES || !skipDates.every(realDay)) throw invalid(`skipDates must be a list of at most ${MAX_SKIP_DATES} real days written YYYY-MM-DD`);
  const skip = new Set(skipDates);
  if (leaveDaysWithPosts) for (const d of daysWithPosts(db, settings.publishing.timezone)) skip.add(d);
  const tz = settings.publishing.timezone;
  const start = startDate ?? addDaysToDateStr(localDate(new Date(), tz), 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw invalid('Start date must be YYYY-MM-DD');
  const perDay = settings.production.ideasPerDay;
  const end = addDaysToDateStr(start, days - 1);
  if (overwrite) {
    const rows = db.all("SELECT id, date FROM calendar_slots WHERE date BETWEEN ? AND ? AND content_id IS NULL AND status = 'planned'", start, end);
    for (const row of rows) if (!skip.has(row.date)) db.run('DELETE FROM calendar_slots WHERE id = ?', row.id);
  }
  const taken = new Set(db.all('SELECT topic_id FROM calendar_slots WHERE topic_id IS NOT NULL').map((r) => r.topic_id));
  // Content made outside the calendar (samples, "Produce" from Research) keeps its topic eligible
  // so the calendar can schedule it; anything already slotted is skipped above.
  const produced = new Set(db.all("SELECT topic_id FROM content_items WHERE topic_id IS NOT NULL AND slot_id IS NULL AND state != 'cancelled'").map((r) => r.topic_id));
  const history = historyKeywords(db);
  const seriesById = Object.fromEntries(settings.series.map((s) => [s.id, s]));
  const excluded = settings.research.excludeTopics.map((t) => t.toLowerCase());

  const ideaTopics = db
    .all("SELECT * FROM topics WHERE origin = 'idea_bank' AND status IN ('candidate', 'selected') ORDER BY score DESC")
    .filter((t) => t.status === 'candidate' || produced.has(t.id))
    .filter((t) => !taken.has(t.id))
    .filter((t) => !excluded.some((x) => x && t.title.toLowerCase().includes(x)))
    .filter((t) => Math.max(0, ...history.map((h) => jaccard(keywords(`${t.title} ${t.angle ?? ''}`), h))) < 0.6);
  const newsTopics = db
    .all("SELECT * FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate' AND (expires_at IS NULL OR expires_at > ?) ORDER BY score DESC", new Date().toISOString())
    .filter((t) => !taken.has(t.id) && t.score >= 0.45);

  // Learning loop: series that perform better are picked more readily (weights 0.6–1.5×).
  const learning = getLearningState(db);
  const weightOf = (t) => learning?.seriesWeights?.[t.series] ?? 1;
  const seq = pillarSequence(settings.contentMix, days * perDay);
  const created = [];
  const madeOn = new Set();
  let lastSeries = null;
  for (let d = 0; d < days; d += 1) {
    const date = addDaysToDateStr(start, d);
    if (skip.has(date)) continue;
    for (let k = 0; k < perDay; k += 1) {
      if (db.get('SELECT id FROM calendar_slots WHERE date = ? AND slot_index = ?', date, k)) continue;
      const pillar = seq[d * perDay + k];
      const experiment = experimentFor(db, Math.floor(d / 7), d % 7, start);
      let slot;
      if (pillar === 'news') {
        const topic = d <= 1 ? newsTopics.shift() : null;
        const ev = topic ? parseJson(topic.evidence_ids_json, []) : [];
        const sources = ev.map((id) => db.get('SELECT url, publisher, title FROM evidence WHERE id = ?', id)).filter(Boolean);
        slot = {
          pillar, series: 'ai-news', topic_id: topic?.id ?? null, idea_id: null,
          title: topic?.title ?? 'Verified AI/tech news slot — pick a topic in Research 24 h before',
          audience: settings.audience.segments.join(', '), problem: 'What changed in AI this week, and does it matter to me?',
          hook: topic ? `What actually changed: ${topic.title}`.slice(0, 120) : null, format: seriesById['ai-news']?.format ?? 'news explainer',
          duration_s: seriesById['ai-news']?.durationSeconds ?? 40, sources, assets_needed: 'Diagrams + narration; screen recording only if you can show the real feature',
          viewer_action: 'follow', kind: 'time_sensitive',
          notes: topic ? `Score ${topic.score} (${topic.label.replace(/_/g, ' ')})` : 'News is only scheduled 1–2 days ahead so it is fresh. The research run fills this.',
        };
      } else {
        const pool = ideaTopics.filter((t) => t.pillar === pillar).sort((a, b) => b.score * weightOf(b) - a.score * weightOf(a));
        const pick = pool.find((t) => t.series !== lastSeries) ?? pool[0] ?? null;
        if (pick) ideaTopics.splice(ideaTopics.indexOf(pick), 1);
        const idea = pick ? getIdea(pick.idea_id) : null;
        const series = seriesById[idea?.series ?? pick?.series] ?? null;
        const learnedIdx = learning?.preferredHookAngle ? idea?.hooks.findIndex((h) => h.angle === learning.preferredHookAngle) ?? -1 : -1;
        const hookIdx = experiment?.variable === 'hook_angle' ? Math.max(0, idea?.hooks.findIndex((h) => h.angle === experiment.variant) ?? 0) : learnedIdx >= 0 ? learnedIdx : idea?.recommendedHook ?? 0;
        slot = {
          pillar, series: idea?.series ?? null, topic_id: pick?.id ?? null, idea_id: idea?.id ?? null,
          title: idea?.title ?? `Open ${pillar} slot — pick a topic in Research or add an idea`,
          audience: idea?.audience ?? settings.audience.segments.join(', '), problem: idea?.problem ?? null,
          hook: idea?.hooks[hookIdx]?.text ?? null, format: series?.format ?? null,
          duration_s: experiment?.variable === 'duration' && experiment.variant === 'short' ? Math.max(20, (idea?.durationSeconds ?? 40) - 10) : idea?.durationSeconds ?? series?.durationSeconds ?? 40,
          sources: (idea?.sources ?? []).map((s) => ({ url: s.url, publisher: s.publisher, title: s.title })),
          assets_needed: idea?.demoRequired ? `Real screen recording: ${idea.demoInstructions?.[0] ?? 'see the demo instructions'}` : 'Diagrams + narration (generated automatically)',
          viewer_action: idea?.viewerAction ?? 'follow', kind: idea?.kind === 'evergreen' ? 'evergreen' : 'time_sensitive',
          notes: pick ? `Score ${pick.score}${weightOf(pick) !== 1 ? ` · series weight ${weightOf(pick)}× from results` : ''}` : 'Idea bank exhausted for this pillar.',
        };
        lastSeries = slot.series;
      }
      const id = newId('slot');
      // A topic that already has content (e.g. a sample made at setup) is linked, not re-produced.
      const existing = slot.topic_id ? db.get("SELECT id FROM content_items WHERE topic_id = ? AND state != 'cancelled' AND slot_id IS NULL ORDER BY created_at LIMIT 1", slot.topic_id) : null;
      db.run(
        `INSERT INTO calendar_slots (id, date, slot_index, pillar, series, topic_id, idea_id, title, audience, problem, hook, format, duration_s, sources_json, assets_needed, viewer_action, kind, experiment_json, content_id, status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, date, k, slot.pillar, slot.series, slot.topic_id, slot.idea_id, slot.title, slot.audience, slot.problem, slot.hook, slot.format, slot.duration_s,
        JSON.stringify(slot.sources), slot.assets_needed, slot.viewer_action, slot.kind, experiment ? JSON.stringify(experiment) : null,
        existing?.id ?? null, existing ? 'in_production' : 'planned', existing ? `${slot.notes} · linked to existing content` : slot.notes, nowIso(), nowIso()
      );
      if (existing) db.run('UPDATE content_items SET slot_id = ? WHERE id = ?', id, existing.id);
      if (slot.topic_id) taken.add(slot.topic_id);
      created.push(id);
      madeOn.add(date);
    }
  }
  return { start, end, created: created.length, dates: [...madeOn] };
}

export function listCalendar(db, { from, to }) {
  return db.all('SELECT * FROM calendar_slots WHERE date BETWEEN ? AND ? ORDER BY date, slot_index', from, to).map((s) => ({ ...s, sources: parseJson(s.sources_json, []), experiment: parseJson(s.experiment_json, null) }));
}

const WORD_LIMITS = { title: 200, hook: 300, notes: 600, topic_id: 100, viewer_action: 60, assets_needed: 1000 };
const WORD_NAMES = { topic_id: 'topic', viewer_action: 'viewer action', assets_needed: 'assets' };
/** Title, hook, notes, topic, viewer action and assets: text of a sensible length (hook and notes may be cleared with null); the title may not be empty. */
function checkSlotWords(fields) {
  for (const [name, max] of Object.entries(WORD_LIMITS)) {
    if (!(name in fields)) continue;
    const v = fields[name];
    if (v === null && name !== 'title') continue;
    const label = WORD_NAMES[name] ?? name;
    if (typeof v !== 'string') throw invalid(`The ${label} must be text`);
    if (name === 'title' && v.trim() === '') throw invalid('The title cannot be empty');
    if (v.length > max) throw invalid(`The ${label} can have at most ${max} characters`);
  }
}

export function updateSlot(db, id, patch) {
  const slot = db.get('SELECT * FROM calendar_slots WHERE id = ?', id);
  if (!slot) throw invalid('Unknown calendar slot');
  const allowed = ['title', 'hook', 'notes', 'date', 'status', 'viewer_action', 'assets_needed', 'topic_id'];
  const fields = Object.fromEntries(Object.entries(patch ?? {}).filter(([k]) => allowed.includes(k)));
  checkSlotWords(fields);
  if ('date' in fields && !realDay(fields.date)) throw invalid('Date must be a real day written YYYY-MM-DD');
  if ('status' in fields && !['planned', 'in_production', 'done', 'skipped'].includes(fields.status)) throw invalid('Unknown status');
  if (fields.topic_id) {
    const topic = db.get('SELECT * FROM topics WHERE id = ?', fields.topic_id);
    if (!topic) throw invalid('Unknown topic');
    fields.title = topic.title;
    fields.idea_id = topic.idea_id;
    fields.series = topic.series;
  }
  if (fields.date && fields.date !== slot.date) {
    const max = db.get('SELECT MAX(slot_index) AS m FROM calendar_slots WHERE date = ?', fields.date).m;
    fields.slot_index = max === null ? 0 : max + 1;
  }
  const cols = Object.keys(fields);
  if (!cols.length) return slot;
  db.run(`UPDATE calendar_slots SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...cols.map((c) => fields[c]), nowIso(), id);
  return db.get('SELECT * FROM calendar_slots WHERE id = ?', id);
}

export function ideaCount() {
  return loadIdeas().length;
}
