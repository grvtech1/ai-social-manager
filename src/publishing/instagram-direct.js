// The direct way to Instagram: a Reel's file goes straight to Meta (upload_type=resumable), with no public link. Meta gives
// it only to "Instagram API with Facebook Login": graph.facebook.com, the Facebook Page's token, instagram_basic and
// instagram_content_publish (Meta's "Upload Video to Meta Servers", read 30 Dec 2026). The app signs in to Instagram itself with
// Instagram Login, so this way is used only when the connected Page is linked to that very same Instagram account.
import { getAccount } from './oauth.js';
import { FACEBOOK_GRAPH, INSTAGRAM_SCOPES, facebookToken } from './facebook.js';
import { instagramPublishingQuota, instagramResolveShortcode, instagramToken, shortcodeOf } from './instagram.js';
import { mayBeLive } from './post-check.js';
import { IntegrationError } from '../core/errors.js';
import { sleep } from '../core/util.js';

const DIRECT = 'direct';
const LOOKUP_TRIES = 3;                                  // a Reel can be missing from the account's list for a moment
const LOOKUP_WAIT_MS = Number(process.env.ASM_TEST_IG_POLL_MS ?? 10_000);
const DIRECT_RUNS = 2;                                   // a post whose direct way failed this often goes today's way
const NEEDED = Object.freeze([...INSTAGRAM_SCOPES, 'pages_read_engagement']);

const sameName = (a, b) => Boolean(a) && String(a).toLowerCase() === String(b ?? '').toLowerCase();
/** The Page's Instagram account is the one the app is connected to (its id can differ between the two logins, its name cannot). */
const sameAccount = (linked, account) => String(linked.id) === String(account.account_id) || sameName(linked.username, account.account_name);

/**
 * Whether Reels can go straight to Meta, from what is stored (no call): null when they can, else what is missing:
 * 'facebook' (no Page connected), 'permissions' (its token lacks them), 'account' (the Page is not linked to this Instagram
 * account), or a setting the direct way cannot keep: 'feed' (Reels tab only), 'ownLink' (his own public link).
 */
export function directMissing(db, settings) {
  const page = getAccount(db, 'facebook');
  if (page.status !== 'connected') return 'facebook';
  if (!NEEDED.every((s) => page.scopes.includes(s))) return 'permissions';
  const linked = page.details.instagram;
  if (!linked?.id || !sameAccount(linked, getAccount(db, 'instagram'))) return 'account';
  const { shareToFeed, uploadMethod } = settings.publishing.instagram;
  return uploadMethod === 'public_url' ? 'ownLink' : shareToFeed ? null : 'feed';
}

/** Who asks, and where, on the direct way: { token, userId, version, api }; null when the Page cannot be used for it. */
async function directAccess({ db, secrets, settings }) {
  const { token, pageId } = await facebookToken({ secrets }).then((t) => ({ token: t.page_token, pageId: String(t.page_id) }), () => ({}));
  const page = getAccount(db, 'facebook');
  if (!token || pageId !== String(page.account_id)) return null;
  return { token, userId: page.details.instagram.id, version: settings.publishing.facebook.graphVersion, api: Object.freeze({ graph: FACEBOOK_GRAPH, route: DIRECT }) };
}

/** The direct way for a new Reel, or null. A Trial Reel keeps today's way: trial_params is not in the direct way's list. */
const directForNew = async (args) => (args.trial || directMissing(args.db, args.settings) ? null : directAccess(args));

export const isDirect = (session) => session?.route === DIRECT;

/**
 * Who asks about a saved upload: the way it was made on, with that way's token. null when it went the direct way and the
 * Page cannot be used any more (nobody can ask that container then).
 */
export async function accessFor({ db, secrets, settings, session }) {
  if (isDirect(session)) return ['facebook', 'permissions', 'account'].includes(directMissing(db, settings)) ? null : directAccess({ db, secrets, settings });
  const t = await instagramToken({ db, secrets });
  return { token: t.access_token, userId: t.user_id, version: settings.publishing.instagram.graphVersion };
}

/** Meta answered, and it was a no that asking again does not change (a dead or taken-back token, no permission). */
const refusedByMeta = (err) => err.details?.graphCode !== undefined && !err.retryable;

