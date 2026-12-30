// Image post jobs: write + draw a post (it then waits for his review), publish an approved post to Instagram, and the
// daily draft. Nothing here approves or publishes by itself: publishing runs only after he presses Publish.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, conflict, MissingRequirementError } from '../core/errors.js';
import { getOps } from '../core/settings.js';
import { localDate, nowIso, parseJson, sleep } from '../core/util.js';
import { cancelJob, enqueue } from '../jobs/queue.js';
import { getAccount } from '../publishing/oauth.js';
import { isFacebookOn } from '../publishing/facebook-switch.js';
import { configIssueNote, instagramPublishCarousel, instagramToken, pictureNotTaken } from '../publishing/instagram.js';
import { picturesOnPage } from '../publishing/page-picture.js';
import { createShare, revokeShares, shareUrl } from '../publishing/shares.js';
import { tunnelOrigin } from '../publishing/share-listener.js';
import { CLOUDFLARED_SETUP_HINT } from '../publishing/quick-tunnel.js';
import { FACEBOOK_PUBLISH_SCOPE, facebookPublishPhotos, facebookToken } from '../publishing/facebook.js';
import { PausedError } from '../publishing/publisher.js';
import { captionWithTags } from './spec.js';
import { clearResolvedNote, rememberPublishFailure, resumeState, savingRefusal } from './publish-notes.js';
import { unconfirmedFacebookSend, unreadableAdvice, unreadableNote } from './publish-status.js';
import { renderImagePost } from './render.js';
import { phoneCheck } from './phone-check.js';
import { creatorFor, shotsFor } from './media.js';
import { aiLabelFor, hasAiPicture, noteAiPicture } from './ai-label.js';
import { postAiSettings, prepareImagePost, writeImagePostSpec } from './generate.js';
import { TEMPLATE_RULES } from './templates/rules.js';
import { absInMedia, assertCarousel, assertGuideOutline, assertNotImported, assertStillApproved, beginPublishing, designToolsOn, endPublishing, failImagePost, getImagePost, markOldCarousel, markPosted, notACarousel, sendBackToReview, setCarouselAside, setFbState, savePhoneCheck, setIgState, specForWrite, writeRender } from './store.js';
import { recheckEvidence } from '../research/evidence.js';
import { estimateCallUsd } from '../ai/llm.js';
import { assertSeenVersion } from './seen.js';

const IG_PUBLISH_SCOPE = 'instagram_business_content_publish';
const RECHECK_RETRY_WAITS_MS = [2000, 5000];   // before the 2nd and 3rd look at a source that could not be checked
const MISSING_RECORD = 'Evidence record is missing'; // src/research/evidence.js recheckEvidence: no page to fetch again

// What he does about a held news post, with the names of the screens (the new look says its own: public/v5/core/place-names.js). A changed source stays
// marked until he says that he looked (research/evidence.js), so a new approval alone never helps; a page that is gone can never pass again.
const LOOK_AND_MARK = 'Open each source link and fix the slides to match the page as it is now. Then, in Ideas → Evidence (or Ideas → More tools → Evidence), press "Flag…" beside the source and save it as "active". Then approve again.';
const REPLACE_SOURCE = 'A page that is gone cannot be checked, so this post cannot go out. Add another page that says the same with Add URL (Research page, or Ideas → More tools), then make a new post from that topic.';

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

/** What is drawn from an AI spec is what will be stored: the post's own format and guide, and the ids only the app gives. */
export const specToDraw = (db, spec, stored) => specForWrite(db, spec, stored);

/**
 * Write (unless only a re-draw is needed) and draw a post; it then waits for his review.
 * A budget pause leaves it "generating" so the job resumes; any other error marks it failed with the reason.
 * Words saved while it draws win: a draw of older words is dropped and the newest are drawn (the queue keeps one job per post,
 * so a save made meanwhile queues no job of its own).
 */
export async function makeImagePost(args) {
  let rewrite = args.rewrite ?? true;
  for (;;) {
    const result = await drawPost({ ...args, rewrite });
    if (!result.newerEdit) return result;
    rewrite = false;                                     // the newest words are stored already: they only need drawing
  }
}

