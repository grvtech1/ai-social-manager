// App v5 Ideas, "what worked": at most one sentence from the answers of the ready questions (own-answers.js). It speaks only where a side
// is ahead by the app's own rule (core/claim.js), on YouTube or Instagram. Pure.
import { fmt } from '../../strings/en.js';
import { IDEAS } from '../../strings/en.ideas.js';
import { LEARN as L } from '../../strings/en.learned.js';
import { shown } from '../learned/ask.model.js';

const W = IDEAS.worked;
const SAID_ON = Object.freeze(['youtube', 'instagram']);

/** A side as the sentence names it; a length side carries its seconds: "under:35". */
function sidePhrase(variant) {
  const [kind, n] = variant.split(':');
  return fmt(W.side[kind], { n });
}

/** One platform of one question as a sentence, with how far apart its two numbers are; null when there is nothing to say. */
function sentence(key, p) {
  if (!SAID_ON.includes(p.platform) || p.state !== 'ahead' || !p.leader) return null;
  const first = p.arms.find((arm) => arm.variant === p.leader);
  const second = p.arms.find((arm) => arm.variant !== p.leader);
  const [a, b] = [first, second].map((arm) => shown(p.metric, arm.value));
  if (a === b) return null; // two numbers that read the same are a tie
  const apart = Math.abs(first.value - second.value) / Math.max(first.value, second.value);
  return { key, apart, text: fmt(W[p.metric], { platform: L.platform[p.platform], side: sidePhrase(first.variant), a, b, n: first.n, m: second.n }) };
}

/** `answers` = GET /api/learning/worked. { key, text } of the clear answer whose two numbers are furthest apart, or null. */
export function workedLine(answers) {
  const [best] = answers.flatMap((q) => q.platforms.map((p) => sentence(q.key, p)).filter(Boolean)).toSorted((x, y) => y.apart - x.apart);
  return best ? { key: best.key, text: best.text } : null;
}
