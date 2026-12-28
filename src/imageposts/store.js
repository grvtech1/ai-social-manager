// Image posts in the database. He approves the exact pictures and caption: the approval is a hash over the spec and
// every slide JPEG, re-checked against the files on disk; any later change (caption, slide text, a file) takes it back.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { canonicalJson, newId, nowIso, parseJson, sha256, sha256File } from '../core/util.js';
import { answeredByApproval, PLATFORM_NAME, unreadableAdvice } from './publish-status.js';
import { getSettings } from '../core/settings.js';
import { TEMPLATE_IDS, captionWithTags, slideText, validateImagePost } from './spec.js';
import { documentRevisions, ensureSlideIds, keepOwnKeys, MAX_UNDO, mergeGeneration } from './document.js';
import { MIN_CONTRAST, PHONE_MIN_PX } from './phone-floor.js';
import { slideRefsForPost } from './slides.js';
import { guideHardIssues } from './guide.js';
import { flagSpec } from '../content/hook-answer.js';
import { angleOf } from './hooks.js';
import { insideDir } from '../core/safe-paths.js';
import { assertSeenVersion } from './seen.js';

const PUBLIC_LINK = /^https:\/\/[^\s"'<>]+$/i;

/** A saved publish record: {} when nothing is saved, null when what is saved cannot be read as one. */
export function readState(json) {
  if (!json) return {};
  const value = parseJson(json);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

/**
 * Where a post came from, as far as its pictures go: null (made by the app), 'legacy_unverified' (filed by the old
 * importer: no manifest to prove the files), 'saved_unchecked' (saved by the checked import, checks still to run or
 * failed) or 'verified' (saved and the checks passed). Anything but null is a frozen design: see assertNotImported.
 */
export function importStatusOf(generation) {
  if (!generation?.import) return generation?.method === 'import' ? 'legacy_unverified' : null;
  return generation.import.checks === 'passed' ? 'verified' : 'saved_unchecked';
}

function decode(row) {
  const generation = parseJson(row.generation_json, null);
  const spec = parseJson(row.spec_json, null);
  return {
    id: row.id,
    kind: row.kind,
    template: row.template ?? 'classic',
    title: row.title,
    state: row.state,
    origin: row.origin,
    topicId: row.topic_id,
    theme: row.theme,
    evidenceIds: parseJson(row.evidence_ids_json, []),
    spec,
    // Only a row whose spec says so has a format (an old row reads exactly as it did); readers use post.format ?? 'carousel'.
    ...(spec?.format ? { format: spec.format } : {}),
    specHash: row.spec_hash,
    renderDir: row.render_dir,
    slides: parseJson(row.slides_json, []),
    renderIssues: parseJson(row.render_issues_json, []),
    approvedHash: row.approved_hash,
    approvedAt: row.approved_at,
    igState: row.ig_state_json ? readState(row.ig_state_json) : null,
    igPostedAt: row.ig_posted_at,
    igUrl: row.ig_url,
    ytPostedAt: row.yt_posted_at,
    ytUrl: row.yt_url,
    fbState: row.fb_state_json ? readState(row.fb_state_json) : null,
    // Platforms whose saved progress cannot be read: it may hold a post that went out, so it never means "nothing sent".
    unreadable: [['instagram', row.ig_state_json], ['facebook', row.fb_state_json]].filter(([, json]) => readState(json) === null).map(([platform]) => platform),
    fbPostedAt: row.fb_posted_at,
    fbUrl: row.fb_url,
    generation,
    importStatus: importStatusOf(generation),
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The design tools are on (settings imagePosts.designTools): ids, undo history and approval snapshots are written only then. */
export const designToolsOn = (db) => getSettings(db).imagePosts.designTools === true;

/** A spec a caller wants stored, as the app writes it: the app's own keys come from the stored post; ids are minted only while the design tools are on. */
export function specForWrite(db, spec, stored) {
  const own = keepOwnKeys(spec, stored);
  return designToolsOn(db) ? ensureSlideIds(own, stored?.slides) : own;
}

export function getImagePost(db, id) {
  const row = db.get('SELECT * FROM image_posts WHERE id = ?', id);
  if (!row) throw notFound(`Image post ${id}`);
  return decode(row);
}

export function listImagePosts(db, { state = null, limit = 100 } = {}) {
  const rows = state
    ? db.all('SELECT * FROM image_posts WHERE state = ? ORDER BY created_at DESC LIMIT ?', state, limit)
    : db.all('SELECT * FROM image_posts ORDER BY created_at DESC LIMIT ?', limit);
  return rows.map(decode);
}

export function createImagePost(db, { kind, title, origin = 'manual', topicId = null, theme = null, evidenceIds = [], template = 'classic' }) {
  if (!TEMPLATE_IDS.includes(template)) throw invalid(`template must be one of ${TEMPLATE_IDS.join(', ')}`);
  const id = newId('ip');
  const now = nowIso();
  db.run(
    `INSERT INTO image_posts (id, kind, title, state, origin, topic_id, theme, evidence_ids_json, template, created_at, updated_at)
     VALUES (?, ?, ?, 'generating', ?, ?, ?, ?, ?, ?, ?)`,
    id, kind, String(title).slice(0, 120), origin, topicId, theme, JSON.stringify(evidenceIds), template, now, now,
  );
  db.audit('system', 'imagepost.create', id, { kind, origin, topicId, theme, template });
  return getImagePost(db, id);
}

/** A slide file must be inside data/media (the only folder the app serves and shares); stored relative to it. */
function relInMedia(file) {
  const root = path.resolve(paths.media);
  const abs = path.resolve(String(file ?? ''));
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw invalid(`Slide file is not inside data/media: ${file}`);
  return rel.split(path.sep).join('/');
}

/** A stored slide path (a restored backup can bring any value) as a file inside data/media; anything else is refused. */
export function absInMedia(rel) {
  const abs = path.join(paths.media, ...String(rel).split('/'));
  if (!insideDir(paths.media, abs)) throw invalid('This slide file is not inside data/media');
  return abs;
}

/** The rendered slides of a valid spec: the post goes to review (any old approval is gone with the old pictures). Returns the post. */
export async function setRender(db, id, args) {
  return (await writeRender(db, id, args)).post;
}

/**
 * setRender, saying whether it stored: { stored, post }. With `expectedSpecHash` (null while the post has no spec yet) the pictures
 * are stored only if the post still holds the spec the draw started from: an edit made during the draw wins (stored: false, the
 * post as it is now). Without it the write is as it always was.
 */
export async function writeRender(db, id, { spec: written, files, issues = [], renderDir = null, generation = null, guide = false, expectedSpecHash }) {
  const post = getImagePost(db, id);
  const drawn = written?.template ?? 'classic';
  if (drawn !== post.template) throw invalid(`The slides are in the ${drawn} template, but this post is made in ${post.template}`);
  // a short guide the app has just written and checked: its marker is the app's own, so it is given here (never taken from the spec)
  const spec = written ? specForWrite(db, written, guide ? { ...post.spec, guide: true } : post.spec) : written;
  const checked = validateImagePost(spec);
  if (!checked.ok) throw invalid(`The post is not valid: ${checked.issues.join('; ')}`);
  const value = checked.value;
  // A post whose slides have ids names each drawn picture by its slide (the Sources page: 'sources'); one without ids is recorded as before.
  const refs = value.slides.some((s) => s.id) ? slideRefsForPost(value) : [];
  const slides = [];
  for (const [i, f] of files.entries()) {
    slides.push({ png: relInMedia(f.png), jpg: relInMedia(f.jpg), sha256: await sha256File(f.jpg), pngSha256: await sha256File(f.png), type: f.type ?? null, ...(refs[i] ? { id: refs[i] } : {}) });
  }
  // Only a post still being made takes the new pictures: one he rejected meanwhile stays rejected, and one edited meanwhile keeps the newer words.
  const guarded = expectedSpecHash !== undefined;
  const r = db.run(
    `UPDATE image_posts SET spec_json = ?, spec_hash = ?, title = ?, slides_json = ?, render_issues_json = ?, render_dir = ?, generation_json = COALESCE(?, generation_json),
       state = 'review', approved_hash = NULL, approved_at = NULL, last_error = NULL, updated_at = ? WHERE id = ? AND state = 'generating'${guarded ? ' AND spec_hash IS ?' : ''}`,
    JSON.stringify(value), sha256(canonicalJson(value)), value.title, JSON.stringify(slides), JSON.stringify(issues),
    renderDir ? relInMedia(renderDir) : null, generation ? JSON.stringify(mergeGeneration(post.generation, generation, { rewrite: true })) : null, nowIso(), id,
    ...(guarded ? [expectedSpecHash] : []),
  );
  return { stored: Number(r.changes ?? 0) > 0, post: getImagePost(db, id) };
}

/** An imported design is his finished artwork: its slides are never changed or drawn again here (copy it to a template). */
export function assertNotImported(post) {
  if (post.importStatus) throw conflict('This is an imported design, so its slides cannot be changed here', 'Copy it to a template to make a version you can edit.');
}

/** The one refusal for a post that is not a carousel (a single, or one picture): the check below and the picture count at publish time. */
export const notACarousel = () => conflict('A single picture is not a carousel', 'Post it yourself, or make a carousel of 2 or more pictures.');

/**
 * Only a carousel goes to Instagram or Facebook: refused when the spec says it is a single (read raw, whatever else it
 * holds) or when it has fewer than 2 pictures. A carousel still being drawn counts its spec slides, so it is not refused
 * here. Pure, and always on (it is not behind the design-tools setting).
 */
export function assertCarousel(post) {
  const pictures = Math.max(post.spec?.slides?.length ?? 0, post.slides?.length ?? 0);
  if (post.spec?.format === 'single' || pictures < 2) throw notACarousel();
}

/**
 * A short guide (the app's own marker) whose outline is broken goes nowhere: the first miss is the answer, the others its hint.
 * Pure, and always on (not behind the design-tools setting). A post without the marker is never checked.
 */
export function assertGuideOutline(post) {
  if (post.spec?.guide !== true) return;
  const [first, ...rest] = guideHardIssues(post.spec);
  if (first) throw conflict(first.sentence, rest.length ? rest.map((i) => i.sentence).join(' ') : null);
}

/** Facebook may already have the post: its request went out, or it came back. */
const facebookStarted = (post) => Boolean(post.fbState?.postSent || post.fbState?.postId);

function assertEditable(post) {
  if (post.state === 'published' || post.igState?.mediaId || post.fbState?.postId) throw conflict('This post is already published', 'Make a new post instead.');
  const [lost] = post.unreadable;
  if (lost) throw conflict(`The saved ${PLATFORM_NAME[lost]} publishing progress of this post cannot be read, so it cannot be changed`, unreadableAdvice(lost));
  if (post.state === 'publishing' || post.igState?.carouselId) throw conflict('Instagram publishing has started for this post', 'Wait for it to finish (Posts → this post).');
  if (facebookStarted(post)) throw conflict('Facebook publishing has started for this post', 'Check your Facebook Page, then mark it as posted or use Send to Facebook again (Posts → this post).');
}

// Pictures a platform already took before the post itself was made belong to the old version: any edit drops them,
// so the next Publish sends the new pictures (never old pictures under a new caption).
const DROP_UNFINISHED = `ig_state_json = CASE WHEN json_extract(ig_state_json, '$.carouselId') IS NULL THEN NULL ELSE ig_state_json END,
       fb_state_json = CASE WHEN json_extract(fb_state_json, '$.postSent') IS NULL AND json_extract(fb_state_json, '$.postId') IS NULL THEN NULL ELSE fb_state_json END`;

/** Lock an approved post while it goes to Instagram: no caption, slide or approval change can slip in.
 * `expectedApprovedHash` is the hash that was read just before this call; if the post was re-approved
 * (new hash) between the read and the lock, 0 rows change and publishing is stopped — the caller must
 * re-read the post and start again so the new snapshot (not the old one) is what goes out. */
export function beginPublishing(db, id, expectedApprovedHash) {
  const r = db.run(
    `UPDATE image_posts SET state = 'publishing', updated_at = ? WHERE id = ? AND state IN ('approved', 'publishing') AND approved_hash = ?`,
    nowIso(), id, expectedApprovedHash,
  );
  if (!r.changes) throw conflict('The post changed after it was approved — approve it again to publish', 'Look at the post again; a new version may be waiting for your approval.');
}

/** Publishing stopped before Instagram had the post: back to approved (it can be published again). */
export function endPublishing(db, id) {
  db.run(`UPDATE image_posts SET state = 'approved', updated_at = ? WHERE id = ? AND state = 'publishing'`, nowIso(), id);
}

/**
 * Something it relied on changed (a news source): it needs his eyes again before it goes anywhere. A post already
 * marked posted on YouTube but not yet on Instagram or Facebook goes back too (its YouTube mark stays); one already on
 * Instagram or Facebook stays as it is. True when it went back.
 */
export function sendBackToReview(db, id, reason) {
  const r = db.run(`UPDATE image_posts SET state = 'review', approved_hash = NULL, approved_at = NULL, last_error = ?, updated_at = ?
     WHERE id = ? AND (state IN ('approved', 'publishing') OR (state = 'published' AND ig_posted_at IS NULL AND fb_posted_at IS NULL))`, String(reason).slice(0, 500), nowIso(), id);
  return Number(r.changes ?? 0) > 0;
}

/**
 * A carousel made before the app kept the mark `sendingAt` (publishing/instagram.js) gets one, before anything can change what tells how its last
 * try ended. Only a try that clearly failed counts as "never sent": stopped in the middle, an unclear answer, or no record at all may be live.
 */
export function markOldCarousel(db, id) {
  const { state, igState } = getImagePost(db, id);
  if (!igState?.carouselId || igState.mediaId || 'sendingAt' in igState) return;
  const mayBeLive = state === 'publishing' || !igState.failure || igState.failure.check;
  setIgState(db, id, { ...igState, sendingAt: mayBeLive ? 'unknown' : null });
}

/**
 * Instagram itself said that this prepared carousel is not published: the post lets go of it, so it can be edited and the
 * next Publish makes a new one. Its ids stay in the audit log.
 */
export function setCarouselAside(db, id) {
  const { failure: _old, ...carousel } = getImagePost(db, id).igState ?? {};
  db.run('UPDATE image_posts SET ig_state_json = NULL, updated_at = ? WHERE id = ?', nowIso(), id);
  db.audit('system', 'imagepost.carousel_set_aside', id, carousel);
}

/** A single picture goes out only with its short description (alt text); a post that is not a single needs none. */
/** Instagram takes 2,200 characters with the hashtags; a caption over it is refused only when posting, so Approve refuses it first. */
const INSTAGRAM_CAPTION_MAX = 2200;
export function assertCaptionFits(post) {
  if (!post.spec) return;
  const n = captionWithTags(post.spec).length;
  if (n > INSTAGRAM_CAPTION_MAX) throw conflict(`The caption with its hashtags is too long for Instagram: ${n.toLocaleString('en-US')} of 2,200 characters`, 'Shorten the caption or remove a hashtag, then approve.');
}

export function assertAltText(post) {
  if (post.spec?.format === 'single' && !post.spec.altText?.trim()) throw conflict('Add a short description first.', 'Say what the picture shows, in a few words.');
}

/** New caption or hashtags (and, for a single picture, its short description): the pictures stay, the approval does not. */
export function updateCaption(db, id, { caption, hashtags, altText }) {
  const post = getImagePost(db, id);
  assertEditable(post);
  // Its pictures are cleared and a draw is on the way: a caption saved now would send it to review with no pictures.
  if (post.state === 'generating') throw conflict('This post is still being drawn', 'Wait for it to finish, then save the caption.');
  if (!post.spec) throw conflict('This post has no slides yet');
  if (altText !== undefined && post.spec.format !== 'single') throw invalid('Only a single picture has a short description.');
  const checked = validateImagePost({ ...post.spec, caption, hashtags, ...(altText === undefined ? {} : { altText }) });
  if (!checked.ok) throw invalid(`The caption is not valid: ${checked.issues.join('; ')}`);
  db.run(`UPDATE image_posts SET spec_json = ?, spec_hash = ?, state = 'review', approved_hash = NULL, approved_at = NULL, ${DROP_UNFINISHED}, updated_at = ? WHERE id = ?`,
    JSON.stringify(checked.value), sha256(canonicalJson(checked.value)), nowIso(), id);
  db.audit('owner', 'imagepost.caption', id, {});
  return getImagePost(db, id);
}

/**
 * Store a checked spec and send the post back to be drawn: the old pictures and approval go. The undo list is saved in the
 * same write: `history` is the new list; `entry` is the step to add (none when the spec is the same as the stored one);
 * `forget` drops a list the new spec no longer follows (an edit made while the design tools were off). A hook he chose that no slide answers any more is flagged
 * payoff_deleted (never changed for him); a cover hook he typed is recorded as his pick, on the revision he edited.
 */
function writeSpec(db, post, spec, { history = null, entry = null, forget = false, byOwner }) {
  const ctx = { kind: post.kind, template: post.template };
  const previous = post.spec?.slides?.[0]?.type === 'cover' ? post.spec.slides[0].hook : null;
  const checked = validateImagePost(flagSpec({ ...spec, ...ctx }, { contentRevision: post.specHash ?? 0, angleOf: (hook) => angleOf(hook, ctx), byOwner, previous }));
  if (!checked.ok) throw invalid(`The post is not valid: ${checked.issues.join('; ')}`);
  const hash = sha256(canonicalJson(checked.value));
  const same = hash === post.specHash;
  const list = entry && !same ? [...undoList(post), entry].slice(-MAX_UNDO) : history;
  const { undo: _old, ...withoutUndo } = post.generation ?? {};
  const kept = list ? mergeGeneration(post.generation, { undo: list }, { rewrite: false }) : forget && !same && post.generation && 'undo' in post.generation ? withoutUndo : null;
  const generation = kept ? JSON.stringify(kept) : null;
  db.run(`UPDATE image_posts SET spec_json = ?, spec_hash = ?, title = ?, slides_json = '[]', state = 'generating', approved_hash = NULL, approved_at = NULL, generation_json = COALESCE(?, generation_json), ${DROP_UNFINISHED}, updated_at = ? WHERE id = ?`,
    JSON.stringify(checked.value), hash, checked.value.title, generation, nowIso(), post.id);
}

const undoList = (post) => (Array.isArray(post.generation?.undo) ? post.generation.undo : []);

/** New slide text: the old pictures no longer match, so the post waits for a new render. `action` names the change in the undo list. */
export function updateSpec(db, id, spec, { action = 'edit' } = {}) {
  const post = getImagePost(db, id);
  assertEditable(post);
  assertNotImported(post);
  // Same kind and template as the post was made in: an edit changes words, never the look. With the design tools on, the post
  // keeps the last few versions of its spec (the undo list); saving them never changes the spec hash or the approval. An edit made
  // while they are off is not recorded, so the list is dropped: a later undo must not jump back over it.
  const on = designToolsOn(db);
  const entry = post.spec && on ? { at: nowIso(), action, specHash: post.specHash, spec: post.spec } : null;
  writeSpec(db, post, specForWrite(db, spec, post.spec), { entry, forget: !on, byOwner: true });
  db.audit('owner', 'imagepost.edit', id, {});
  return getImagePost(db, id);
}

/** Take back the last change: the slides and design it had go back, the caption stays (as a normal edit: the approval goes, the pictures are drawn again). */
export function restoreSpec(db, id) {
  const post = getImagePost(db, id);
  assertEditable(post);
  assertNotImported(post);
  const undo = undoList(post);
  if (!undo.length) throw conflict('Nothing to undo yet.');
  // The caption is a revision of its own: undo brings back the slides and the design, never the words under the picture.
  const { caption, hashtags } = post.spec;
  writeSpec(db, post, { ...undo.at(-1).spec, caption, hashtags }, { history: undo.slice(0, -1), byOwner: false });
  db.audit('owner', 'imagepost.undo', id, {});
  return getImagePost(db, id);
}

async function currentHash(post) {
  const shas = [];
  for (const s of post.slides) {
    const file = absInMedia(s.jpg);
    if (!fs.existsSync(file)) throw conflict(`Slide ${s.jpg} is missing`, 'Render the post again.');
    const sha = await sha256File(file);
    if (sha !== s.sha256) throw conflict(`Slide ${s.jpg} changed after it was made`, 'Render the post again.');
    shas.push(sha);
  }
  return sha256(canonicalJson({ spec: post.specHash, slides: shas }));
}

/** What was approved: the four revisions, the words he saw (caption, each slide, the cover hook) and, when he accepted it, the small-text warning. */
function approvalSnapshot(post, at, smallText) {
  const { spec } = post;
  const slideTexts = spec.slides.map((s, i) => [s.id ?? `legacy-${i + 1}`, slideText(s)]);
  return {
    at, specHash: post.specHash, revs: documentRevisions(post),
    copy: { caption: spec.caption, hashtags: spec.hashtags, slideText: Object.fromEntries(slideTexts), coverHook: spec.slides[0]?.type === 'cover' ? spec.slides[0].hook : null },
    ...(smallText ? { warning: 'small-text' } : {}),
  };
}

const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

/** Keep the phone check of a guide beside it (generation.phoneCheck), with the sha256 of each picture it read: it is stale when they differ. */
export function savePhoneCheck(db, post, result) {
  const shas = post.slides.map((s) => s.sha256);
  // read the row again: an edit (and its undo entry) may have landed while the check ran; a result for other pictures is dropped
  const current = getImagePost(db, post.id);
  if (!sameList(shas, current.slides.map((s) => s.sha256))) return;
  const phoneCheck = { issues: result.issues ?? [], orphans: result.orphans ?? [], unseen: result.unseen ?? [], notRun: result.notRun ?? [], checkedAt: nowIso(), shas, minPx: PHONE_MIN_PX, minContrast: MIN_CONTRAST };
  db.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify(mergeGeneration(current.generation, { phoneCheck }, { rewrite: false })), post.id);
}

/** The kept phone check while it still holds: made of these pictures and with today's limits; else null. */
export function keptPhoneCheck(post) {
  const kept = post.generation?.phoneCheck;
  const same = kept && sameList(kept.shas, post.slides.map((s) => s.sha256)) && kept.minPx === PHONE_MIN_PX && kept.minContrast === MIN_CONTRAST;
  return same ? kept : null;
}

/**
 * Did the phone check find text that is too small? The 'small-text' warning is kept only with that reason (advice: a post that
 * is not a guide has nothing to check). `check` is the phone check, replaceable in tests. A check that breaks finds nothing:
 * it is advice and never stops an approval.
 */
async function foundSmallText(db, post, check) {
  // the result kept when the guide was drawn is used while it still holds; else the check is made once and kept
  let result = keptPhoneCheck(post);
  if (!result) {
    const run = check ?? (async (p) => (await import('./phone-check.js')).phoneCheck(p, { settings: getSettings(db) }));
    try {
      result = await run(post);
    } catch {
      return false;
    }
    if (post.spec?.guide === true) savePhoneCheck(db, post, result);
  }
  return result.issues.some((issue) => issue.kind === 'size');
}

/** He approves what he sees: the spec and every slide exactly as rendered. */
export async function approveImagePost(db, id, { actor = 'owner', smallText = false, phoneCheck = null, expectedHash } = {}) {
  const post = getImagePost(db, id);
  assertSeenVersion(post, expectedHash);
  if (post.state !== 'review') throw conflict(`Only a post in review can be approved (this one is ${post.state})`);
  if (!post.slides.length) throw conflict('This post has no slides yet');
  assertAltText(post);
  assertCaptionFits(post);
  assertGuideOutline(post);
  if (post.importStatus === 'saved_unchecked') throw conflict('The checks of this imported design are not finished or have failed.', 'Run the checks again.');
  // A real screenshot goes out only once he has looked for personal details in it (as for screenshots in videos);
  // a real photo (kind image) only with its credit line on the slide, as its licence asks.
  const shots = (post.spec?.slides ?? []).filter((s) => s.type === 'shot').map((s) => ({ s, a: db.get('SELECT kind, privacy_checked FROM assets WHERE id = ?', s.assetId) }));
  if (shots.some(({ a }) => !a)) throw conflict('A picture this post shows is gone', 'Remove that slide (Edit slide text) or add the picture again.');
  if (shots.some(({ a }) => a.kind !== 'image' && a.privacy_checked !== 1)) throw conflict('A screenshot in this post is not checked for personal details', 'Make sure no email, phone number, name or private chat shows in it, then tick it as checked.');
  if (shots.some(({ s, a }) => a?.kind === 'image' && !s.credit)) throw conflict('A photo in this post has no credit line', 'Edit slide text: add who took it and the licence (e.g. "Photo: Jane Doe, CC BY 2.0").');
  // News goes out only while its sources still say what it says; that check needs the sources saved as evidence.
  if (post.kind === 'news' && !(post.spec?.sources ?? []).some((s) => s.evidenceId)) throw conflict('This news post has no saved source, so the app cannot check it before posting', 'Add the news pages with Add URL (Research page, or Ideas → More tools), then make the post from that topic.');
  const hash = await currentHash(post);
  const warn = smallText && designToolsOn(db) && (await foundSmallText(db, post, phoneCheck));
  const now = nowIso();
  db.tx(() => {
    const again = getImagePost(db, id);
    const samePictures = sameList(again.slides.map((s) => s.sha256), post.slides.map((s) => s.sha256)); // a re-draw while the check ran
    assertSeenVersion(again, expectedHash); // the same write that records the approval
    if (again.state !== 'review' || again.specHash !== post.specHash || !samePictures) throw conflict('The post changed while it was being approved', 'Look at it again.');
    // With the design tools on, what he approved is kept beside the post (the old snapshot stays until he approves again).
    const snapshot = designToolsOn(db) ? JSON.stringify(mergeGeneration(again.generation, { approval: approvalSnapshot(again, now, warn) }, { rewrite: false })) : null;
    db.run(`UPDATE image_posts SET state = 'approved', approved_hash = ?, approved_at = ?, generation_json = COALESCE(?, generation_json), updated_at = ? WHERE id = ?`, hash, now, snapshot, now, id);
    dropAnsweredRefusals(db, again);
  });
  db.audit(actor, 'imagepost.approve', id, { hash });
  return getImagePost(db, id);
}

/** Only the words of an answered refusal go (publish-status.js): saved publish progress and warnings stay. */
function dropAnsweredRefusals(db, post) {
  const answered = answeredByApproval(post);
  if (answered.note) db.run('UPDATE image_posts SET last_error = NULL WHERE id = ?', post.id);
  for (const platform of answered.platforms) {
    const [state, save] = platform === 'instagram' ? [post.igState, setIgState] : [post.fbState, setFbState];
    const { failure: _answered, ...progress } = state;
    save(db, post.id, progress);
  }
}

const POSTED = Object.freeze({ youtube: ['yt_posted_at', 'yt_url'], instagram: ['ig_posted_at', 'ig_url'], facebook: ['fb_posted_at', 'fb_url'] });
const postedOn = (post, platform) => ({ youtube: post.ytPostedAt, instagram: post.igPostedAt, facebook: post.fbPostedAt })[platform];

/** Publishing re-checks that the pictures and spec are still the approved ones (a post already live elsewhere may go on). */
export async function assertStillApproved(db, id, { platform = 'instagram' } = {}) {
  const post = getImagePost(db, id);
  if (!['approved', 'publishing'].includes(post.state) && !(post.state === 'published' && !postedOn(post, platform))) throw conflict(`This post is not approved (${post.state})`);
  if (!post.approvedHash || (await currentHash(post)) !== post.approvedHash) {
    db.run(`UPDATE image_posts SET state = 'review', approved_hash = NULL, approved_at = NULL, updated_at = ? WHERE id = ?`, nowIso(), id);
    throw conflict('The post changed after it was approved', 'Look at it again and approve it again.');
  }
  return post;
}

export function rejectImagePost(db, id, reason = null) {
  const post = getImagePost(db, id);
  assertEditable(post);
  db.run(`UPDATE image_posts SET state = 'rejected', last_error = ?, approved_hash = NULL, updated_at = ? WHERE id = ?`, reason ? String(reason).slice(0, 300) : null, nowIso(), id);
  db.audit('owner', 'imagepost.reject', id, { reason });
  return getImagePost(db, id);
}

export function failImagePost(db, id, message) {
  db.run(`UPDATE image_posts SET state = CASE WHEN state = 'generating' THEN 'failed' ELSE state END, last_error = ?, updated_at = ? WHERE id = ?`, String(message).slice(0, 500), nowIso(), id);
  return getImagePost(db, id);
}

export function setIgState(db, id, state) {
  db.run('UPDATE image_posts SET ig_state_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(state), nowIso(), id);
}

export function setFbState(db, id, state) {
  db.run('UPDATE image_posts SET fb_state_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(state), nowIso(), id);
}

/** He posted it himself (YouTube always; Instagram/Facebook in export-only mode) or the app published it. */
export function markPosted(db, id, { platform, url = null, actor = 'owner' }) {
  markOldCarousel(db, id);
  const post = getImagePost(db, id);
  if (!['approved', 'publishing', 'published'].includes(post.state)) throw conflict('Approve the post before marking it as posted');
  if (!POSTED[platform]) throw invalid('platform must be youtube, instagram or facebook');
  if (url && !PUBLIC_LINK.test(url)) throw invalid('The link must be an https:// link');
  const now = nowIso();
  const col = POSTED[platform];
  db.run(`UPDATE image_posts SET ${col[0]} = COALESCE(${col[0]}, ?), ${col[1]} = COALESCE(?, ${col[1]}), state = 'published', updated_at = ? WHERE id = ?`, now, url, now, id);
  db.audit(actor, 'imagepost.posted', id, { platform, url });
  return getImagePost(db, id);
}
