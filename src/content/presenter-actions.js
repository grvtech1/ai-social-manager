// Presenter and clip-half actions from the Studio. Each one stores a new version (so any
// approval is revoked and the video is reviewed again) and queues a render — unless the video
// is waiting for one of your recordings, in which case it waits instead of failing.
import { addVersion, currentVersion, getItem } from './store.js';
import { applyPresenter, presenterMode, setBroll, withDisclosures } from './presenter.js';
import { PRESENTER_MODES, BROLL_KINDS, STUDIO_GRADE_NAMES } from './package-schema.js';
import { enqueue } from '../jobs/queue.js';
import { stockCredit } from '../media/stock.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';

const CLIP_MODES = new Set(['camera', 'avatar']);
export const PRESENTER_KIND = { photo: 'presenter_photo', camera: 'presenter_video', avatar: 'avatar_video' };
const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);

export const hasOwnNarration = (db, contentId) => Boolean(db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", contentId));

/** What this video is waiting for from you before it can render, or null. */
export function waitingFor(db, settings, contentId, pkg) {
  const mode = presenterMode(pkg);
  if (CLIP_MODES.has(mode) && !pkg.presenter.assetId) return `your ${mode === 'avatar' ? 'AI avatar' : 'camera'} clip`;
  if (mode === 'photo' && !(pkg.presenter.assetId || settings.presenter.photoAssetId)) return 'your presenter photo (Setup → Presenter)';
  if (!CLIP_MODES.has(mode) && settings.production.voice.provider === 'upload' && !hasOwnNarration(db, contentId)) return 'your voice recording';
  return null;
}

/** Hold a freshly scripted video until your recording arrives (no failed renders). */
export function holdIfWaiting(db, settings, contentId) {
  const wait = waitingFor(db, settings, contentId, currentVersion(db, contentId).package);
  if (wait) db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `Waiting for ${wait}`, contentId);
  return wait;
}

function current(db, contentId) {
  const item = getItem(db, contentId);
  if (LOCKED.has(item.state)) throw conflict(`This video is ${item.state}`, 'Edit the script first (that creates a new version to review) if you want to change it.');
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script yet');
  return version.package;
}

function saveAndRender(db, settings, contentId, pkg, note) {
  const v = addVersion(db, contentId, pkg, { createdBy: 'owner', note, actor: 'owner' });
  const wait = holdIfWaiting(db, settings, contentId);
  if (wait) return { versionNo: v.version_no, waitingFor: wait };
  enqueue(db, { type: 'content.render', payload: { contentId, chain: true }, idempotencyKey: `render:${v.id}`, maxAttempts: 2 });
  return { versionNo: v.version_no, queued: true };
}

function assetOfKind(db, id, kinds) {
  const a = db.get('SELECT * FROM assets WHERE id = ?', id);
  if (!a) throw notFound('File');
  if (!kinds.includes(a.kind)) throw invalid(`That file is a ${a.kind.replace(/_/g, ' ')}; this needs a ${kinds.map((k) => k.replace(/_/g, ' ')).join(' or ')}`);
  return a;
}

export function setPresenter(db, settings, contentId, { mode, assetId = null, focusY = null, background = null, studioGrade = null, backdropAssetId = null }) {
  if (!PRESENTER_MODES.includes(mode)) throw invalid('Choose none, photo, camera or avatar');
  if (background !== null && background !== undefined && !['original', 'studio'].includes(background)) throw invalid('Background must be original or studio');
  if (studioGrade !== null && !STUDIO_GRADE_NAMES.includes(studioGrade)) throw invalid('Choose a valid studio colour profile');
  if (assetId) assetOfKind(db, assetId, [PRESENTER_KIND[mode]]);
  if (backdropAssetId) assetOfKind(db, backdropAssetId, ['studio_backdrop']);
  if (mode === 'photo' && !assetId && !settings.presenter.photoAssetId) throw invalid('Upload your photo first (Setup → Presenter, or here)');
  const pkg = current(db, contentId);
  const face = focusY === null || focusY === undefined ? pkg.presenter?.focusY ?? settings.presenter.focusY : Math.min(1, Math.max(0, Number(focusY)));
  // Camera clips: this video's background choice, else the one it had, else the Setup default.
  // Avatar clips: this video's choice or the one it had (a photo avatar keeps its own background).
  const bg = mode === 'camera' ? background ?? pkg.presenter?.background ?? settings.presenter.background : mode === 'avatar' ? background ?? pkg.presenter?.background : undefined;
  // An avatar clip made with your cloned voice is disclosed as a synthetic voice.
  const clonedVoice = mode === 'avatar' && assetId ? parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', assetId)?.meta_json, {})?.voice === 'clone' : false;
  const next = applyPresenter(pkg, { mode, assetId, focusY: face, background: bg, studioGrade, clonedVoice, ...(backdropAssetId ? { backdrop: { assetId: backdropAssetId } } : {}) }, { ownVoice: hasOwnNarration(db, contentId) });
  return saveAndRender(db, settings, contentId, next, `Presenter: ${mode}`);
}

