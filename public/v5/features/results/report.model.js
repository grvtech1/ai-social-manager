// Results: the weekly report, readable. Pure: the weekly rows of GET /api/reports, and the app's own report text (body_md, written by
// src/analytics/learning.js weeklyReport) split into its own headings and lines. Nothing is added to what the app wrote.
const MAIN_SECTIONS = 3; // what worked, what did not, what to do next
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The app's text holds markdown stars and long dashes; on screen both are plain punctuation.
const plain = line => line.replace(/\*\*/g, '').replace(/\s+[—–]\s+/g, ': ').trim();

/** { intro: [line], main: [{ title, items }], rest: [...] }, or null when there is nothing to read. */
export function parseReport(body) {
  if (typeof body !== 'string') return null;
  const intro = [];
  const sections = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = plain(raw);
    if (!line || line.startsWith('# ')) continue;
    if (line.startsWith('## ')) sections.push({ title: line.slice(3).trim(), items: [] });
    else if (sections.length) sections.at(-1).items.push(line.replace(/^(?:-|\d+\.)\s+/, ''));
    else intro.push(line);
  }
  const full = sections.filter(s => s.items.length);
  if (!full.length) return null;
  return { intro, main: full.slice(0, MAIN_SECTIONS), rest: full.slice(MAIN_SECTIONS) };
}

/** The weekly reports, newest first. */
export function weeksOf(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter(r => r?.kind === 'weekly' && typeof r.id === 'string' && DATE.test(r.period_start) && DATE.test(r.period_end))
    .toSorted((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export function dayWords(date) {
  return DATE.test(date) ? new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : String(date);
}

const localDay = at => (Number.isNaN(Date.parse(at)) ? '' : new Date(at).toLocaleDateString('en-CA'));

/** [{ contentId, title }] of the videos posted from `start` to `end` (the report's own dates), each once. */
export function videosOfWeek(posts, start, end) {
  const found = new Map();
  for (const p of posts) {
    const day = localDay(p.publishedAt);
    if (p.contentId && !p.sample && day >= start && day <= end && !found.has(p.contentId)) found.set(p.contentId, { contentId: p.contentId, title: p.title });
  }
  return [...found.values()];
}
