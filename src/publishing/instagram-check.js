// W0.4 F4: ask Instagram whether its token works, instead of trusting a date saved when the token was pasted (a pasted dashboard
// token is assumed to have 60 days left, whatever its real age: on 20 Nov Meta refused it while the date said "more than 20 days").
// One call to /me. Only a refusal with code 190 marks the account expired (a dead-token subcode at once, otherwise it must repeat a minute later):
// a rate limit, a server error or no network proves nothing.
import { request } from './http.js';
import { IG_GRAPH } from './instagram.js';
import { getAccount, saveAccount } from './oauth.js';
import { metaFields, withMetaDetails } from './meta-details.js';
import { MissingRequirementError } from '../core/errors.js';

const DEAD_SUBCODES = new Set([458, 460, 463, 467]); // Meta's own "this token is dead" subcodes (app removed, password changed, session ended, ...)
const RECHECK_AFTER_MS = 60_000;
const CHECK_TIMEOUT_MS = 10_000; // a hung /me must not hold a publish or a job
const REFUSED = 'Instagram refused the token (Meta code 190';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when this account is "expired" only because an earlier check here was refused (not a pasted date, not a failed refresh). */
export const isExpiredByCheck = (account) => account?.status === 'expired' && String(account.last_error ?? '').startsWith(REFUSED);

async function askMe(token, version) {
  try {
    return await request(`${IG_GRAPH}/${version}/me?fields=user_id&access_token=${encodeURIComponent(token)}`, { timeoutMs: CHECK_TIMEOUT_MS });
  } catch (err) {
    return { failed: `Instagram could not be reached (${String(err.message).slice(0, 80)})` };
  }
}

const verdictOf = (r) => {
  if (r.failed) return { checked: false, reason: r.failed };
  if (r.ok && r.json?.user_id) return { checked: true, valid: true };
  const e = r.json?.error ?? {};
  if (e.code !== 190) return { checked: false, reason: `Instagram answered ${r.status} without a verdict` };
  return { checked: true, valid: false, ...metaFields(e) };
};

/**
 * Asks Instagram about the saved token. Returns { checked, valid?, graphCode?, graphSubcode?, reason? }:
 * valid true = Meta accepted it (an account this check had expired is connected again), valid false = Meta refused it
 * (the account is now "expired" and health goes red), valid undefined = no answer that proves anything.
 * A 190 with a dead-token subcode is final. A 190 without one is asked once more about a minute later: it must repeat.
 */
export async function instagramCheck({ db, secrets, settings, wait = sleep }) {
  const t = await secrets.getJson('instagram_tokens');
  if (!t?.access_token) return { checked: false, reason: 'not connected' };
  const version = settings.publishing.instagram.graphVersion;
  let verdict = verdictOf(await askMe(t.access_token, version));
  if (verdict.valid === false && !DEAD_SUBCODES.has(verdict.graphSubcode)) {
    await wait(RECHECK_AFTER_MS);
    verdict = verdictOf(await askMe(t.access_token, version));
  }
  if (verdict.valid === false) {
    saveAccount(db, 'instagram', { status: 'expired', last_error: `${REFUSED}/${verdict.graphSubcode ?? 'none'}). Reconnect Instagram in Publishing → Accounts.` });
  } else if (verdict.valid === true && isExpiredByCheck(getAccount(db, 'instagram'))) {
    saveAccount(db, 'instagram', { status: 'connected', last_error: null });
  }
  return verdict;
}

/** Before a publish: a token Meta refuses stops the post now, with nothing sent (the error carries Meta's code and subcode). */
export async function assertInstagramLive({ db, secrets, settings }) {
  const check = await instagramCheck({ db, secrets, settings });
  if (check.valid !== false) return;
  throw withMetaDetails(new MissingRequirementError('Instagram access token is invalid or expired', 'Reconnect Instagram in Publishing → Accounts.'), { code: check.graphCode, error_subcode: check.graphSubcode, type: check.graphType, fbtrace_id: check.graphTrace });
}

/** After an Instagram call failed with 190: one such answer (the collect jobs saw it while posts still published) is checked against Meta first. */
export async function afterInstagramRefusal({ db, secrets, settings, err }) {
  if (err?.details?.graphCode !== 190 || !/^Instagram/.test(String(err.message))) return null;
  return instagramCheck({ db, secrets, settings });
}
