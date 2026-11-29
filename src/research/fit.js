// Channel-fit classification for @aipop_up topics.
// Pure: { title, summary, publisher } → { lane, fit, mult, why, offReason, hnDrop, laneLabel }.
// Ported from throwaway script C:\tmp\news-fit\fit-rules.mjs into a tested module.
// Rules: words only (no network, no DB), same input → same output.
import { AI_TERMS, TECH_TERMS, SECURITY_INCIDENT, HOWTO_TERMS } from './scope.js';
import {
  AI_EXTRA, REAL_AI, VENDOR_BRANDS,
  TRICK, USE, AVAILABLE, IMPACT, SAFETY, LAUNCH, BIG_LAB, LEGAL, DEV,
  SAFETY_STRONG, INDUSTRY, OLD_YEAR, DEALS_X, ENTERTAINMENT, ODDITY, HOME, DEV_ESOTERIC,
  FIRST_PERSON, LISTICLE, US_PRICE, CONSUMER_SEC, SCAM, HACKED, INDIA,
  LANE_LABEL,
} from './fit-words.js';

export { LANE_LABEL };

/**
 * Classify a topic by channel fit.
 * @param {{ title: string, summary?: string, publisher?: string }} topic
 * @returns {{ lane: string, fit: number, mult: number, why: string[], offReason: string|null, hnDrop: boolean, laneLabel: string }}
 */
export function channelFit({ title, summary = '', publisher = '' }) {
  const t = String(title ?? '');
  const s = String(summary ?? '');
  const isHN = publisher === 'Hacker News';
  let mult = 1;
  const why = [];

  // Old HN article "(2020)" → off immediately
  if (OLD_YEAR.test(t)) {
    return { lane: 'off', fit: 0, mult, why: ['old article (year in title)'], offReason: 'old article', hnDrop: isHN, laneLabel: LANE_LABEL.off };
  }

  // A "real" AI title: has a genuine AI concept, not just a hardware vendor name alone.
  // VENDOR_BRANDS (nvidia, samsung, etc.) alone must NOT trigger an AI lane.
  const aiTitle = REAL_AI.test(t) || AI_EXTRA.test(t);
  // AI only in summary (not title): at most a tech lane
  const aiSummary = !aiTitle && (AI_TERMS.test(s) || AI_EXTRA.test(s));

  // Off-channel: items with no AI in the title that belong to other verticals
  if (!aiTitle) {
    // A device's price in India (iPhone price cut in India) is buying news for his viewers, not a store deal.
    const indiaDevicePrice = INDIA.test(t) && /\bprices?\b/i.test(t) && TECH_TERMS.test(t) && !US_PRICE.test(t);
    const off = DEALS_X.test(t) && !indiaDevicePrice ? 'deal/price drop'
      : ENTERTAINMENT.test(t) ? 'entertainment'
      : ODDITY.test(t) ? 'science/nature oddity'
      : HOME.test(t) && !TECH_TERMS.test(t) ? 'home how-to'
      : DEV_ESOTERIC.test(t) ? 'developer/hobbyist niche'
      : null;
    if (off) {
      return { lane: 'off', fit: 0, mult, why: [off], offReason: off, hnDrop: isHN, laneLabel: LANE_LABEL.off };
    }
  }

  let lane;
  let fit;

  if (aiTitle) {
    // AI lane: pick the most specific sub-lane
    if (LEGAL.test(t) || DEV.test(t)) {
      lane = 'ai_industry'; fit = 0.4;
    } else if (TRICK.test(t) && !SAFETY_STRONG.test(t)) {
      lane = 'ai_trick'; fit = 1;
    } else if ((USE.test(t) || AVAILABLE.test(t)) && !INDUSTRY.test(t)) {
      lane = 'ai_use'; fit = 0.9;
    } else if (IMPACT.test(t) && !INDUSTRY.test(t)) {
      lane = 'ai_impact'; fit = 0.85;
    } else if (SAFETY.test(t)) {
      lane = 'ai_safety'; fit = 0.8;
    } else if (LAUNCH.test(t) && BIG_LAB.test(t) && !INDUSTRY.test(t)) {
      lane = 'ai_launch'; fit = 0.8;
    } else if (INDUSTRY.test(t)) {
      lane = 'ai_industry'; fit = 0.4;
    } else {
      lane = 'ai_news'; fit = 0.65;
    }
    if (INDIA.test(t) && lane !== 'ai_industry') { fit += 0.1; why.push('India angle'); }
    if (FIRST_PERSON.test(t)) { mult *= 0.85; why.push('first-person blog post'); }
    if (LISTICLE.test(t) && lane !== 'ai_trick') mult *= 0.9;
    if (isHN) { mult *= 0.85; why.push('Hacker News (developer-skewed)'); }
    return { lane, fit: Math.max(0, Math.min(1, fit)), mult, why, offReason: null, hnDrop: false, laneLabel: LANE_LABEL[lane] ?? lane };
  }

  // Non-AI title: tech lanes
  // Consumer security: scam / hack affecting everyday users
  if (SCAM.test(t) || ((SECURITY_INCIDENT.test(t) || HACKED.test(t)) && CONSUMER_SEC.test(t))) {
    lane = 'tech_security'; fit = 0.6;
  } else if (SECURITY_INCIDENT.test(t) || HACKED.test(t)) {
    lane = 'tech_security'; fit = 0.4; why.push('developer/server security');
  } else if (TECH_TERMS.test(t) && HOWTO_TERMS.test(t)) {
    lane = 'tech_fix'; fit = 0.5;
  } else if (TECH_TERMS.test(t)) {
    lane = 'tech'; fit = INDIA.test(t) ? 0.55 : 0.45;
  } else if (VENDOR_BRANDS.test(t)) {
    // A hardware/vendor brand name without a real AI term: still tech, not off
    lane = 'tech'; fit = INDIA.test(t) ? 0.55 : 0.45; why.push('vendor brand (no AI term)');
  } else if (aiSummary) {
    lane = 'tech'; fit = 0.4; why.push('AI only in the summary');
  } else {
    return { lane: 'off', fit: 0.05, mult, why: ['no AI and no everyday tech'], offReason: 'no AI/tech', hnDrop: isHN, laneLabel: LANE_LABEL.off };
  }

  if (FIRST_PERSON.test(t)) { mult *= 0.7; why.push('first-person blog post'); }
  if (LISTICLE.test(t)) { mult *= 0.85; why.push('listicle'); }
  if (US_PRICE.test(t) && !INDIA.test(t)) { mult *= 0.85; why.push('US price'); }

  // HN non-AI: drop unless it is a consumer security story (fit >= 0.6)
  const hnDrop = isHN && !(lane === 'tech_security' && fit >= 0.6);
  return { lane, fit, mult, why, offReason: null, hnDrop, laneLabel: LANE_LABEL[lane] ?? lane };
}

/**
 * Map a channel-fit lane to the topic's pillar and series.
 * ai_trick → tutorial/ai-in-30; ai_use → tutorial/one-tool-one-task;
 * tech_fix → tutorial/tech-fix; everything else → news/ai-news.
 */
export function laneToPillar(lane) {
  if (lane === 'ai_trick') return { pillar: 'tutorial', series: 'ai-in-30' };
  if (lane === 'ai_use') return { pillar: 'tutorial', series: 'one-tool-one-task' };
  if (lane === 'tech_fix') return { pillar: 'tutorial', series: 'tech-fix' };
  return { pillar: 'news', series: 'ai-news' };
}
