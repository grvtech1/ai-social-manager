// Posts (image posts): make one (a job), look at its slides, edit the caption or slide text, approve, publish to
// Instagram (a job, only when everything is ready) or mark it posted by hand (YouTube has no API for image posts).
import { z } from 'zod';
import { paths } from '../config.js';
import { readJson, ok, mediaUrl, serveFile } from './http.js';
import { newId } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { AppError, conflict, invalid } from '../core/errors.js';
import { evidenceByIds } from '../research/evidence.js';
import { captionWithTags, IMAGE_POST_KINDS, slideText, TEMPLATE_IDS } from '../imageposts/spec.js';
import { newsCandidates, nextTheme, prepareImagePost, THEMES } from '../imageposts/generate.js';
import { TEMPLATE_INFO } from '../imageposts/templates/index.js';
import { templatePreview } from '../imageposts/templates/previews.js';
import { absInMedia, approveImagePost, assertCarousel, assertGuideOutline, assertNotImported, getImagePost, keptPhoneCheck, listImagePosts, markPosted, rejectImagePost, updateCaption, updateSpec } from '../imageposts/store.js';
import { facebookReadiness, instagramReadiness, publishImagePostAll, requestFacebookSendAgain } from '../imageposts/jobs.js';
import { getAccount } from '../publishing/oauth.js';
import { valueCheck } from '../imageposts/value-check.js';
import { currentNote, publishAttention, publishStatus, unconfirmedFacebookSend } from '../imageposts/publish-status.js';
import { copyToTemplate } from '../imageposts/import-convert.js';
import { addPhoto, checkAddPhoto, duplicateSlide, moveSlide, removeCopy, swapHook, undoLast } from '../imageposts/edits.js';
import { assertDesignTools } from '../imageposts/document.js';
import { saveDocument } from '../imageposts/save-document.js';
import { assertSeenVersion } from '../imageposts/seen.js';
import { createSingleFrom, exportSingle } from '../imageposts/single.js';
import { addCommonsPhoto, removePhotoAsset, searchCommonsPhotos, withLocalThumbs } from '../imageposts/photos.js';
import { TEMPLATE_RULES } from '../imageposts/templates/rules.js';
import { aiLabelFor, setAiLabel } from '../imageposts/ai-label.js';