const CLIP_ASSET_KIND = { stock: 'stock_video', recording: 'screen_recording', ai: 'ai_video' };

/** True when any scene plays an AI-generated clip (they are always disclosed). */
export const usesAiClips = (pkg) => pkg.scenes.some((s) => s.broll?.kind === 'ai' && s.broll.assetId);

export function setSceneClip(db, settings, contentId, { sceneId, kind, assetId = null, prompt = null }) {
  if (!BROLL_KINDS.includes(kind)) throw invalid('Choose visual, stock, recording or ai');
  const pkg = current(db, contentId);
  const scene = pkg.scenes.find((s) => s.id === sceneId);
  if (!scene) throw notFound('Scene');
  if (scene.visual.type === 'media') throw invalid('This scene already shows your media');
  if ((kind === 'stock' || kind === 'ai') && scene.role === 'demo') throw invalid(`A demo scene must show the real thing — use a screen recording, not ${kind === 'ai' ? 'an AI clip' : 'a stock clip'}`);
  if (kind !== 'visual') assetOfKind(db, assetId, [CLIP_ASSET_KIND[kind]]);
  const withClip = setBroll(pkg, sceneId, { kind, assetId, ...(kind === 'ai' && prompt ? { prompt } : {}) });
  // Realistic AI video is labelled on screen (render) and on both platforms (these flags).
  const next = withDisclosures(withClip, { stockFootage: stockCredit(db, withClip), syntheticVideo: usesAiClips(withClip) });
  return saveAndRender(db, settings, contentId, next, `Scene ${pkg.scenes.indexOf(scene) + 1}: ${kind === 'ai' ? 'AI' : kind} clip`);
}

export function applyStockPicks(db, settings, contentId, picks) {
  const pkg = current(db, contentId);
  let next = pkg;
  for (const [sceneId, assetId] of Object.entries(picks)) next = setBroll(next, sceneId, { kind: 'stock', assetId });
  if (next === pkg) return { picked: 0 };
  next = withDisclosures(next, { stockFootage: stockCredit(db, next), syntheticVideo: usesAiClips(next) });
  return { picked: Object.keys(picks).length, ...saveAndRender(db, settings, contentId, next, `Stock clips for ${Object.keys(picks).length} scene(s)`) };
}

/** After you upload a recording for a video, use it straight away (new version + render). */
export function onAssetUploaded(db, settings, asset, { focusY = null, background = null, studioGrade = null } = {}) {
  if (!asset.content_id) return null;
  const item = getItem(db, asset.content_id);
  if (LOCKED.has(item.state) || !item.current_version_id) return null;
  if (asset.kind === 'presenter_video') return setPresenter(db, settings, asset.content_id, { mode: 'camera', assetId: asset.id, focusY, background, studioGrade });
  if (asset.kind === 'avatar_video') return setPresenter(db, settings, asset.content_id, { mode: 'avatar', assetId: asset.id, focusY, background, studioGrade });
  if (asset.kind === 'audio_narration' && !CLIP_MODES.has(presenterMode(currentVersion(db, asset.content_id).package))) {
    const next = withDisclosures(currentVersion(db, asset.content_id).package, { syntheticVoice: false });
    return saveAndRender(db, settings, asset.content_id, next, 'Your narration added');
  }
  return null;
}
