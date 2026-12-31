// Layout & media: choose who is on screen (none / your photo / your camera clip / AI avatar
// clip), what fills each scene's clip half, and search/pick free stock clips (Pexels).
import fs from 'node:fs';
import path from 'node:path';
import { readJson, ok, mediaUrl, sniffMedia, streamToFile } from './http.js';
import { measureTake, takeVerdict } from '../media/take-check.js';
import { newId, parseJson, safeFilename } from '../core/util.js';
import { paths } from '../config.js';
import { currentVersion } from '../content/store.js';
import { assertPlanSeen } from '../content/plan-approval.js';
import { assertEditSaved } from '../content/edit-drafts.js';
import { PRESENTER_KIND, setPresenter, setSceneClip, setSceneMotion, setScenePage, recordingNeededFor, hasOwnNarration } from '../content/presenter-actions.js';
import { editorSourcePackage } from '../content/editor-source.js';
import { setBroll } from '../content/presenter.js';
import { PAGE_TALL, capturePageAsset, isBotWall } from '../media/page-capture.js';
import { pageFrameFor, renderPageStills } from '../media/page-motion.js';
import { renderMotionStills } from '../media/motion-cards.js';
import { chooseLayout, motionSpecFor, pageSpecFor, sceneLayouts, splitFrameOf } from '../media/render.js';
import { forSketch } from '../media/his-place.js';
import { styleOfSettings, withCardStyle } from '../media/card-style.js';
import { withEditSettings } from '../media/edit-settings.js';
import { assertMayAutoPick, downloadStock, searchStock, suggestedQueries } from '../media/stock.js';
import { VEO_SETTINGS, veoPrompt } from '../content/veo-prompt.js';
import { AI_PROMPT_MAX, motionSchema, pageBrollSchema } from '../content/package-schema.js';
import { enqueue } from '../jobs/queue.js';
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { lookedAt } from '../qc/looked.js';

// A file as a page gets it: its address in the app, never its place on this PC (the phone reads these answers too).
const withUrl = (a) => {
  if (!a) return null;
  const { path: file, ...rest } = a;
  return { ...rest, url: mediaUrl(paths.data, file) };
};
// A captured page as the Studio needs it: no path on this PC, no word map (its own route sends that).
const pageAsset = (db, a) => (a ? { id: a.id, kind: a.kind, original_name: a.original_name, url: mediaUrl(paths.data, a.path), privacy_checked: lookedAt(db, a) ? 1 : 0, content_id: a.content_id, created_at: a.created_at } : null);
// Content ids made by this app (one is used in a folder name below).
const CONTENT_ID = /^[a-z]+_[A-Za-z0-9_-]+$/;
// What the Studio shows about a captured page (the word map itself is fetched separately).
const pageSummary = (meta) => ({ title: meta.title ?? '', url: meta.finalUrl ?? meta.url ?? '', capturedAt: meta.capturedAt ?? null, words: (meta.words ?? []).length, truncated: Boolean(meta.truncated), hidden: { pii: (meta.pii ?? []).length, photos: (meta.images ?? []).length, filledFields: (meta.fields ?? []).filter((f) => f[5]).length } });
// Where you make the clips (your Google AI Pro plan: Veo 3.1 Quality in Flow, Fast in Gemini).
const FLOW_URL = 'https://labs.google/fx/tools/flow';

// Each search spends Pexels quota (200/hour): cap the dashboard at 60 searches an hour.
const SEARCHES_PER_HOUR = 60;
// A test take is a few seconds; up to two minutes of 1080p is accepted.
const TAKE_MAX_BYTES = 250e6;