const templateField = z.enum(['auto', ...TEMPLATE_IDS]).nullish();
const createBody = z.object({
  kind: z.enum(IMAGE_POST_KINDS),
  topicId: z.string().regex(/^[\w-]{3,64}$/).nullish(),
  theme: z.string().trim().min(3).max(80).nullish(),
  instructions: z.string().trim().max(500).nullish(),
  template: templateField,
  // carousel (the default) or a short guide of six slides; asked for only with the design tools on
  shape: z.enum(['carousel', 'guide']).optional(),
}).strict();
// altText: the short description of a single picture (design tools only).
const captionBody = z.object({ caption: z.string().max(2200), hashtags: z.array(z.string().max(60)).max(10), altText: z.string().max(420).optional() }).strict();
// Make one picture from a slide: the slide is named by its id (legacy-<n> for a slide saved before ids).
const singleBody = z.object({ slideId: z.string().min(1).max(60) }).strict();
const slidesBody = z.object({ slides: z.array(z.record(z.string(), z.unknown())).min(1).max(10) }).strict();
// One save for the whole post: the version he was looking at (specHash of the detail), the slides, the caption and the hashtags.
// takeBackApproval: he agrees that saving a change to an approved post takes its approval back.
const documentBody = z.object({
  expectedHash: z.string().min(1).max(80),
  slides: z.array(z.record(z.string(), z.unknown())).min(1).max(10),
  caption: z.string().max(2200),
  hashtags: z.array(z.string().max(60)).max(10),
  takeBackApproval: z.boolean().optional(),
}).strict();
const rejectBody = z.object({ reason: z.string().trim().max(300).nullish() }).strict();
const shotBody = z.object({
  assetId: z.string().regex(/^ast_[0-9a-z]{6,40}$/),
  heading: z.string().trim().max(60).nullish(),
  caption: z.string().trim().max(200).nullish(),
  // a real photo (an asset of kind image) carries its credit line on the slide, as its licence asks
  credit: z.string().trim().max(90).nullish(),
  after: z.number().int().min(0).max(20),
}).strict();
const postedBody = z.object({ platform: z.enum(['youtube', 'instagram', 'facebook']), url: z.string().trim().max(500).nullish() }).strict();
const moveBody = z.object({ index: z.number().int().min(0).max(20), to: z.number().int().min(0).max(20) }).strict();
// Publish everywhere takes no body: image posts cannot be scheduled, so a date or time is refused, never read as "now".
const seenHash = z.string().min(1).max(80).optional(); // the specHash of the detail he was looking at (src/imageposts/seen.js)
const publishAllBody = z.object({ expectedHash: seenHash }).strict();
const publishBody = z.object({ expectedHash: seenHash }).strict();
const aiLabelBody = z.object({ on: z.boolean() }).strict();
// "Send to Facebook again" takes his explicit yes, and the send he looked at (publish-status.js unconfirmedFacebookSend).
const sendAgainBody = z.object({ confirm: z.literal(true), sentAt: z.string().max(40).nullable(), expectedHash: seenHash }).strict();
const duplicateBody = z.object({ index: z.number().int().min(0).max(20) }).strict();
const removeCopyBody = z.object({ index: z.number().int().min(1).max(20) }).strict();
const hookBody = z.object({ hook: z.string().trim().min(3).max(80), expectedHash: seenHash }).strict();
// Approving takes no body, or { smallText: true }: he approves although the phone check found text that is small there.
const approveBody = z.object({ smallText: z.literal(true).optional(), expectedHash: seenHash }).strict();
// Undo names the version he is looking at, so a post that changed since (or was already undone) is not undone again.
const undoBody = z.object({ specHash: z.string().max(80) }).strict();
const photoSearchBody = z.object({ q: z.string().trim().min(2).max(100) }).strict();
const photoBody = z.object({
  // a Wikimedia Commons file, looked up again here (its licence and credit are never taken from the browser)
  title: z.string().trim().min(10).max(250).regex(/^File:/),
  use: z.enum(['cover', 'slide']),
  after: z.number().int().min(0).max(20).default(0),
  heading: z.string().trim().max(60).nullish(),
  caption: z.string().trim().max(200).nullish(),
}).strict();

