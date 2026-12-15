// What kind of topic a video is, read from its own series and title by fixed word rules (no AI call, so the same video
// always gets the same answer): 'news', 'concept' (how something works) or 'problem_fix' (something the viewer does or
// avoids). The stored pillar alone is not enough: "tutorial" holds concept episodes and some news too. A title that fits
// none is null and counts on no side of a comparison.
const NEWS_SERIES = /\bnews\b/i;
const CONCEPT_SERIES = /\bandar se\b/i;
const DO = /\b(?:karo|karein|chalao|bachao|hatao|tareeka|tarika|scam|how to|fix)\b/i; // hinglish-ok: words looked for in titles, not UI text
const CONCEPT = /\b(?:samjho|explained|what is|kya (?:hai|hota hai|hoti hai)|ka (?:farq|matlab)|kaise (?:banti|banta|chalta|chalti|kaam))\b/i; // hinglish-ok: words looked for in titles, not UI text

export const TOPIC_LABELS = Object.freeze({ news: 'News', concept: 'How something works', problem_fix: 'Problem → fix' });

/** 'news' | 'concept' | 'problem_fix' | null for { pillar, series, title }. */
export function topicTypeOf({ pillar, series, title } = {}) {
  if (pillar === 'news' || NEWS_SERIES.test(series ?? '')) return 'news';
  const text = title ?? '';
  if (CONCEPT_SERIES.test(text) || CONCEPT_SERIES.test(series ?? '')) return 'concept';
  if (DO.test(text)) return 'problem_fix';
  return CONCEPT.test(text) ? 'concept' : null;
}
