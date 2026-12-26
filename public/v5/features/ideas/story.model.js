// App v5 Ideas: one topic of GET /api/topics as the story a cutting shows: who said it and when, what happened, why it is for him, the facts
// with where each comes from and how sure it is, and the warnings. Nothing is invented: a number or a word only comes from the server.
// Pure: no DOM, no network.
import { words, sameStory, whyUp } from '../../../js/picks.js';
import { isHinglish } from '../../../v2/features/ideas/ideas.model.js';
import { wordOf, decidingReasons, sidesOf } from './score.model.js';

export const OLD_HOURS = 48;
const HOUR = 3_600_000;
const DEVANAGARI = /[ऀ-ॿ]/;
const HTTP = /^https?:\/\/[^\s"'<>]+$/i;
const MAX_LINES = 2;
const MAX_TICKS = 3;

const str = (v) => String(v ?? '').trim();
const webUrl = (v) => (HTTP.test(str(v)) ? str(v) : '');
const time = (v) => { const t = Date.parse(v ?? ''); return Number.isFinite(t) ? t : null; };
// A claim with another number, or with a "not" the other one lacks, says something else however many words they share.
const NUMBER = /[0-9०-९]+(?:[.,][0-9०-९]+)*|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|hundred|thousand|lakh|crore|million|billion)\b/g;
const NEGATION = /\b(?:not|no|never|without|nahi|nahin|bina)\b|n['’]t\b|नहीं|नही|बिना/; // hinglish-ok: words read in a story, never shown
const numbersOf = (text) => (text.match(NUMBER) ?? []).map((n) => n.replace(/,/g, '')).sort().join(' ');
const same = (a, b) => {
  const x = str(a).toLowerCase();
  const y = str(b).toLowerCase();
  if (numbersOf(x) !== numbersOf(y) || NEGATION.test(x) !== NEGATION.test(y)) return false;
  return x === y || x.startsWith(y) || y.startsWith(x) || sameStory(words(x), words(y));
};

export const langOf = (title) => {
  if (DEVANAGARI.test(str(title))) return 'hi';
  return isHinglish(title) ? 'hi-Latn' : '';
};

/** Age in words parts: { key, n } for the strings' `age` table. null hours means the date is not known. */
export function ageParts(hours) {
  if (hours === null || hours === undefined || hours < 0) return { key: 'unknown', n: 0 };
  if (hours < 1 / 60 * 2) return { key: 'now', n: 0 };
  if (hours < 1) return { key: 'minutes', n: Math.max(2, Math.round(hours * 60)) };
  if (hours < 24) { const n = Math.floor(hours); return { key: n === 1 ? 'hour' : 'hours', n }; }
  const n = Math.floor(hours / 24);
  return { key: n === 1 ? 'day' : 'days', n };
}

const evidenceOf = (topic) => (Array.isArray(topic.evidence) ? topic.evidence.filter(Boolean) : []);

const sourceOf = (e) => Object.freeze({
  id: str(e.id), publisher: str(e.publisher), url: webUrl(e.url), title: str(e.title),
  status: str(e.status) || 'active', official: e.trust_tier === 'primary', publishedAt: e.published_at ?? null,
});

/** Claims of all sources, one entry per thing said: the same thing from two sites is one fact with two sources. */
export function factsOf(topic, { now = Date.now(), maxAgeDays = 7 } = {}) {
  const groups = [];
  for (const e of evidenceOf(topic)) {
    for (const claim of Array.isArray(e.claims) ? e.claims : []) {
      const text = str(claim?.text);
      if (!text) continue;
      const found = groups.find((g) => same(g.text, text));
      const source = sourceOf(e);
      const entry = found ?? { text, types: [], sources: [] };
      if (!found) groups.push(entry);
      entry.types.push(str(claim.type));
      if (!entry.sources.some((s) => s.id === source.id)) entry.sources.push(source);
    }
  }
  const evergreen = topic.kind === 'evergreen';
  return Object.freeze(groups.map(({ text, types, sources }) => {
    const publishers = new Set(sources.map((s) => s.publisher).filter(Boolean));
    const dates = sources.map((s) => time(s.publishedAt)).filter((t) => t !== null);
    const stale = !evergreen && dates.length > 0 && Math.max(...dates) < now - maxAgeDays * 24 * HOUR;
    const rumour = types.includes('rumor');
    let state = publishers.size >= 2 ? 'confirmed' : 'one';
    if (stale) state = 'old';
    if (rumour || sources.some((s) => s.status !== 'active')) state = 'disputed';
    return Object.freeze({ text, state, rumour, byCompany: state === 'one' && types.includes('vendor_claim'), sources: Object.freeze(sources) });
  }));
}

/** The words under "Why you" and the part of them that gets the marker line. */
export function whyOf(topic, now = Date.now()) {
  const insight = str(topic.demand?.insight?.text);
  const takeaway = str(topic.idea?.takeaway);
  const daily = str(topic.daily?.why);
  const text = insight || takeaway || daily || whyUp(topic, now).replace(/^Why trending:\s*/, '');
  const clause = text.split(/\s·\s|[,:;]\s|\.\s/)[0];
  const mark = clause.length <= 48 ? clause : text.split(/\s+/).slice(0, 4).join(' ');
  return Object.freeze({ text, mark });
}

export function toStory(topic, { now = Date.now(), maxAgeDays = 7, videoId = null } = {}) {
  const evidence = evidenceOf(topic);
  const sources = evidence.map(sourceOf);
  const dates = evidence.map((e) => time(e.published_at)).filter((t) => t !== null);
  const newest = dates.length ? Math.max(...dates) : null;
  const ageHours = newest === null ? null : Math.max(0, (now - newest) / HOUR);
  const publishers = [...new Set(sources.map((s) => s.publisher).filter(Boolean))];
  const evergreen = topic.kind === 'evergreen';
  const old = !evergreen && ageHours !== null && ageHours > OLD_HOURS;
  const official = sources.some((s) => s.official);
  const disputed = sources.some((s) => s.status !== 'active');
  const expires = time(topic.expires_at);
  const expired = expires !== null && expires < now;

  const facts = factsOf(topic, { now, maxAgeDays });
  const notTitle = facts.filter((f) => !same(f.text, topic.title));
  const what = (notTitle.length ? notTitle.map((f) => f.text) : [str(topic.idea?.problem) || str(topic.problem)].filter(Boolean)).slice(0, 1);
  const ticks = notTitle.filter((f) => !what.includes(f.text)).slice(0, MAX_TICKS);

  const warnings = [];
  if (!evergreen && !sources.length) warnings.push('no-source');
  // one line, not two that say nearly the same: "no official source" already asks him to check the facts
  const unofficial = !evergreen && sources.length > 0 && !official;
  if (unofficial) warnings.push('not-official');
  else if (publishers.length === 1) warnings.push('one-source');
  if (disputed) warnings.push('disputed');
  if (old) warnings.push('old');
  if (expired) warnings.push('expired');

  const word = wordOf(topic.score);
  return Object.freeze({
    id: topic.id,
    title: str(topic.title),
    lang: langOf(topic.title),
    origin: str(topic.origin),
    status: str(topic.status) || 'candidate',
    pillar: str(topic.pillar),
    kind: str(topic.kind),
    masthead: publishers[0] ?? '',
    publishers: Object.freeze(publishers),
    ageHours,
    what: Object.freeze(what.slice(0, MAX_LINES)),
    why: whyOf(topic, now),
    ticks: Object.freeze(ticks),
    facts,
    sources: Object.freeze(sources),
    warnings: Object.freeze(warnings),
    word,
    score: Math.round((Number(topic.score) || 0) * 100),
    reasons: decidingReasons(topic.breakdown, word),
    sides: sidesOf(topic.breakdown),
    videoId: videoId ?? null,
  });
}

/** Other topics telling the same story. */
export function sameStories(topics, id) {
  const one = topics.find((t) => t.id === id);
  if (!one) return Object.freeze([]);
  const mine = words(one.title);
  return Object.freeze(topics.filter((t) => t.id !== id && sameStory(mine, words(t.title))).slice(0, 5));
}

export { MAX_LINES };
