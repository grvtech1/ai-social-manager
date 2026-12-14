// W0.4 F4: ask Instagram whether its token works, instead of trusting a date saved when the token was pasted (a pasted dashboard
// token is assumed to have 60 days left, whatever its real age: on 20 Nov Meta refused it while the date said "more than 20 days").
// One call to /me. Only a refusal with code 190 marks the account expired: a rate limit, a server error or no network proves nothing.
import { request } from './http.js';
import { IG_GRAPH } from './instagram.js';
import { saveAccount } from './oauth.js';
import { metaFields, withMetaDetails } from './meta-details.js';
import { MissingRequirementError } from '../core/errors.js';

/**
 * Asks Instagram about the saved token. Returns { checked, valid?, graphCode?, graphSubcode?, reason? }:
 * valid true = Meta accepted it, valid false = Meta refused it (the account is now "expired" and health goes red),
 * valid undefined = no answer that proves anything.
 */
export async function instagramCheck({ db, secrets, settings }) {
  const t = await secrets.getJson('instagram_tokens');
  if (!t?.access_token) return { checked: false, reason: 'not connected' };
  const version = settings.publishing.instagram.graphVersion;
  let r;
  try {
    r = await request(`${IG_GRAPH}/${version}/me?fields=user_id&access_token=${encodeURIComponent(t.access_token)}`);
  } catch (err) {
    return { checked: false, reason: `Instagram could not be reached (${String(err.message).slice(0, 80)})` };
  }
  if (r.ok && r.json?.user_id) return { checked: true, valid: true };
  const e = r.json?.error ?? {};
  if (e.code !== 190) return { checked: false, reason: `Instagram answered ${r.status} without a verdict` };
  const fields = metaFields(e);
  saveAccount(db, 'instagram', { status: 'expired', last_error: `Instagram refused the token (Meta code 190/${fields.graphSubcode ?? 'none'}). Reconnect Instagram in Publishing → Accounts.` });
  return { checked: true, valid: false, ...fields };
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