function parse(schema, body) {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw invalid(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

// a stored slide path outside data/media shows as no picture instead of breaking the whole list
const fileUrl = (rel) => {
  if (!rel) return null;
  try { return mediaUrl(paths.data, absInMedia(rel)); } catch { return null; }
};

/** postId → the platforms a publish job is queued or running for right now (nothing is "unconfirmed" while it works). */
function publishingNow(db) {
  const rows = db.all("SELECT type, json_extract(payload_json, '$.postId') AS postId FROM jobs WHERE status IN ('queued', 'running') AND type IN ('imagepost.publish', 'imagepost.publish_facebook')");
  return rows.reduce((now, r) => now.set(r.postId, [...(now.get(r.postId) ?? []), r.type === 'imagepost.publish' ? 'instagram' : 'facebook']), new Map());
}

const POST_ID = /^ip_[0-9a-z]+$/;

/** Design tools only: what a post is (a single picture or a short guide) and the post a single was made from, for the list tags. */
function designTags(p) {
  const from = p.generation?.madeFrom?.postId;
  return {
    ...(p.spec?.format === 'single' ? { shape: 'single' } : p.spec?.guide === true ? { shape: 'guide' } : {}),
    ...(typeof from === 'string' && POST_ID.test(from) ? { madeFrom: { postId: from, title: p.title } } : {}),
  };
}

/** Exported for unit testing only. `design` = the design tools are on: the list row then also says what the post is. */
export function summary(p, running = [], { design = false } = {}) {
  const where = publishStatus(p);
  const attention = publishAttention(p, running);
  return {
    id: p.id, kind: p.kind, template: p.template, title: p.title, state: p.state, origin: p.origin, createdAt: p.createdAt, updatedAt: p.updatedAt,
    cover: fileUrl(p.slides[0]?.png), slides: p.slides.length, slideImages: p.slides.map((s) => fileUrl(s.jpg)),
    igPostedAt: p.igPostedAt, ytPostedAt: p.ytPostedAt, fbPostedAt: p.fbPostedAt, lastError: currentNote(p),
    // Derived only (the stored state is unchanged): 'published' can still be missing a platform that was tried.
    publishStatus: where.status, publishLive: where.live, publishMissing: where.missing,
    publishUnconfirmed: attention.unconfirmed, publishNotes: attention.notes,
    facebookSendAgain: running.includes('facebook') ? null : unconfirmedFacebookSend(p),
    // A design imported from his own finished pictures: null, 'legacy_unverified', 'saved_unchecked' or 'verified' (its slides cannot be edited here).
    importStatus: p.importStatus, importChecks: p.generation?.import?.checks ?? null,
    ...(design ? designTags(p) : {}),
  };
}

/** His creator photo for posts, as the Posts page shows it. */
function creatorStatus(db, settings) {
  const c = settings.imagePosts.creator ?? { assetId: null, onCover: true };
  const a = c.assetId ? db.get("SELECT path FROM assets WHERE id = ? AND kind = 'creator_cutout'", c.assetId) : null;
  return { set: Boolean(a), onCover: c.onCover !== false, photo: a ? mediaUrl(paths.data, a.path) : null };
}

/** A check of an imported design that is queued or running. */
const activeCheck = (db, id) => db.get("SELECT id FROM jobs WHERE status IN ('queued', 'running', 'paused') AND type = 'imagepost.import_check' AND json_extract(payload_json, '$.postId') = ? LIMIT 1", id) ?? null;

function activeJob(db, id) {
  return db.get("SELECT id, type, status FROM jobs WHERE status IN ('queued', 'running', 'paused') AND type IN ('imagepost.make', 'imagepost.publish', 'imagepost.publish_facebook') AND json_extract(payload_json, '$.postId') = ? ORDER BY created_at DESC LIMIT 1", id) ?? null;
}

export function registerImagePosts(router, ctx) {
  const { db, getSettings } = ctx;
  // Photo searches and downloads go to Wikimedia under the channel's name and fill the disk: a few a minute, and the
  // same search again within 10 minutes is answered from what was found then.
  const photoHits = new Map();
  const photoGate = (kind, max = 10) => {
    const now = Date.now();
    const recent = (photoHits.get(kind) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= max) throw new AppError('rate_limited', 'Too many photo searches in a minute', { status: 429, hint: 'Wait a minute, then try again.' });
    photoHits.set(kind, [...recent, now]);
  };
  const searches = new Map();

  router.get('/api/image-posts', (req, res, params, url) => {
    const state = url.searchParams.get('state');
    const now = publishingNow(db);
    const design = getSettings().imagePosts.designTools === true;
    ok(res, listImagePosts(db, { state: state && /^[a-z]{3,20}$/.test(state) ? state : null, limit: 60 }).map((p) => summary(p, now.get(p.id), { design })));
  });

  // What a new post could be about: fresh trusted AI news, and the use-case themes (next one first).
  router.get('/api/image-posts/options', (req, res) => {
    const settings = getSettings();
    ok(res, {
      news: newsCandidates(db, settings, { limit: 12 }).map(({ topic, evidence }) => ({
        topicId: topic.id, title: topic.title, trending: topic.label === 'trending', score: Math.round(topic.score * 100) / 100,
        publisher: evidence[0]?.publisher ?? null, publishedAt: evidence[0]?.published_at ?? null,
      })),
      themes: { daily: { next: nextTheme(db, 'daily'), all: THEMES.daily }, work: { next: nextTheme(db, 'work'), all: THEMES.work } },
      designTools: settings.imagePosts.designTools === true,
      daily: { perDay: settings.imagePosts.autoDraftPerDay, ai: settings.imagePosts.ai, maxWaiting: settings.imagePosts.maxWaitingForReview, aiNote: settings.imagePosts.aiNote !== false },
      creator: creatorStatus(db, settings),
      // the template picker: each template with the kinds it suits and a picture of its cover (with his photo)
      template: settings.imagePosts.template ?? 'auto',
      templates: TEMPLATE_INFO.map((t) => ({ ...t, preview: `/api/image-posts/templates/${t.id}/preview` })),
    });
  });

  // A template's cover drawn with his current photo (cached until the design or the photo changes).
  router.get('/api/image-posts/templates/:id/preview', async (req, res, { id }) => {
    const file = await templatePreview(db, getSettings(), id);
    serveFile(req, res, file, paths.media);
  });

  router.post('/api/image-posts', async (req, res) => {
    const body = parse(createBody, await readJson(req, 10_000));
    const settings = getSettings();
    if (body.shape !== undefined) assertDesignTools(settings);
    const guide = body.shape === 'guide';
    const template = guide ? 'classic' : (body.template ?? settings.imagePosts.template ?? 'auto');   // a guide is always in the classic look
    const post = prepareImagePost(db, settings, { kind: body.kind, topicId: body.topicId ?? null, theme: body.theme ?? null, origin: 'manual', template });
    const job = enqueue(db, { type: 'imagepost.make', payload: { postId: post.id, rewrite: true, instructions: body.instructions ?? null, ...(guide ? { shape: 'guide' } : {}) }, idempotencyKey: `imagepost-make:${post.id}`, maxAttempts: 1 });
    ok(res, { post: summary(post), job }, 202);
  });

  router.get('/api/image-posts/:id', (req, res, { id }) => {
    const settings = getSettings();
    const p = getImagePost(db, id);
    const evidence = p.kind === 'news' ? evidenceByIds(db, p.evidenceIds).map((e) => ({ title: e.title, publisher: e.publisher, url: e.url, publishedAt: e.published_at })) : [];
    const ig = instagramReadiness(db, settings, { tunnel: ctx.quickTunnel });
    const fb = facebookReadiness(db, settings);
    const { undo: history, phoneCheck: _kept, ...visible } = p.generation ?? {};
    ok(res, {
      ...summary(p, publishingNow(db).get(id)),
      theme: p.theme,
      spec: p.spec,
      slideFiles: p.slides.map((s, i) => ({ n: i + 1, type: s.type, png: fileUrl(s.png), jpg: fileUrl(s.jpg) })),
      slideText: (p.spec?.slides ?? []).map(slideText),
      renderIssues: p.renderIssues,
      specHash: p.specHash,
      caption: p.spec ? captionWithTags(p.spec) : null,
      evidence,
      aiLabel: aiLabelFor(db, settings, p),                // Instagram's "AI info" tick
      generation: p.generation ? visible : null,
      ...(settings.imagePosts.designTools === true ? { specHash: p.specHash, undoSteps: Array.isArray(history) ? history.length : 0, ...(p.spec?.guide === true ? { phoneCheck: keptPhoneCheck(p) } : {}) } : {}),
      igUrl: p.igUrl,
      ytUrl: p.ytUrl,
      igState: p.igState ? { pictures: p.igState.items?.length ?? 0, carousel: Boolean(p.igState.carouselId), published: Boolean(p.igState.mediaId) } : null,
      instagram: { ready: ig.ready, missing: ig.missing, mode: settings.publishing.mode, via: ig.via },
      fbUrl: p.fbUrl,
      fbState: p.fbState ? { pictures: p.fbState.photoIds?.length ?? 0, sent: Boolean(p.fbState.postSent), published: Boolean(p.fbState.postId) } : null,
      facebook: { ready: fb.ready, missing: fb.missing, connected: getAccount(db, 'facebook').status === 'connected', page: getAccount(db, 'facebook').account_name ?? null },
      job: activeJob(db, id),
      checking: Boolean(activeCheck(db, id)),
      // what the post delivers and how to fix a miss; whether its cover can show a real photo
      value: p.spec ? valueCheck(p.spec) : null,
      coverPhoto: (TEMPLATE_RULES[p.template ?? 'classic']?.cover ?? []).includes('photo'),
    });
  });

  // Another of the AI's hooks on the cover (the slides are drawn again; an approved post goes back to review).
  router.post('/api/image-posts/:id/hook', async (req, res, { id }) => {
    const body = parse(hookBody, await readJson(req, 2_000));
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish.');
    assertSeenVersion(getImagePost(db, id), body.expectedHash);
    const { post, job } = swapHook(db, id, body.hook);
    ok(res, { post: summary(post), job }, 202);
  });

  // Move one slide, or copy one (wave 4). The server works on the slides it holds now, never on a copy from the browser, so a stale page cannot
  // overwrite a newer edit. Same rules as every slide edit (edits.js): back to review, drawn again, 4 to 9 slides, cover first, call to action last.
  router.post('/api/image-posts/:id/slides/move', async (req, res, { id }) => {
    const body = parse(moveBody, await readJson(req, 1_000));
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish.');
    const { post, job } = moveSlide(db, id, body);
    ok(res, { post: summary(post), job }, 202);
  });

  router.post('/api/image-posts/:id/slides/duplicate', async (req, res, { id }) => {
    const body = parse(duplicateBody, await readJson(req, 1_000));
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish.');
    const { post, job } = duplicateSlide(db, id, body);
    ok(res, { post: summary(post), job }, 202);
  });

  // Take a copy back (the Undo of the copy above): only a slide with an identical twin next to it goes (edits.js removeCopy).
  router.post('/api/image-posts/:id/slides/remove-copy', async (req, res, { id }) => {
    const body = parse(removeCopyBody, await readJson(req, 1_000));
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish.');
    const { post, job } = removeCopy(db, id, body);
    ok(res, { post: summary(post), job }, 202);
  });

  // Real photos for a post: free-licence photos on Wikimedia Commons, searched and checked here (a POST: it reaches out
  // and saves files). The small pictures are copies saved on this PC (the dashboard shows only its own files); no path
  // on this PC and no remote link is sent.
  router.post('/api/image-posts/:id/photos/search', async (req, res, { id }) => {
    const body = parse(photoSearchBody, await readJson(req, 2_000));
    getImagePost(db, id);
    const key = body.q.toLowerCase();
    const hit = searches.get(key);
    let results = hit && Date.now() - hit.at < 10 * 60_000 ? hit.results : null;
    if (!results) {
      photoGate('search');
      results = await withLocalThumbs(await searchCommonsPhotos({ query: body.q }));
      searches.set(key, { at: Date.now(), results });
      if (searches.size > 30) searches.delete(searches.keys().next().value);
    }
    ok(res, { query: body.q, results: results.map(({ thumbFile, thumbUrl: _remote, ...r }) => ({ ...r, thumb: thumbFile ? mediaUrl(paths.data, thumbFile) : null })) });
  });

  // He picks one: what the post allows is checked first, then the photo is looked up again, downloaded once with its
  // licence and credit, and put on the cover or as a slide. A photo the post then refuses is not left behind.
  router.post('/api/image-posts/:id/photos', async (req, res, { id }) => {
    const body = parse(photoBody, await readJson(req, 4_000));
    photoGate('add');
    checkAddPhoto(db, id, body.use);
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish.');
    const asset = await addCommonsPhoto(db, { title: body.title });
    try {
      // the download took a while: a drawing or an edit that started meanwhile wins (this answer would undo it)
      if (activeJob(db, id)) throw conflict('This post is being drawn right now', 'Press it again in a moment.');
      const { post, job } = addPhoto(db, id, { assetId: asset.id, credit: asset.credit, use: body.use, after: body.after, heading: body.heading ?? null, caption: body.caption ?? null });
      ok(res, { post: summary(post), job, credit: asset.credit }, 202);
    } catch (err) {
      removePhotoAsset(db, asset);
      throw err;
    }
  });

  router.put('/api/image-posts/:id/caption', async (req, res, { id }) => {
    const body = parse(captionBody, await readJson(req, 20_000));
    if (body.altText !== undefined) assertDesignTools(getSettings());
    ok(res, summary(updateCaption(db, id, body)));
  });

  // New slide text (same kind and sources): the pictures are drawn again, then it waits for review.
  router.put('/api/image-posts/:id/slides', async (req, res, { id }) => {
    const body = parse(slidesBody, await readJson(req, 50_000));
    const current = getImagePost(db, id);
    if (!current.spec) throw conflict('This post has no slides yet');
    const post = updateSpec(db, id, { ...current.spec, slides: body.slides });
    const job = enqueue(db, { type: 'imagepost.make', payload: { postId: id, rewrite: false }, idempotencyKey: `imagepost-make:${id}`, allowRepeat: true, maxAttempts: 1 });
    ok(res, { post: summary(post), job }, 202);
  });

  // The whole document in one save (S3): 409 when the version moved on or an approved post is not given up; one redraw only when slides changed.
  router.put('/api/image-posts/:id/document', async (req, res, { id }) => {
    const body = parse(documentBody, await readJson(req, 50_000));
    const { post, job } = saveDocument(db, id, body);
    ok(res, { post: summary(post), specHash: post.specHash, job }, job ? 202 : 200);
  });

  // His real screenshot as a slide (checked for personal details first), never before the cover or after the ending.
  router.post('/api/image-posts/:id/shots', async (req, res, { id }) => {
    const body = parse(shotBody, await readJson(req, 5_000));
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish.');
    const current = getImagePost(db, id);
    if (!current.spec) throw conflict('This post has no slides yet');
    const asset = db.get('SELECT kind, privacy_checked FROM assets WHERE id = ?', body.assetId);
    if (!asset || !['screenshot', 'image'].includes(asset.kind)) throw invalid('Upload the picture as a screenshot or a photo first');
    // A real photo (kind image) shows its credit on the slide, as its licence asks; a screenshot is checked for
    // personal details first.
    const photo = asset.kind === 'image';
    if (photo && !body.credit) throw invalid('A photo needs its credit line on the slide (who took it and the licence), e.g. "Photo: Jane Doe, CC BY 2.0"');
    if (!photo && asset.privacy_checked !== 1) throw conflict('Check the screenshot for personal details first', 'No email, phone number, name or private chat may show in it.');
    const slides = current.spec.slides;
    const at = Math.min(Math.max(1, body.after + 1), slides.length - 1);
    const shot = { type: 'shot', assetId: body.assetId, heading: body.heading || null, caption: body.caption || null, ...(photo ? { credit: body.credit } : {}) };
    const post = updateSpec(db, id, { ...current.spec, slides: [...slides.slice(0, at), shot, ...slides.slice(at)] }, { action: 'shot' });
    const job = enqueue(db, { type: 'imagepost.make', payload: { postId: id, rewrite: false }, idempotencyKey: `imagepost-make:${id}`, allowRepeat: true, maxAttempts: 1 });
    ok(res, { post: summary(post), job }, 202);
  });

  // A fresh attempt by the AI: this post is set aside and a new one is made about the same thing.
  router.post('/api/image-posts/:id/rewrite', async (req, res, { id }) => {
    const body = parse(z.object({ instructions: z.string().trim().max(500).nullish(), template: templateField }).strict(), await readJson(req, 10_000));
    const old = getImagePost(db, id);
    assertNotImported(old); // his finished design is never set aside for an unrelated AI post (copy it to a template instead)
    // A single is one slide of another post: the AI never rewrites it (that would set it aside and make an unrelated carousel).
    if (old.spec?.format === 'single') throw conflict('This picture was made from a post. Make a new one from that post.');
    // A short guide is rewritten as a guide: with the design tools off that is refused here, before anything is set aside (never a plain carousel in its place).
    const guide = old.spec?.guide === true;
    if (guide) assertDesignTools(getSettings());
    // Still being made by a live job: wait. "generating" with no job left (an interrupted run) may be retried.
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish.');
    // the same template, unless he picked another one (checked against the kind before the old post is set aside)
    const template = guide ? 'classic' : (body.template ?? old.template);
    if (template !== 'auto' && !TEMPLATE_INFO.find((t) => t.id === template)?.kinds.includes(old.kind)) throw invalid(`The ${template} template does not suit this kind of post`);
    // Both or neither: the old post is set aside first (that frees its news story for the new one), so when the new post is refused
    // (the story is too old now, or was dropped) the old one must come back as it was.
    const { post, job } = db.tx(() => {
      rejectImagePost(db, id, 'replaced by a new attempt');
      const next = prepareImagePost(db, getSettings(), { kind: old.kind, topicId: old.topicId, theme: old.theme, origin: old.origin, template });
      return { post: next, job: enqueue(db, { type: 'imagepost.make', payload: { postId: next.id, rewrite: true, instructions: body.instructions ?? null, ...(guide ? { shape: 'guide' } : {}) }, idempotencyKey: `imagepost-make:${next.id}`, maxAttempts: 1 }) };
    });
    ok(res, { post: summary(post), job }, 202);
  });

  // An imported design is never edited: a copy in a look the app draws is (the import stays as it is).
  router.post('/api/image-posts/:id/copy-to-template', async (req, res, { id }) => {
    const body = parse(z.object({ template: z.enum(TEMPLATE_IDS).nullish() }).strict(), await readJson(req, 2_000));
    const { post, job } = copyToTemplate(db, id, { template: body.template ?? null });
    ok(res, { post: summary(post), job }, 201);
  });

  // Run the checks of an imported design again (they crashed or found a problem that is fixed now).
  router.post('/api/image-posts/:id/run-checks', async (req, res, { id }) => {
    const post = getImagePost(db, id);
    if (post.importStatus !== 'saved_unchecked') throw conflict('There is nothing to check for this post', 'Only an imported design whose checks are not finished can be checked again.');
    if (activeCheck(db, id)) throw conflict('The checks are already running', 'Wait for them to finish.');
    const job = enqueue(db, { type: 'imagepost.import_check', payload: { postId: id }, idempotencyKey: `imagepost-import-check:${post.generation.import.opId}:run-${newId('c')}`, maxAttempts: 1 });
    ok(res, { post: summary(post), job }, 202);
  });

  // His tick for Instagram's "AI info" label. It is not part of what he approved.
  router.put('/api/image-posts/:id/ai-label', async (req, res, { id }) => {
    const body = parse(aiLabelBody, await readJson(req, 1_000));
    ok(res, { aiLabel: setAiLabel(db, id, body.on).generation.aiLabel });
  });

  router.post('/api/image-posts/:id/approve', async (req, res, { id }) => {
    const body = parse(approveBody, await readJson(req, 1_000));
    ok(res, summary(await approveImagePost(db, id, { smallText: body.smallText === true, expectedHash: body.expectedHash })));
  });

  // Take back the last change (design tools only). The post goes back to his review and is drawn again.
  router.post('/api/image-posts/:id/undo', async (req, res, { id }) => {
    assertDesignTools(getSettings());
    const body = parse(undoBody, await readJson(req, 1_000));
    const { post, job } = undoLast(db, id, body);
    ok(res, { post: summary(post), job }, 202);
  });

  // One picture from one slide (design tools only): a new post, drawn like any other, never sent to Instagram or Facebook.
  router.post('/api/image-posts/:id/single', async (req, res, { id }) => {
    assertDesignTools(getSettings());
    const body = parse(singleBody, await readJson(req, 1_000));
    const { post, job } = createSingleFrom(db, id, body);
    ok(res, { post: summary(post), job }, 202);
  });

  // Save the approved single picture with its caption and short description in a folder of its own (design tools only). Nothing is posted.
  router.post('/api/image-posts/:id/export-single', async (req, res, { id }) => {
    assertDesignTools(getSettings());
    parse(z.object({}).strict(), await readJson(req, 1_000));
    const { post, ...saved } = await exportSingle(db, getSettings(), id);
    ok(res, { ...saved, post: summary(post) });
  });

  router.post('/api/image-posts/:id/reject', async (req, res, { id }) => {
    const body = parse(rejectBody, await readJson(req, 5_000));
    if (activeJob(db, id)) throw conflict('This post is still being made', 'Wait for it to finish, then reject it.');
    ok(res, summary(rejectImagePost(db, id, body.reason ?? null)));
  });

  // He posted it himself (YouTube Studio, or the Instagram app): the post is marked with its link.
  router.post('/api/image-posts/:id/posted', async (req, res, { id }) => {
    const body = parse(postedBody, await readJson(req, 5_000));
    ok(res, summary(markPosted(db, id, { platform: body.platform, url: body.url || null })));
  });

  // Instagram carousel through the API: only an approved post, only when mode/account/tunnel are ready.
  router.post('/api/image-posts/:id/publish', async (req, res, { id }) => {
    const body = parse(publishBody, await readJson(req, 1_000));
    const settings = getSettings();
    const post = getImagePost(db, id);
    assertSeenVersion(post, body.expectedHash);
    if (post.igPostedAt) throw conflict('This post is already on Instagram');
    // 'publishing' with no job left = an interrupted attempt: pressing Publish again resumes it.
    if (!['approved', 'published', 'publishing'].includes(post.state)) throw conflict('Approve the post first');
    assertCarousel(post);
    assertGuideOutline(post);
    const ig = instagramReadiness(db, settings, { tunnel: ctx.quickTunnel });
    if (!ig.ready) throw conflict(`Instagram publishing is not ready: ${ig.missing.join('; ')}`, ig.missing[0]);
    ok(res, enqueue(db, { type: 'imagepost.publish', payload: { postId: id }, idempotencyKey: `imagepost-publish:${id}`, allowRepeat: true, maxAttempts: 1 }), 202);
  });

  // Facebook Page post through the API: the same approved pictures and caption; no public link is needed.
  router.post('/api/image-posts/:id/publish-facebook', async (req, res, { id }) => {
    const body = parse(publishBody, await readJson(req, 1_000));
    const settings = getSettings();
    const post = getImagePost(db, id);
    assertSeenVersion(post, body.expectedHash);
    if (post.fbPostedAt) throw conflict('This post is already on Facebook');
    if (!['approved', 'published', 'publishing'].includes(post.state)) throw conflict('Approve the post first');
    assertCarousel(post);
    assertGuideOutline(post);
    const fb = facebookReadiness(db, settings);
    if (!fb.ready) throw conflict(`Facebook publishing is not ready: ${fb.missing.join('; ')}`, fb.missing[0]);
    ok(res, enqueue(db, { type: 'imagepost.publish_facebook', payload: { postId: id }, idempotencyKey: `imagepost-publish-facebook:${id}`, allowRepeat: true, maxAttempts: 1 }), 202);
  });

  // The one way to send a post again after a send Facebook never confirmed: only this route queues the permission.
  router.post('/api/image-posts/:id/send-facebook-again', async (req, res, { id }) => {
    const body = parse(sendAgainBody, await readJson(req, 1_000));
    ok(res, requestFacebookSendAgain(db, getSettings(), id, body), 202);
  });

  // Publish to Instagram and Facebook together from one press. Only platforms that are ready and not yet posted
  // are included; already-posted platforms are silently skipped so a re-press is always safe.
  // YouTube has no API for image posts: its hand-steps stay in the UI alongside this action.
  router.post('/api/image-posts/:id/publish-all', async (req, res, { id }) => {
    const body = parse(publishAllBody, await readJson(req, 1_000));
    ok(res, publishImagePostAll(db, getSettings(), id, { tunnel: ctx.quickTunnel, expectedHash: body.expectedHash }), 202);
  });
}