/**
 * A question about a saved direct upload: null when Meta refuses to answer it, as when the Page is not connected any more
 * (the caller then looks on the account itself). Today's way, and a passing problem, throw as before.
 */
export const askDirect = (session, question) => question.catch((err) => {
  if (isDirect(session) && refusedByMeta(err)) return null;
  throw err;
});

/**
 * The media id for everything after the publish (numbers, comments, comment-to-DM use the Instagram Login token): a Reel
 * made the direct way is looked up by its shortcode with that token. Not found: the shortcode itself, which the numbers
 * collector looks up again later (comments wait until then); the direct id is one that token does not know. Never an error.
 */
export async function idForInstagramLogin({ db, secrets, settings, access, media, log = () => {} }) {
  const shortcode = access.api ? shortcodeOf(media) : null;
  if (!shortcode) return media.id;
  for (let attempt = 1; attempt <= LOOKUP_TRIES; attempt += 1) {
    try {
      const t = await instagramToken({ db, secrets });
      const id = await instagramResolveShortcode({ token: t.access_token, version: settings.publishing.instagram.graphVersion, userId: t.user_id, shortcode, maxPages: 1 });
      if (id) return id;
    } catch (err) {
      log(`The Reel's id could not be looked up (${err.message})`, null, 'warn');
    }
    if (attempt < LOOKUP_TRIES) await sleep(LOOKUP_WAIT_MS);
  }
  return shortcode;
}

/** Whether Instagram's own address answers now: Facebook's alone cannot be reached then, and this PC is not simply offline. */
const instagramAnswers = (args) => accessFor({ ...args, session: {} }).then(instagramPublishingQuota).then(() => true, () => false);

/**
 * The direct way first: the Reel's file straight to Meta, no temporary link. Returns the result, or null for
 * today's way: when the direct way is not possible, a saved upload was made on today's way, or nothing can be live
 * (no `sendingAt`, no `mediaId`) and Meta said no, or the direct way failed DIRECT_RUNS times for this post. The container is
 * then forgotten (a failed run is also one where only Facebook's address could not be reached): only a saved one is ever
 * published, so it never goes live. Once the request that makes a Reel public went out, every trouble is "uncertain" (the platform is asked): a second way then could post the Reel twice.
 * `send(access)`, `current()`, `keep(progress)` and `forget(progress)`: the caller's saved progress.
 */
export async function directFirst({ db, secrets, settings, trial, session, send, current, keep, forget, log }) {
  const saved = Boolean(session.containerId || session.mediaId);
  if (saved ? !isDirect(session) : session.directRuns >= DIRECT_RUNS) return null;
  const access = saved ? await accessFor({ db, secrets, settings, session }) : await directForNew({ db, secrets, settings, trial });
  if (!access) {
    if (mayBeLive(session)) throw new IntegrationError('Instagram may already have this Reel, and the Facebook Page it went through is not connected any more. Nothing more is sent.', { details: { uncertain: true } });
    if (saved) await forget();                               // never sent: that container can never go live
    return null;
  }
  try {
    const result = await send(access);
    const mediaId = await idForInstagramLogin({ db, secrets, settings, access, media: { id: result.mediaId, permalink: result.permalink, shortcode: result.shortcode }, log });
    return { ...result, mediaId };
  } catch (err) {
    if (err.paused || err.code === 'publishing_stopped') throw err; // it goes on later from here
    const notSent = Boolean(err.details?.notSent);
    if (notSent && (mayBeLive(current()) || !(await instagramAnswers({ db, secrets, settings })))) throw err;
    if (mayBeLive(current())) {
      err.details = { ...err.details, uncertain: true };      // looked up on the account before anything else
      throw err;
    }
    const directRuns = (current().directRuns ?? 0) + 1;
    if (!err.details?.containerFailed && !refusedByMeta(err) && directRuns < DIRECT_RUNS) {
      await keep({ ...current(), directRuns });
      throw err;
    }
    log(`Meta did not take the Reel straight from this PC (${err.message}): it goes the usual way`, null, 'warn');
    await forget({ directRuns });
    return null;
  }
}
