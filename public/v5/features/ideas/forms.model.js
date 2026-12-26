// App v5 Ideas: what a filled form becomes before it goes to the server: a pasted link, a source, and an idea of his own. Pure.
import { tierOfUrl } from '../../../js/picks.js';
import { IDEAS as W } from '../../strings/en.ideas.js';

const HTTP = /^https?:\/\/[^\s"'<>]+\.[^\s"'<>]+$/i;
const str = (v) => String(v ?? '').trim();

export const isWebLink = (text) => HTTP.test(str(text));

/** "https://www.the-verge.com/x" -> "the-verge.com" (the app has no better name for a pasted page). */
export function publisherFromUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host.length >= 2 ? host.slice(0, 80) : 'web page';
  } catch {
    return 'web page';
  }
}

/** { ok, body } for POST /api/evidence, or { ok: false, problem: 'bad' | 'words' }. `needWords` = the page could not be read before. */
export function linkRequest({ url, official = false, title = '', summary = '', needWords = false }) {
  const link = str(url);
  if (!isWebLink(link) || link.length > 500) return { ok: false, problem: 'bad' };
  if (needWords && !str(title)) return { ok: false, problem: 'words' };
  const body = {
    url: link,
    publisher: publisherFromUrl(link),
    trust_tier: official ? 'primary' : tierOfUrl(link),
    is_vendor: Boolean(official),
    ...(str(title) ? { title: str(title).slice(0, 300) } : {}),
    ...(str(summary) ? { summary: str(summary).slice(0, 3000) } : {}),
  };
  return { ok: true, body };
}

/** { ok, body } for POST /api/sources, or { ok: false }. */
export function sourceRequest({ name, url, kind = 'rss', official = false }) {
  const n = str(name);
  const link = str(url);
  if (n.length < 2 || !isWebLink(link) || link.length > 500) return { ok: false };
  return {
    ok: true,
    body: {
      name: n.slice(0, 80), url: link, kind: kind === 'atom' ? 'atom' : 'rss', publisher: n.slice(0, 80),
      trust_tier: official ? 'primary' : tierOfUrl(link), is_vendor: Boolean(official), enabled: true,
    },
  };
}

const lines = (text) => str(text).split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);

/**
 * His own idea (title, first line, and points if he has them) in the idea bank's shape, so the server's own checks judge it (POST /api/ideas).
 * Every spoken word is his, except the closing line, which the form shows before he presses. No claim and no source is made up.
 */
export function ownIdea({ title, first, points }, settings = {}) {
  const t = str(title);
  const f = str(first);
  const list = lines(points);
  if (t.length < 5 || t.length > 100) return { ok: false, field: 'title' };
  if (f.length < 5 || f.length > 120) return { ok: false, field: 'first' };
  if (list.length > 6 || list.some((p) => p.length > 120)) return { ok: false, field: 'points' };
  const series = settings.series?.find((s) => s.pillar === 'tutorial') ?? settings.series?.[0] ?? { id: 'ai-in-30', pillar: 'tutorial' };
  const audience = str(settings.audience?.segments?.join(', ')).slice(0, 120) || 'your viewers';
  const said = list.length ? list : [t]; // only a title and a line: the title is said after the line
  const hook = (text, angle, rationale) => ({ text: text.slice(0, 120), angle, rationale });
  const scene = (text, role) => ({ role, narration: text, visual: { type: 'title', headline: text }, claims: [] });
  return {
    ok: true,
    idea: {
      title: t, series: series.id, pillar: series.pillar, kind: 'evergreen', audience,
      problem: f, question: t, takeaway: said.at(-1), durationSeconds: 35, viewerAction: 'save', demoRequired: false,
      cover: t.slice(0, 60),
      hooks: [
        hook(f, f.endsWith('?') ? 'question' : 'outcome', 'Your own first line.'),
        hook(t, 'contrast', 'Your title as the first line.'),
        // the app asks for exactly three first lines to choose from
        list.length ? hook(list[0], 'mistake', 'Your first point as the first line.') : hook(`${t.replace(/[.?!]*$/, '.')} ${f}`, 'contrast', 'Your title and first line together.'),
      ],
      recommendedHook: 0,
      scenes: said.map((p, i) => scene(p, i === said.length - 1 ? 'takeaway' : 'explanation')),
      claims: [], sources: [], cta: { text: W.drafts.cta, action: 'save' }, hashtags: [], tags: [],
    },
  };
}
