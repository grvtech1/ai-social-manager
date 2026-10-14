// Image post jobs: write + draw a post (it then waits for his review), publish an approved post to Instagram, and the
// daily draft. Nothing here approves or publishes by itself: publishing runs only after he presses Publish.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { conflict, MissingRequirementError } from '../core/errors.js';
import { getOps } from '../core/settings.js';
import { localDate } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { getAccount } from '../publishing/oauth.js';
import { instagramPublishCarousel, instagramToken } from '../publishing/instagram.js';
import { createShare, revokeShares, shareUrl } from '../publishing/shares.js';
import { tunnelOrigin } from '../publishing/share-listener.js';
import { CLOUDFLARED_SETUP_HINT } from '../publishing/quick-tunnel.js';
import { PausedError } from '../publishing/publisher.js';
import { captionWithTags } from './spec.js';
import { renderImagePost } from './render.js';
import { creatorFor, shotsFor } from './media.js';
import { postAiSettings, prepareImagePost, writeImagePostSpec } from './generate.js';
import { absInMedia, assertStillApproved, beginPublishing, endPublishing, failImagePost, getImagePost, markPosted, sendBackToReview, setIgState, setRender } from './store.js';
import { recheckEvidence } from '../research/evidence.js';
import { estimateCallUsd } from '../ai/llm.js';

const IG_PUBLISH_SCOPE = 'instagram_business_content_publish';

/** Older renders of one post: replaced pictures are deleted (they are the app's own derived files). */
function pruneOldRenders(postId, keepDir) {
  const root = path.join(paths.media, 'image-posts', postId);
  if (!fs.existsSync(root)) return;
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name);
    if (path.resolve(dir) === path.resolve(keepDir) || !/^\d{8}T\d{6}Z$/.test(name)) continue;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Write (unless only a re-draw is needed) and draw a post; it then waits for his review.
 * A budget pause leaves it "generating" so the job resumes; any other error marks it failed with the reason.
 */
export async function makeImagePost({ db, secrets, settings, postId, rewrite = true, instructions = null, jobId = null, log = () => {}, callAi, aiReady }) {
  const post = getImagePost(db, postId);
  if (post.state !== 'generating') return { skipped: post.state };
  try {
    let spec = post.spec;
    let generation = null;
    if (!spec || rewrite) ({ spec, generation } = await writeImagePostSpec({ db, secrets, settings, post, jobId, instructions, ...(callAi ? { callAi } : {}), ...(aiReady !== undefined ? { aiReady } : {}) }));
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const dir = path.join(paths.media, 'image-posts', post.id, stamp);
    const { files, issues } = await renderImagePost({ post: spec, settings, dir, creator: creatorFor(db, settings), shots: shotsFor(db, spec) });
    const stored = await setRender(db, post.id, { spec, files, issues, renderDir: dir, generation });
    if (stored.state !== 'review') {                     // rejected while it was being drawn: these pictures belong to nothing
      fs.rmSync(dir, { recursive: true, force: true });
      return { skipped: stored.state };
    }
    pruneOldRenders(post.id, dir);
    log(`image post ready for review: "${stored.title}" (${files.length} slides)${issues.length ? `; check: ${issues.join('; ')}` : ''}`);
    return { postId: post.id, slides: files.length, issues };
  } catch (err) {
    if (!err.paused && err.name !== 'BudgetExceededError') failImagePost(db, post.id, err.message);
    throw err;
  }
}

function abortCheck(db) {
  return () => {
    const ops = getOps(db);
    return ops.emergencyStop || ops.paused.publishing;
  };
}

/**
 * Everything Instagram publishing needs, checked before a job is queued and again when it runs. Instagram fetches
 * the pictures from public links: through the tunnel named on this PC (`origin`), else through the temporary link
 * the step opens itself (`tunnel`, src/publishing/quick-tunnel.js). `via`: which of the two the pictures will use.
 */
export function instagramReadiness(db, settings, { origin = tunnelOrigin(), tunnel = null } = {}) {
  const account = getAccount(db, 'instagram');
  const missing = [];
  if (settings.publishing.mode === 'export_only') missing.push('Publishing mode is "Export only" (Setup → Publishing → Mode: publish_approved)');
  if (account.status !== 'connected') missing.push('Instagram is not connected (Publishing → Connect Instagram)');
  else if (!account.scopes.includes(IG_PUBLISH_SCOPE)) missing.push('Instagram was connected without permission to post (Setup → Publishing → Mode: publish_approved, then paste the token again)');
  const via = origin ? 'named' : tunnel?.available() ? 'quick' : null;
  if (!via) missing.push(`Instagram fetches the pictures from a public link, and the free tunnel helper is not on this PC: ${CLOUDFLARED_SETUP_HINT}`);
  return { ready: missing.length === 0, missing, origin, via };
}

// Posts going to Instagram right now in this app. The queue already keeps one job per post; this is the backstop,
// because a second run would start from the same saved progress and could publish a second carousel.
const inFlight = new Set();

/** Publish an approved post to Instagram as a carousel, resuming any earlier attempt. */
export async function publishImagePostInstagram(args) {
  if (inFlight.has(args.postId)) throw conflict('This post is already being published', 'Wait for it to finish.');
  inFlight.add(args.postId);
  try {
    return await publishOnce(args);
  } finally {
    inFlight.delete(args.postId);
  }
}

