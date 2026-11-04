// A spent free day on the Groq and Cloudflare legs (groq-cf leg): told apart from a limit per minute, so the app waits for
// the reset instead of asking again at once. Pure; the caller (openai-compatible.js) passes the parsed 429 body.
//   Cloudflare — developers.cloudflare.com/workers-ai/platform/errors/: code 3036, HTTP 429, "You have used up your daily free
//   allocation of 10,000 neurons"; pricing page: the allowance resets at 00:00 UTC. The allowance belongs to the account, so
//   no other Cloudflare model is tried (retryable false).
//   Groq — console.groq.com/docs/rate-limits: limits are per model (RPM, RPD, TPM, TPD), so the next model may still answer
//   (retryable true). The docs show the Retry-After header but not the wording of a 429 body; a message that names a
//   per-day limit (RPD / TPD) is read as a spent day, anything else stays a normal rate limit.
import { AppError } from '../core/errors.js';

const DAY_SEC = 86_400;

/** The warning every limit hint carries: the app's own cap is not a promise about the provider's billing. */
export const PAID_ACCOUNT_NOTE = 'The app keeps use below the free allowance, but a paid account (Groq Developer plan with a card, Cloudflare Workers Paid) can still be billed by the provider, so use a Free-plan account without a card.';

const CLOUDFLARE_HINT = `Cloudflare free plan: 10,000 Neurons a day. It resets at 00:00 UTC (5:30 AM India time). ${PAID_ACCOUNT_NOTE} The next AI in your order answers meanwhile.`;
const GROQ_HINT = `Groq free plan: about 1,000 requests and 200K tokens a day for each model. It resets by itself; the app tries the next Groq model or the next AI in your order meanwhile. ${PAID_ACCOUNT_NOTE}`;

/** The next 00:00 UTC after `now`, as an ISO string. */
export function nextUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
}

/** An ai_quota error when this 429 says the provider's free day is spent; null for anything else. */
export function legDailyQuota({ code, said }, baseUrl, retryAfterHeader = null, now = Date.now()) {
  const host = new URL(baseUrl).hostname;
  if (host === 'api.cloudflare.com' && (String(code) === '3036' || /daily free allocation/i.test(said))) {
    return new AppError('ai_quota', 'The AI provider (api.cloudflare.com) says the free Neurons for today are used up', {
      status: 429, retryable: false, details: { retryAfter: nextUtcMidnight(now) }, hint: CLOUDFLARE_HINT,
    });
  }
  if (host === 'api.groq.com' && /\(RPD\)|\(TPD\)|per day/i.test(said)) {
    const sec = Number(retryAfterHeader);
    const retryAfter = Number.isFinite(sec) && sec > 0 ? new Date(now + Math.min(sec, DAY_SEC) * 1000).toISOString() : null;
    return new AppError('ai_quota', 'The AI provider (api.groq.com) says the free daily limit for this model is used up', {
      status: 429, retryable: true, details: { retryAfter }, hint: GROQ_HINT,
    });
  }
  return null;
}