/** The post is still being drawn but its words are no longer the ones `post` held: an edit was saved meanwhile. */
const editedSince = (db, post) => {
  const now = getImagePost(db, post.id);
  return now.state === 'generating' && now.specHash !== post.specHash;
};

async function drawPost({ db, secrets, settings, postId, rewrite = true, instructions = null, shape = null, jobId = null, log = () => {}, callAi, aiReady, phoneDecode, render = renderImagePost }) {
  const post = getImagePost(db, postId);
  assertNotImported(post);                               // his finished artwork is never written or drawn again
  if (post.state !== 'generating') return { skipped: post.state };
  try {
    let spec = post.spec;
    let generation = null;
    if (!spec || rewrite) ({ spec, generation } = await writeImagePostSpec({ db, secrets, settings, post, jobId, instructions, shape, ...(callAi ? { callAi } : {}), ...(aiReady !== undefined ? { aiReady } : {}) }));
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const dir = path.join(paths.media, 'image-posts', post.id, stamp);
    const creator = creatorFor(db, settings);
    const shots = shotsFor(db, spec);
    const { files, issues } = await render({ post: rewrite ? specToDraw(db, spec, post.spec) : spec, settings, dir, creator, shots });
    const { stored: wrote, post: stored } = await writeRender(db, post.id, { spec, files, issues, renderDir: dir, generation, guide: rewrite && spec.guide === true, expectedSpecHash: post.specHash });
    if (!wrote) {                                        // rejected, or edited, while it was being drawn: these pictures belong to nothing
      fs.rmSync(dir, { recursive: true, force: true });
      return editedSince(db, post) ? { newerEdit: true } : { skipped: stored.state };
    }
    noteAiPicture(db, post.id, hasAiPicture(creator, shots));
    pruneOldRenders(post.id, dir);
    // A guide drawn with the design tools on gets its phone check once, now, and it is kept (advice; approve and GET read it).
    // It is advice: if it breaks, the drawn post stays in review and approve makes the check itself.
    if (stored.spec?.guide === true && designToolsOn(db)) {
      try {
        savePhoneCheck(db, stored, await phoneCheck(stored, { settings, ...(phoneDecode ? { decode: phoneDecode } : {}) }));
      } catch (err) {
        log(`phone check skipped for "${stored.title}": ${err.message}`);
      }
    }
    if (editedSince(db, stored)) return { newerEdit: true };   // saved while the check ran, after the queue had been asked for one job already
    log(`image post ready for review: "${stored.title}" (${files.length} slides)${issues.length ? `; check: ${issues.join('; ')}` : ''}`);
    return { postId: post.id, slides: files.length, issues };
  } catch (err) {
    if (!err.paused && err.name !== 'BudgetExceededError') {
      if (editedSince(db, post)) return { newerEdit: true };   // the words this draw began with are not the newest: draw those, never fail them
      failImagePost(db, post.id, err.message);
    }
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
/** Why nothing can go out while the mode is Export only: one plain sentence, with the place named as the Settings page calls it. */
export const POSTING_OFF = 'Posting from the app is off. Turn it on in Settings, under Publishing rules, in the card called When and where: set "How videos go out" to "Post after I approve".';

export function instagramReadiness(db, settings, { origin = tunnelOrigin(), tunnel = null } = {}) {
  const account = getAccount(db, 'instagram');
  const missing = [];
  if (settings.publishing.mode === 'export_only') missing.push(POSTING_OFF);
  if (account.status !== 'connected') missing.push('Instagram is not connected (Publishing → Connect Instagram)');
  else if (!account.scopes.includes(IG_PUBLISH_SCOPE)) missing.push('Instagram was connected without permission to post (Setup → Publishing → Mode: publish_approved, then paste the token again)');
  const via = origin ? 'named' : tunnel?.available() ? 'quick' : null;
  if (!via) missing.push(`Instagram fetches the pictures from a public link, and the free tunnel helper is not on this PC: ${CLOUDFLARED_SETUP_HINT}`);
  return { ready: missing.length === 0, missing, origin, via };
}

/** Unreadable saved progress may hold a post that went out: nothing is sent, and the column is not touched. */
function refuseUnreadable(post, platform) {
  if (post.unreadable.includes(platform)) throw new AppError('conflict', unreadableNote(platform), { status: 409, details: { uncertain: true } });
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

async function publishOnce({ db, secrets, settings, postId, origin = tunnelOrigin(), tunnel = null, log = () => {}, publish = instagramPublishCarousel, getToken = instagramToken, recheck = recheckEvidence, wait = sleep }) {
  // Everything checked before anything is sent: a refusal here is saved for this platform too (publish-notes.js).
  const { already, readiness, post, token, locks } = await savingRefusal(db, postId, 'Instagram', async () => {
    markOldCarousel(db, postId);
    const queued = getImagePost(db, postId);
    assertCarousel(queued);
    assertGuideOutline(queued);
    const ops = getOps(db);
    if (ops.emergencyStop) throw new PausedError('Emergency stop is ON', 'Release it in Operations.');
    if (ops.paused.publishing) throw new PausedError('Publishing is paused', 'Resume it in Operations.');
    const ready = instagramReadiness(db, settings, { origin, tunnel });
    if (!ready.ready) throw new MissingRequirementError(`Instagram publishing is not ready: ${ready.missing.join('; ')}`, ready.missing[0]);
    const before = getImagePost(db, postId);
    if (before.igPostedAt) return { already: { already: true, url: before.igUrl } };   // a second press never posts twice
    refuseUnreadable(before, 'instagram');
    const approved = await assertStillApproved(db, postId);
    if (approved.slides.length < 2) throw conflict('An Instagram carousel needs at least 2 slides');
    // News goes out only while its sources still say what the post says (as for time-sensitive videos). They are read again
    // just before the carousel goes out (beforeSend below): for one that is already prepared, that is the only time.
    if (approved.kind === 'news' && !approved.igState?.carouselId) await holdIfSourcesChanged(db, approved, 'Instagram', recheck, { wait, log });
    const access = await getToken({ db, secrets });
    // An approved post is locked while Instagram takes it (no edit or reject); one already live elsewhere (Facebook, or
    // marked posted on YouTube) is locked against edits anyway and goes on as it is (as Facebook publishing does).
    // Pass the hash so beginPublishing stops if the post was re-approved (new hash) between our read and the lock:
    // we must not publish an older snapshot under a newer caption or with different slides.
    const lock = approved.state !== 'published';
    if (lock) beginPublishing(db, postId, approved.approvedHash);
    return { readiness: ready, post: approved, token: access, locks: lock };
  });
  if (already) return already;
  const shareKey = `imagepost:${postId}`;
  // A request to make the carousel public went out and Instagram never clearly refused it.
  const mayBeLive = () => Boolean(getImagePost(db, postId).igState?.sendingAt);
  const beforeSend = async () => {
    if (post.kind === 'news') await holdIfSourcesChanged(db, post, 'Instagram', recheck, { wait, log, carousel: mayBeLive() ? 'unsure' : 'unsent' });
    const now = getImagePost(db, postId);
    if (now.igPostedAt || now.approvedHash !== post.approvedHash) throw conflict('Not sent to Instagram: the post changed while it was being published', 'Look at the post again.');
  };
  let posted = false;
  let lease = null;                                         // the temporary link, when no tunnel is named on this PC
  let photos = null;                                        // or unpublished photos on his Facebook Page, tried before that link
  const files = post.slides.map((s) => absInMedia(s.jpg));
  const send = (imageUrls) => publish({
    token: token.access_token, userId: token.user_id, version: settings.publishing.instagram.graphVersion, imageUrls, caption: captionWithTags(post.spec),
    aiLabel: aiLabelFor(db, settings, post), state: resumeState(getImagePost(db, postId).igState), onState: async (s) => { setIgState(db, postId, s); log(`Instagram: ${s.mediaId ? 'published' : s.sendingAt ? 'publishing the carousel' : s.carouselId ? 'carousel made' : `${s.items.length}/${imageUrls.length} pictures sent`}`); },
    shouldAbort: abortCheck(db), beforeSend,
  });
  const throughPage = async () => {
    const { items = [], carouselId } = post.igState ?? {};
    photos = await picturesOnPage({ db, secrets, settings, files: files.map((f, i) => (carouselId || i < items.length ? null : f)), log });
    return photos && send(photos.urls).catch((err) => {
      const now = getImagePost(db, postId).igState ?? {};
      // Only about the pictures, before there is a carousel: nothing can be live, so the link may give them instead.
      if (now.carouselId || now.sendingAt || now.mediaId || !(pictureNotTaken(err) || err.details?.containerFailed)) throw err;
      if (err.details?.containerFailed) setIgState(db, postId, { ...now, items: [] });       // a picture it could not take never recovers
      log(`Instagram did not take a picture from your Facebook Page (${err.message})`);
      return null;
    });
  };
  const throughLink = async () => {
    let base = readiness.origin;
    if (!base) {
      log('opening a temporary public link (Cloudflare) so Instagram can fetch the pictures; a new link can take a few minutes to start working');
      // Pause during the wait must not park this job: nothing releases a parked imagepost.publish, so it fails instead.
      lease = await tunnel.acquire().catch((err) => {
        if (!err.paused) throw err;
        throw new AppError('link_wait_paused', err.message, { hint: 'Resume publishing in Operations, then press Publish again.' });
      });
      base = lease.origin;
    }
    return send(files.map((file) => shareUrl(base, createShare(db, { filePath: file, postId: shareKey, ttlMinutes: 120 }), file)));
  };
  try {
    const res = (readiness.origin ? null : await throughPage()) ?? await throughLink();
    markPosted(db, postId, { platform: 'instagram', url: res.permalink ?? null, actor: 'publisher' });
    clearResolvedNote(db, postId, 'Instagram');
    posted = true;
    log(`Instagram carousel published: ${res.permalink ?? res.mediaId}`);
    // Live, but Instagram dropped part of it (most often the caption): the post page must say so (it stays published).
    const issue = configIssueNote(res.configIssue);
    if (issue) {
      db.run('UPDATE image_posts SET last_error = ?, updated_at = ? WHERE id = ?', issue, nowIso(), postId);
      log(issue);
    }
    return { mediaId: res.mediaId, url: res.permalink, configIssue: res.configIssue ?? null };
  } catch (err) {
    // Instagram may already show it (published, not found yet): it stays locked until he checks and marks it.
    if (locks && !err.details?.alreadyPublished) endPublishing(db, postId);
    const unsure = mayBeLive();
    if (err.details?.containerExpired && !unsure) setCarouselAside(db, postId);   // Instagram says it never went out and never will: the next Publish makes a new one
    rememberPublishFailure(db, postId, 'Instagram', err, { mayBeLive: unsure });
    throw err;
  } finally {
    try {
      revokeShares(db, shareKey);
    } finally {
      lease?.release();                                     // the temporary link closes with the step, whatever happens
      await photos?.release();                              // and the Page's photos are deleted
    }
    if (!posted) log('Instagram publishing did not finish; press Publish again to resume where it stopped');
  }
}

/**
 * A news post goes out only while its sources still say what the post says. When one changed it goes back to his
 * review, unless it is already live on Instagram or Facebook (then it stays as it is and only this platform is skipped).
 * `carousel`: one is prepared on Instagram. An 'unsent' one is set aside with the hold; an 'unsure' one (it may be live)
 * stays with the post, which then waits for his look at the profile.
 */
async function holdIfSourcesChanged(db, post, platformName, recheck, { wait, log, carousel = null }) {
  const ids = (post.spec?.sources ?? []).map((s) => s.evidenceId).filter(Boolean);
  // Nothing saved to check against (a hand-made post): say so, instead of "0 removed, 0 changed" and a bounce to review.
  if (!ids.length) throw conflict(`Not sent to ${platformName}: this news post has no saved source, so the app cannot check it before posting`, 'Add the news pages with Add URL (Research page, or Ideas → More tools), then make the post from that topic.');
  let r = await recheck(db, ids);
  // A page that only could not be checked (slow site, Cloudflare, rate limit) is asked again before the post is held;
  // a failed fetch leaves its saved text as it was, so a retry still compares against what was approved.
  // A missing evidence record never comes back by waiting: it is not asked again and holds the post with the rest.
  const missing = r.unverifiable.filter((u) => u.reason === MISSING_RECORD);
  r = { ...r, unverifiable: r.unverifiable.filter((u) => u.reason !== MISSING_RECORD) };
  for (const ms of RECHECK_RETRY_WAITS_MS) {
    if (r.removed.length || r.changed.length || !r.unverifiable.length) break;
    log(`${r.unverifiable.length} source(s) could not be checked; trying again in ${ms / 1000} s`);
    await wait(ms);
    const again = await recheck(db, r.unverifiable.map((u) => u.id));
    r = { ...again, ok: [...(r.ok ?? []), ...(again.ok ?? [])] };
  }
  r = { ...r, unverifiable: [...missing, ...r.unverifiable] };
  if (!r.removed.length && !r.changed.length && !r.unverifiable.length) return;
  // A page that was gone and answers again comes with a reason (its mark still stands): it needs his look, not another page.
  const gone = r.removed.filter((s) => !s.reason);
  const marked = r.removed.length - gone.length + r.changed.length;
  // 9 Dec: only the parts that happened ("0 removed, 0 changed" said nothing), and exactly what to do.
  const what = [
    gone.length ? `${gone.length} source page(s) no longer online` : null,
    marked ? `${marked} source page(s) changed` : null,
    r.unverifiable.length ? `${r.unverifiable.length} source(s) could not be checked` : null,
  ].filter(Boolean).join(', ');
  const todo = gone.length ? REPLACE_SOURCE : marked ? LOOK_AND_MARK : null;
  if (carousel === 'unsure') throw new AppError('conflict', `Not sent to ${platformName}: ${what} since it was approved, and an earlier try may have posted it. ${unreadableAdvice('instagram')}`, { status: 409, details: { uncertain: true } });
  const note = [`Held: ${what}. Nothing was sent.`, todo].filter(Boolean).join(' ');
  const held = db.tx(() => {
    const back = sendBackToReview(db, post.id, note);
    if (back && carousel) setCarouselAside(db, post.id);
    return back;
  });
  if (held) {
    throw conflict(note, todo ? null : 'Open each source link on the post page. If it still says what the slides say, approve again: the app checks the sources again before posting.');
  }
  throw conflict(`Not sent to ${platformName}: ${what} since it was approved. It is already live elsewhere, so it stays as it is.`, 'Make a new post with the current facts if it still matters.');
}

/** Everything Facebook publishing needs (no public link: the pictures go up as files). */
export function facebookReadiness(db, settings) {
  const account = getAccount(db, 'facebook');
  const missing = [];
  if (settings.publishing.mode === 'export_only') missing.push(POSTING_OFF);
  if (account.status !== 'connected') missing.push('Your Facebook Page is not connected (Publishing → Facebook → Paste a token)');
  else if (!account.scopes.includes(FACEBOOK_PUBLISH_SCOPE)) missing.push('The Facebook token has no permission to post (pages_manage_posts): paste a new one');
  if (!isFacebookOn(db)) missing.push('Post to Facebook is off (Settings > Accounts: turn it on)');
  return { ready: missing.length === 0, missing };
}

const fbInFlight = new Set();

/**
 * His "Send to Facebook again": the one way to send a post whose earlier send Facebook never confirmed. `sentAt` names
 * the send he looked at, so an old page cannot confirm a newer one. The permission rides on one new job: a waiting or
 * running job is refused out loud (enqueue would return it and drop the permission), a parked one is replaced.
 */
export function requestFacebookSendAgain(db, settings, postId, { sentAt, expectedHash }) {
  return db.tx(() => {
    const post = getImagePost(db, postId);
    assertSeenVersion(post, expectedHash);
    if (post.fbPostedAt) throw conflict('This post is already on Facebook');
    if (!['approved', 'publishing', 'published'].includes(post.state)) throw conflict('Approve the post first');
    assertCarousel(post);
    assertGuideOutline(post);
    const open = unconfirmedFacebookSend(post);
    if (!open) throw conflict('Send to Facebook again is not needed for this post', 'Use Publish to Facebook.');
    if (open.sentAt !== sentAt) throw conflict('This post was sent to Facebook again since you looked', 'Reload the page, then check your Facebook Page again.');
    const readiness = facebookReadiness(db, settings);
    if (!readiness.ready) throw conflict(`Facebook publishing is not ready: ${readiness.missing.join('; ')}`, readiness.missing[0]);
    const active = db.all("SELECT id, status FROM jobs WHERE type = 'imagepost.publish_facebook' AND status IN ('queued', 'running', 'paused') AND json_extract(payload_json, '$.postId') = ?", postId);
    if (active.some((j) => j.status !== 'paused')) throw conflict('Facebook publishing is already running for this post', 'Wait for it to finish.');
    for (const parked of active) cancelJob(db, parked.id);
    const job = enqueue(db, { type: 'imagepost.publish_facebook', payload: { postId, sendAgain: { sentAt } }, idempotencyKey: `imagepost-publish-facebook:${postId}`, allowRepeat: true, maxAttempts: 1 });
    db.audit('owner', 'imagepost.facebook_send_again', postId, { jobId: job.id, sentAt });
    return job;
  });
}

/** A job's "send again" permission, removed as it is read: one run has it; a resume or any later run does not. */
export function takeSendAgain(db, jobId) {
  return db.tx(() => {
    const row = db.get("SELECT json_extract(payload_json, '$.sendAgain') AS permission FROM jobs WHERE id = ?", jobId);
    if (!row?.permission) return null;
    db.run("UPDATE jobs SET payload_json = json_remove(payload_json, '$.sendAgain') WHERE id = ?", jobId);
    return parseJson(row.permission);
  });
}

/** Publish an approved post to the Facebook Page as one post with all its pictures, resuming any earlier attempt. */
export async function publishImagePostFacebook(args) {
  if (fbInFlight.has(args.postId)) throw conflict('This post is already being published to Facebook', 'Wait for it to finish.');
  fbInFlight.add(args.postId);
  try {
    return await publishFacebookOnce(args);
  } finally {
    fbInFlight.delete(args.postId);
  }
}

async function publishFacebookOnce({ db, secrets, settings, postId, sendAgain = null, log = () => {}, publish = facebookPublishPhotos, getToken = facebookToken, recheck = recheckEvidence, wait = sleep }) {
  const { already, post, token, locks, confirmed } = await savingRefusal(db, postId, 'Facebook', async () => {
    markOldCarousel(db, postId);
    const queued = getImagePost(db, postId);
    assertCarousel(queued);
    assertGuideOutline(queued);
    const ops = getOps(db);
    if (ops.emergencyStop) throw new PausedError('Emergency stop is ON', 'Release it in Operations.');
    if (ops.paused.publishing) throw new PausedError('Publishing is paused', 'Resume it in Operations.');
    const readiness = facebookReadiness(db, settings);
    if (!readiness.ready) throw new MissingRequirementError(`Facebook publishing is not ready: ${readiness.missing.join('; ')}`, readiness.missing[0]);
    const before = getImagePost(db, postId);
    if (before.fbPostedAt) return { already: { already: true, url: before.fbUrl } };   // a second press never posts twice
    refuseUnreadable(before, 'facebook');
    const approved = await assertStillApproved(db, postId, { platform: 'facebook' });
    if (!approved.slides.length) throw conflict('This post has no pictures');
    if (approved.slides.length < 2) throw notACarousel();   // a spec of 2 or more slides with only 1 picture drawn
    // His "send again" counts only for the very send he confirmed; it may send, so news is checked like a first send.
    const again = Boolean(sendAgain) && unconfirmedFacebookSend(approved)?.sentAt === sendAgain.sentAt;
    if (approved.kind === 'news' && (again || (!approved.fbState?.postSent && !approved.fbState?.postId))) await holdIfSourcesChanged(db, approved, 'Facebook', recheck, { wait, log });
    const access = await getToken({ db, secrets });
    // A post already live elsewhere is locked against edits anyway; an approved one is locked while Facebook takes it.
    // Pass the hash so beginPublishing stops if the post was re-approved between our read and the lock.
    const lock = approved.state !== 'published';
    if (lock) beginPublishing(db, postId, approved.approvedHash);
    return { post: approved, token: access, locks: lock, confirmed: again };
  });
  if (already) return already;
  // W0.5: the switch may have been turned off while the token was fetched: the last moment before anything is sent.
  if (!isFacebookOn(db)) {
    if (locks) endPublishing(db, postId);
    throw new MissingRequirementError('Post to Facebook is off', 'Turn it on in Settings > Accounts, then press Publish again.');
  }
  let posted = false;
  try {
    const res = await publish({
      token: token.page_token, pageId: token.page_id, version: settings.publishing.facebook.graphVersion,
      files: post.slides.map((s) => absInMedia(s.jpg)), caption: captionWithTags(post.spec), state: resumeState(post.fbState),
      onState: async (s) => { setFbState(db, postId, s); log(`Facebook: ${s.postId ? 'posted' : s.postSent ? 'post sent' : `${s.photoIds.length}/${post.slides.length} pictures sent`}`); },
      shouldAbort: abortCheck(db), sendAgain: confirmed,
    });
    markPosted(db, postId, { platform: 'facebook', url: res.permalink ?? null, actor: 'publisher' });
    clearResolvedNote(db, postId, 'Facebook');
    posted = true;
    log(`Facebook post published: ${res.permalink ?? res.postId}`);
    return { postId: res.postId, url: res.permalink };
  } catch (err) {
    // Whatever Facebook already has is saved (fb_state): editing stays blocked once the post itself went out.
    if (locks) endPublishing(db, postId);
    rememberPublishFailure(db, postId, 'Facebook', err);
    throw err;
  } finally {
    if (!posted) log('Facebook publishing did not finish; press Publish again to resume where it stopped');
  }
}

/**
 * Enqueue Instagram and/or Facebook publishing jobs together from one Publish action.
 * Only platforms that are ready AND not yet posted are included; already-posted platforms are silently
 * skipped (pressing "Publish everywhere" again is safe). The two jobs use separate idempotency keys and
 * run independently: a failure of one never cancels the other, and re-pressing never posts twice.
 *
 * @param {object} db
 * @param {object} settings
 * @param {string} postId
 * @param {{ origin?: string|null, tunnel?: object|null }} [opts]
 * @returns {{ platforms: string[], ig?: object, fb?: object }}
 */
export function publishImagePostAll(db, settings, postId, { origin = tunnelOrigin(), tunnel = null, expectedHash } = {}) {
  const post = getImagePost(db, postId);
  assertSeenVersion(post, expectedHash);
  if (!['approved', 'published', 'publishing'].includes(post.state)) throw conflict('Approve the post first');
  assertCarousel(post);
  assertGuideOutline(post);

  const ig = instagramReadiness(db, settings, { origin, tunnel });
  const fb = facebookReadiness(db, settings);

  const platforms = [];
  if (!post.igPostedAt && ig.ready) platforms.push('instagram');
  if (!post.fbPostedAt && fb.ready) platforms.push('facebook');

  if (!platforms.length) {
    if (post.igPostedAt && post.fbPostedAt) throw conflict('The post is already published everywhere');
    const reasons = [];
    if (!post.igPostedAt && !ig.ready) reasons.push(ig.missing[0] ?? 'Instagram not ready');
    if (!post.fbPostedAt && !fb.ready) reasons.push(fb.missing[0] ?? 'Facebook not ready');
    throw new MissingRequirementError(reasons.join('; ') || 'No platform is ready to publish', reasons[0] ?? null);
  }

  const result = { platforms };
  if (platforms.includes('instagram')) {
    result.ig = enqueue(db, { type: 'imagepost.publish', payload: { postId }, idempotencyKey: `imagepost-publish:${postId}`, allowRepeat: true, maxAttempts: 1 });
  }
  if (platforms.includes('facebook')) {
    result.fb = enqueue(db, { type: 'imagepost.publish_facebook', payload: { postId }, idempotencyKey: `imagepost-publish-facebook:${postId}`, allowRepeat: true, maxAttempts: 1 });
  }
  return result;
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
      // his template for posts, unless it does not suit this kind (Breaking News is only for news): then Auto
      const wanted = TEMPLATE_RULES[cfg.template]?.kinds.includes(kind) ? cfg.template : 'auto';
      try {
        post = prepareImagePost(db, settings, { kind, origin: 'auto', template: wanted });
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