async function publishOnce({ db, secrets, settings, postId, origin = tunnelOrigin(), tunnel = null, log = () => {}, publish = instagramPublishCarousel, getToken = instagramToken, recheck = recheckEvidence }) {
  const ops = getOps(db);
  if (ops.emergencyStop) throw new PausedError('Emergency stop is ON', 'Release it in Operations.');
  if (ops.paused.publishing) throw new PausedError('Publishing is paused', 'Resume it in Operations.');
  const readiness = instagramReadiness(db, settings, { origin, tunnel });
  if (!readiness.ready) throw new MissingRequirementError(`Instagram publishing is not ready: ${readiness.missing.join('; ')}`, readiness.missing[0]);
  const before = getImagePost(db, postId);
  if (before.igPostedAt) return { already: true, url: before.igUrl };      // a second press never posts twice
  const post = await assertStillApproved(db, postId);
  if (post.slides.length < 2) throw conflict('An Instagram carousel needs at least 2 slides');
  // News goes out only while its sources still say what the post says (as for time-sensitive videos).
  if (post.kind === 'news' && !post.igState?.carouselId) {
    const ids = (post.spec?.sources ?? []).map((s) => s.evidenceId).filter(Boolean);
    const r = await recheck(db, ids);
    if (!ids.length || r.removed.length || r.changed.length || r.unverifiable.length) {
      const msg = `Held: ${r.removed.length} source(s) removed, ${r.changed.length} changed, ${r.unverifiable.length} could not be checked. Read the sources again before approving.`;
      sendBackToReview(db, postId, msg);
      throw conflict(msg, 'Check the sources on the post page, fix the slides if needed, approve again.');
    }
  }
  const token = await getToken({ db, secrets });
  beginPublishing(db, postId);                              // no edit or reject while Instagram takes it
  const shareKey = `imagepost:${postId}`;
  let posted = false;
  let lease = null;                                         // the temporary link, when no tunnel is named on this PC
  try {
    let base = readiness.origin;
    if (!base) {
      log('opening a temporary public link (Cloudflare) so Instagram can fetch the pictures');
      lease = await tunnel.acquire();
      base = lease.origin;
    }
    const imageUrls = post.slides.map((s) => {
      const file = absInMedia(s.jpg);
      return shareUrl(base, createShare(db, { filePath: file, postId: shareKey, ttlMinutes: 120 }), file);
    });
    const res = await publish({
      token: token.access_token, userId: token.user_id, version: settings.publishing.instagram.graphVersion, imageUrls, caption: captionWithTags(post.spec),
      state: post.igState ?? {}, onState: async (s) => { setIgState(db, postId, s); log(`Instagram: ${s.mediaId ? 'published' : s.carouselId ? 'carousel made' : `${s.items.length}/${imageUrls.length} pictures sent`}`); },
      shouldAbort: abortCheck(db),
    });
    markPosted(db, postId, { platform: 'instagram', url: res.permalink ?? null, actor: 'publisher' });
    posted = true;
    log(`Instagram carousel published: ${res.permalink ?? res.mediaId}`);
    return { mediaId: res.mediaId, url: res.permalink };
  } catch (err) {
    // Instagram may already show it (published, not found yet): it stays locked until he checks and marks it.
    if (!err.details?.alreadyPublished) endPublishing(db, postId);
    throw err;
  } finally {
    try {
      revokeShares(db, shareKey);
    } finally {
      lease?.release();                                     // the temporary link closes with the step, whatever happens
    }
    if (!posted) log('Instagram publishing did not finish; press Publish again to resume where it stopped');
  }
}

/** Auto drafts only with an AI that costs nothing (the ₹0 rule): a paid main AI never runs unattended. */
function freeAi(settings) {
  return estimateCallUsd(postAiSettings(settings), { system: 'x'.repeat(6000), user: 'x'.repeat(6000), task: 'imagepost', effort: 'medium' }) === 0;
}

/** Each draft is its own job, so a budget pause or a crash resumes it like any other post being made. */
const queueMake = ({ db, postId }) => enqueue(db, { type: 'imagepost.make', payload: { postId, rewrite: true }, idempotencyKey: `imagepost-make:${postId}`, maxAttempts: 1 });

/** The daily draft: the next kind in rotation (news falls back when there is none), unless enough posts already wait. */
export async function autoDraftImagePosts({ db, settings, log = () => {}, now = new Date(), make = queueMake }) {
  const cfg = settings.imagePosts;
  if (!cfg || cfg.autoDraftPerDay <= 0) return { made: 0, reason: 'off' };
  if (!freeAi(settings)) return { made: 0, reason: 'the main AI is paid: daily drafts only run with a free AI (make posts by hand instead)' };
  const waiting = db.get("SELECT COUNT(*) AS n FROM image_posts WHERE state IN ('review', 'generating')").n;
  if (waiting >= cfg.maxWaitingForReview) return { made: 0, reason: `${waiting} posts already wait for review` };
  const day = Math.floor(new Date(`${localDate(now, settings.publishing.timezone)}T00:00:00Z`).getTime() / 86400_000);
  const made = [];
  for (let i = 0; i < cfg.autoDraftPerDay && waiting + made.length < cfg.maxWaitingForReview; i += 1) {
    const order = cfg.autoKinds.map((_, k) => cfg.autoKinds[(day + i + k) % cfg.autoKinds.length]);
    let post = null;
    for (const kind of order) {
      try {
        post = prepareImagePost(db, settings, { kind, origin: 'auto' });
        break;
      } catch (err) {
        if (err.code !== 'conflict') throw err;            // no fresh news today → the next kind
      }
    }
    if (!post) break;
    await make({ db, postId: post.id });
    made.push(post.id);
    log(`daily image post queued: ${post.kind} "${post.title}"`);
  }
  return { made: made.length, ids: made };
}
