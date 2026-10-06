// Layout & media: choose who is on screen (none / your photo / your camera clip / AI avatar
// clip), what fills each scene's clip half, and search/pick free stock clips (Pexels).
import fs from 'node:fs';
import path from 'node:path';
import { readJson, ok, mediaUrl, sniffMedia, streamToFile } from './http.js';
import { measureTake, takeVerdict } from '../media/take-check.js';
import { newId, safeFilename } from '../core/util.js';
import { paths } from '../config.js';
import { currentVersion } from '../content/store.js';
import { PRESENTER_KIND, setPresenter, setSceneClip, waitingFor, hasOwnNarration } from '../content/presenter-actions.js';
import { downloadStock, searchStock, sceneQuery } from '../media/stock.js';
import { VEO_SETTINGS, veoPrompt } from '../content/veo-prompt.js';
import { AI_PROMPT_MAX } from '../content/package-schema.js';
import { enqueue } from '../jobs/queue.js';
import { AppError, conflict, invalid } from '../core/errors.js';

const withUrl = (a) => (a ? { ...a, url: mediaUrl(paths.data, a.path) } : null);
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
    const pkg = version.package;
    const files = (kinds) => db.all(`SELECT * FROM assets WHERE kind IN (${kinds.map(() => '?').join(',')}) AND (content_id = ? OR content_id IS NULL) ORDER BY created_at DESC LIMIT 30`, ...kinds, id).map(withUrl);
    ok(res, {
      presenter: pkg.presenter ?? { mode: 'none', assetId: null, focusY: settings.presenter.focusY },
      defaults: { photoAssetId: settings.presenter.photoAssetId || null, focusY: settings.presenter.focusY, presenterHeight: settings.presenter.presenterHeight, background: settings.presenter.background },
      waitingFor: waitingFor(db, settings, id, pkg),
      ownNarration: hasOwnNarration(db, id),
      scenes: pkg.scenes.map((s) => ({
        id: s.id, role: s.role, narration: s.narration, visualType: s.visual.type,
        onScreen: s.visual.headline ?? s.visual.heading ?? s.visual.value ?? s.visual.label ?? '',
        clip: s.visual.type === 'media' ? 'media' : s.broll?.kind ?? 'visual',
        clipAsset: withUrl(s.broll?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', s.broll.assetId) : null),
        suggestedQuery: sceneQuery(s, pkg),
        // The prompt to paste into Veo (Flow / Gemini app): the one the clip was made from, the
        // scene's own written prompt, or a starting template.
        veoPrompt: s.broll?.kind === 'ai' && s.broll.prompt ? s.broll.prompt : veoPrompt(s, pkg),
      })),
      veo: { settings: VEO_SETTINGS, flowUrl: FLOW_URL },
      files: { photo: files([PRESENTER_KIND.photo]), camera: files([PRESENTER_KIND.camera]), avatar: files([PRESENTER_KIND.avatar]), recordings: files(['screen_recording']), stock: files(['stock_video']), ai: files(['ai_video']) },
      stockKey: secrets.has('pexels_api_key'),
    });
  });

  router.post('/api/content/:id/presenter', async (req, res, { id }) => {
    const b = await readJson(req);
    ok(res, setPresenter(db, getSettings(), id, { mode: String(b.mode ?? ''), assetId: b.assetId || null, focusY: b.focusY ?? null, background: b.background ? String(b.background) : null, studioGrade: b.studioGrade ?? null, backdropAssetId: b.backdropAssetId ? String(b.backdropAssetId) : null }));
  });

  router.post('/api/content/:id/clips', async (req, res, { id }) => {
    const b = await readJson(req);
    ok(res, setSceneClip(db, getSettings(), id, { sceneId: String(b.sceneId ?? ''), kind: String(b.kind ?? ''), assetId: b.assetId || null, prompt: b.prompt ? String(b.prompt).slice(0, AI_PROMPT_MAX) : null }));
  });

  router.post('/api/content/:id/clips/stock', async (req, res, { id }) => {
    const b = await readJson(req);
    const settings = getSettings();
    const asset = await downloadStock({ db, settings, apiKey: await secrets.get('pexels_api_key'), videoId: String(b.videoId ?? ''), contentId: id });
    ok(res, setSceneClip(db, settings, id, { sceneId: String(b.sceneId ?? ''), kind: 'stock', assetId: asset.id }));
  });

  router.post('/api/content/:id/clips/auto', (req, res, { id }) => {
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