export function registerPresenter(router, ctx) {
  const { db, secrets, getSettings, log } = ctx;
  const searches = [];
  // One test take is checked at a time (each runs several FFmpeg processes).
  let checking = false;
  // One page preview at a time: each decodes the whole capture in this process.
  let previewing = false;

  // A test take, checked before the real one: nothing is saved and no render starts.
  router.post('/api/recording/check', async (req, res, p, url) => {
    const name = safeFilename(url.searchParams.get('filename') ?? 'take.mp4');
    const ext = path.extname(name).toLowerCase();
    if (!['.mp4', '.mov', '.webm'].includes(ext)) throw invalid('Upload the test take as an MP4, MOV or WebM video');
    if (checking) throw new AppError('busy', 'A test take is already being checked: wait a few seconds', { status: 429 });
    checking = true;
    fs.mkdirSync(paths.tmp, { recursive: true });
    const file = path.join(paths.tmp, `${newId('take')}${ext}`);
    try {
      await streamToFile(req, file, TAKE_MAX_BYTES);
      if (!['mp4', 'webm'].includes(sniffMedia(file))) throw invalid('The file content does not match its extension');
      let measured;
      try {
        measured = await measureTake(file);
      } catch (err) {
        if (err.code === 'validation_failed') throw err;
        // FFmpeg's own words name local paths: they go to the log, the dashboard gets a plain message.
        log.warn('test take could not be measured', { error: err.message });
        throw invalid('This video could not be read: record a short clip with the phone camera and try again');
      }
      // From the dashboard recorder (it sets the camera itself): no phone set-up advice.
      ok(res, takeVerdict(measured, { setup: url.searchParams.get('source') !== 'recorder' }));
    } finally {
      checking = false;
      fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, { raw: true });

  router.get('/api/content/:id/presenter', (req, res, { id }) => {
    const settings = getSettings();
    const version = currentVersion(db, id);
    if (!version) throw conflict('There is no script yet');
    // Who the render would show: after his Edit cuts, the joined clip. While that join is unfinished, the version as saved.
    let pkg = version.package;
    try {
      pkg = editorSourcePackage(db, version);
    } catch (err) {
      if (err.status !== 409) throw err;
    }
    const files = (kinds) => db.all(`SELECT * FROM assets WHERE kind IN (${kinds.map(() => '?').join(',')}) AND (content_id = ? OR content_id IS NULL) ORDER BY created_at DESC LIMIT 30`, ...kinds, id).map(withUrl);
    const queries = suggestedQueries(db, id, pkg);
    ok(res, {
      presenter: pkg.presenter ?? { mode: 'none', assetId: null, focusY: settings.presenter.focusY },
      defaults: { photoAssetId: settings.presenter.photoAssetId || null, focusY: settings.presenter.focusY, presenterHeight: settings.presenter.presenterHeight, background: settings.presenter.background, look: settings.presenter.look, cameraLayout: settings.presenter.cameraLayout },
      his: { ...forSketch({ db, settings, version, pkg }), seam: clipTopSeam(settings, pkg) },
      waitingFor: recordingNeededFor(db, settings, id, version),
      ownNarration: hasOwnNarration(db, id),
      scenes: pkg.scenes.map((s, i) => ({
        id: s.id, role: s.role, narration: s.narration, visualType: s.visual.type,
        onScreen: s.visual.headline ?? s.visual.heading ?? s.visual.value ?? s.visual.label ?? '',
        clip: s.visual.type === 'media' ? 'media' : s.broll?.kind ?? 'visual',
        clipAsset: (s.broll?.kind === 'page' ? (a) => pageAsset(db, a) : withUrl)(s.broll?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', s.broll.assetId) : null),
        ...(s.broll?.kind === 'page' ? { page: s.broll.page } : {}),
        ...(s.broll?.kind === 'motion' ? { motion: s.broll.motion } : {}),
        layout: s.layout ?? null,
        shot: s.shot ?? null,
        suggestedQuery: queries[i],
        // The prompt to paste into Veo (Flow / Gemini app): the one the clip was made from, the
        // scene's own written prompt, or a starting template.
        veoPrompt: s.broll?.kind === 'ai' && s.broll.prompt ? s.broll.prompt : veoPrompt(s, pkg),
      })),
      veo: { settings: VEO_SETTINGS, flowUrl: FLOW_URL },
      sources: pkg.sources.map((s) => ({ id: s.id, publisher: s.publisher, title: s.title, url: s.url })),
      files: { photo: files([PRESENTER_KIND.photo]), camera: files([PRESENTER_KIND.camera]), avatar: files([PRESENTER_KIND.avatar]), recordings: files(['screen_recording']), stock: files(['stock_video']), ai: files(['ai_video']), pages: files(['page_still']).filter((a) => !isBotWall(parseJson(a.meta_json, {}))).map(({ url: _u, ...a }) => pageAsset(db, a)) },
      stockKey: secrets.has('pexels_api_key'),
    });
  });

  router.post('/api/content/:id/presenter', async (req, res, { id }) => {
    const b = await readJson(req);
    ok(res, setPresenter(db, getSettings(), id, { mode: String(b.mode ?? ''), assetId: b.assetId || null, focusY: b.focusY ?? null, background: b.background ? String(b.background) : null, studioGrade: b.studioGrade ?? null, backdropAssetId: b.backdropAssetId ? String(b.backdropAssetId) : null }));
  });

  router.post('/api/content/:id/clips', async (req, res, { id }) => {
    const b = await readJson(req);
    assertPlanSeen(currentVersion(db, id) ?? {}, b.versionId);
    assertEditSaved(db, id);
    ok(res, setSceneClip(db, getSettings(), id, { sceneId: String(b.sceneId ?? ''), kind: String(b.kind ?? ''), assetId: b.assetId || null, prompt: b.prompt ? String(b.prompt).slice(0, AI_PROMPT_MAX) : null, clipStart: b.clipStart ?? null, clipEnd: b.clipEnd ?? null }));
  });

  // ---- Real web pages (page B-roll) ----

  // Capture a page for this video: one of the script's sources (by id), or a web address. `tall`: in the shape of the video, to fill it.
  router.post('/api/content/:id/pages/capture', async (req, res, { id }) => {
    const b = await readJson(req);
    const version = currentVersion(db, id);
    if (!version) throw conflict('There is no script yet');
    const source = b.sourceId ? version.package.sources.find((s) => s.id === String(b.sourceId)) : null;
    if (b.sourceId && !source) throw invalid('That source is not in this script');
    const url = source?.url ?? String(b.url ?? '').trim();
    if (!/^https?:\/\//i.test(url) || url.length > 500) throw invalid('Give the page\'s full web address (https://…)');
    const top = b.top ? String(b.top).trim().slice(0, 200) : null;
    const asset = await capturePageAsset({ db, url, contentId: id, publisher: source?.publisher ?? null, top, ...(b.tall === true ? PAGE_TALL : {}), log: (m) => log.info(m) });
    const meta = parseJson(asset.meta_json, {});
    ok(res, { asset: pageAsset(db, asset), page: pageSummary(meta) }, 201);
  });

  // A captured page's words and boxes (to choose lines on it by clicking).
  router.get('/api/assets/:id/page', (req, res, { id }) => {
    const a = db.get('SELECT * FROM assets WHERE id = ?', id);
    if (!a || a.kind !== 'page_still') throw notFound('Captured page');
    const meta = parseJson(a.meta_json, {});
    // Form fields and buttons: to choose where a re-creation types and what it presses.
    ok(res, { asset: pageAsset(db, a), page: pageSummary(meta), words: meta.words ?? [], blocks: meta.blocks ?? [], css: meta.css, scale: meta.scale, fields: meta.fields ?? [], buttons: meta.buttons ?? [], blurred: { pii: meta.pii ?? [], images: meta.images ?? [], fields: (meta.fields ?? []).filter((f) => f[5]) } });
  });

  // Use a captured page as the scene's clip, with the lines it highlights.
  router.post('/api/content/:id/clips/page', async (req, res, { id }) => {
    const b = await readJson(req);
    assertPlanSeen(currentVersion(db, id) ?? {}, b.versionId);
    ok(res, setScenePage(db, getSettings(), id, { sceneId: String(b.sceneId ?? ''), assetId: String(b.assetId ?? ''), page: b.page ?? {}, show: b.show ? String(b.show) : null, later: b.later === true }));
  });

  // A look before saving: three frames of the page clip (or motion card) as it will play in this video.
  const onePreview = (make) => async (req, res, { id }) => {
    if (!CONTENT_ID.test(id)) throw notFound('Content');
    if (previewing) throw new AppError('busy', 'A preview is already being made: wait a few seconds', { status: 429 });
    previewing = true;
    try {
      await make(req, res, id);
    } finally {
      previewing = false;
    }
  };
  router.post('/api/content/:id/clips/page/preview', onePreview((req, res, id) => pagePreview(req, res, id)));
  router.post('/api/content/:id/clips/motion/preview', onePreview((req, res, id) => motionPreview(req, res, id)));

  // Use a motion card as the scene's clip.
  router.post('/api/content/:id/clips/motion', async (req, res, { id }) => {
    const b = await readJson(req);
    assertPlanSeen(currentVersion(db, id) ?? {}, b.versionId);
    ok(res, setSceneMotion(db, getSettings(), id, { sceneId: String(b.sceneId ?? ''), motion: b.motion ?? {}, show: b.show ? String(b.show) : null }));
  });

  /** The row a split screen of this video parts at when its clip is on top, whatever he chose, for the drawing of "How it looks". */
  const clipTopSeam = (settings, pkg) => splitFrameOf(db, withEditSettings(withCardStyle(settings, pkg), pkg), { ...pkg, presenter: { ...pkg.presenter, splitOrder: 'clipTop' } }).seamY;

  /**
   * Where a preview of point `sceneId` with `broll` plays and for how long: { pkg, scene, index,
   * full, duration, dir, prefix }. Face-first videos: half or full as chosen; split videos half;
   * no presenter full. The point's length from its words (about 2.6 a second), 3–20 s.
   */
  function previewPlan(id, b, broll) {
    const settings = getSettings();
    const version = currentVersion(db, id);
    if (!version) throw conflict('There is no script yet');
    const pkg = version.package;
    const index = pkg.scenes.findIndex((x) => x.id === String(b.sceneId ?? ''));
    if (index < 0) throw notFound('Scene');
    const scene = pkg.scenes[index];
    const withClip = setBroll(pkg, scene.id, broll);
    const layout = chooseLayout(db, settings, withClip);
    const per = layout === 'face' || layout === 'mixed' ? sceneLayouts(db, settings, withClip)[index] : null;
    const faceFirst = layout === 'face' || layout === 'mixed';
    const full = layout === 'full' || (faceFirst && (['half', 'full'].includes(b.show) ? b.show === 'full' : per !== 'split'));
    const duration = Math.min(20, Math.max(3, scene.narration.split(/\s+/).filter(Boolean).length / 2.6));
    const dir = path.join(paths.media, 'previews', id);
    fs.mkdirSync(dir, { recursive: true });
    // The point as it will be: with this clip on it (its chip falls back to the point's sources), and the settings as the render has them.
    return { settings: withEditSettings(withCardStyle(settings, withClip), withClip), pkg: withClip, scene: withClip.scenes[index], index, full, duration, dir, prefix: `${broll.kind}_${scene.id}_${Date.now()}` };
  }

  /** The preview's frames as links; older previews of this video are not kept. */
  function previewReply(res, plan, sample, extra) {
    for (const f of fs.readdirSync(plan.dir)) if (/^(page|motion)_/.test(f) && !f.startsWith(plan.prefix)) fs.rmSync(path.join(plan.dir, f), { force: true });
    ok(res, { frames: sample.files.map((f) => mediaUrl(paths.data, f)), layout: plan.full ? 'full screen' : 'half screen', seconds: Math.round(plan.duration * 10) / 10, ...extra });
  }

  async function motionPreview(req, res, id) {
    const b = await readJson(req);
    const parsed = motionSchema.safeParse(b.motion ?? {});
    if (!parsed.success) throw invalid(`The motion card is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    const plan = previewPlan(id, b, { kind: 'motion', motion: parsed.data });
    const { spec, sources } = motionSpecFor(plan.scene, plan.pkg);
    const d = plan.duration;
    const sample = await renderMotionStills({ dir: plan.dir, prefix: plan.prefix, spec, duration: d, cardSeed: plan.index, frame: pageFrameFor(plan.settings, { full: plan.full, splitF: splitFrameOf(db, plan.settings, plan.pkg) }), style: styleOfSettings(plan.settings), sources, times: [Math.min(1, d * 0.2), d * 0.55, d - 0.15] });
    previewReply(res, plan, sample, { notes: sample.notes });
  }

  // The page preview: three frames of the page clip as it will play in this video.
  async function pagePreview(req, res, id) {
    const b = await readJson(req);
    const a = db.get('SELECT * FROM assets WHERE id = ?', String(b.assetId ?? ''));
    if (!a || a.kind !== 'page_still') throw notFound('Captured page');
    const parsed = pageBrollSchema.safeParse(b.page ?? {});
    if (!parsed.success) throw invalid('The page clip is not valid');
    const plan = previewPlan(id, b, { kind: 'page', assetId: a.id, page: parsed.data });
    const spec = pageSpecFor(plan.scene, plan.pkg);
    const d = plan.duration;
    const sample = await renderPageStills({ dir: plan.dir, prefix: plan.prefix, still: { file: a.path, meta: parseJson(a.meta_json, {}) }, spec, duration: d, frame: pageFrameFor(plan.settings, { full: plan.full, splitF: splitFrameOf(db, plan.settings, plan.pkg) }), style: styleOfSettings(plan.settings), times: [0.15, d * 0.5, d - 0.15] });
    previewReply(res, plan, sample, { missing: sample.missing });
  }

  router.post('/api/content/:id/clips/stock', async (req, res, { id }) => {
    const b = await readJson(req);
    const settings = getSettings();
    const asset = await downloadStock({ db, settings, apiKey: await secrets.get('pexels_api_key'), videoId: String(b.videoId ?? ''), contentId: id });
    ok(res, setSceneClip(db, settings, id, { sceneId: String(b.sceneId ?? ''), kind: 'stock', assetId: asset.id }));
  });

  router.post('/api/content/:id/clips/auto', (req, res, { id }) => {
    assertMayAutoPick(db, id);
    if (!secrets.has('pexels_api_key')) throw invalid('Add a free Pexels API key first (Setup → Secrets)');
    ok(res, enqueue(db, { type: 'content.stock_autopick', payload: { contentId: id }, idempotencyKey: `stock:${id}:${Date.now()}`, maxAttempts: 1 }), 202);
  });

  router.get('/api/stock/search', async (req, res, p, url) => {
    const now = Date.now();
    while (searches.length && searches[0] < now - 3_600_000) searches.shift();
    if (searches.length >= SEARCHES_PER_HOUR) throw invalid('Stock search limit reached for this hour (it protects your Pexels quota) — try again later');
    searches.push(now);
    const results = await searchStock({ apiKey: await secrets.get('pexels_api_key'), query: url.searchParams.get('q'), orientation: getSettings().stock.orientation });
    // Only what the picker needs; the file link is looked up again on the server when picked.
    ok(res, results.map(({ file, ...r }) => ({ ...r, quality: file ? `${file.width}×${file.height}` : null })));
  });
}
