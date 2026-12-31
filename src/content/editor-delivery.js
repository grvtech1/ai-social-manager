// Inspectable editing recipes and local, whole-master delivery derivatives.
// Neither a recipe nor a reframed export can grant a render approval.
import fs from 'node:fs';
import path from 'node:path';
import { currentVersion, getItem, latestRender } from './store.js';
import { commandEditorDraft, getEditorDraft } from './edit-drafts.js';
import { conflict, invalid } from '../core/errors.js';
import { canonicalJson, newId, nowIso, parseJson, sha256, sha256File } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { paths } from '../config.js';
import { insideDir } from '../core/safe-paths.js';
import { ownedMediaFile } from './editor-preview.js';
import { mediaUrl } from '../web/http.js';
import { ffmpeg, probeMp4 } from '../media/ffmpeg.js';
import { filmDeletedAt, filmDeletedLine } from '../media/film-gone.js';
import { withX264Threads } from '../media/memory.js';
import { assertJobActive } from '../core/job-context.js';

const ASPECTS = Object.freeze({ '9:16': [1080, 1920], '1:1': [1080, 1080], '16:9': [1920, 1080] });
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const HASH = /^[a-f0-9]{64}$/;
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const sceneLayout = (scene) => scene.shot === 'cutaway' ? 'cutaway' : scene.layout ?? 'face';
const hasSource = (scene) => scene.visual?.type === 'media' || Boolean(scene.broll);
const sourceId = (scene) => scene.visual?.type === 'media' ? scene.visual.assetId : scene.broll?.assetId;
const realSource = (db, contentId, scene) => {
  const id = sourceId(scene);
  if (!id) return false;
  const asset = db.get('SELECT kind, content_id, illustrative, origin FROM assets WHERE id = ?', id);
  return asset && (asset.content_id === contentId || asset.content_id === null)
    && ['screen_recording', 'screenshot', 'page_still'].includes(asset.kind)
    && !asset.illustrative && asset.origin !== 'generated';
};

export function editorFormats(db, contentId, settings) {
  const draft = getEditorDraft(db, contentId);
  const pkg = draft.project.package;
  const presenter = ['photo', 'camera', 'avatar'].includes(pkg.presenter?.mode) && Boolean(pkg.presenter?.assetId);
  const screenScenes = pkg.scenes.filter((scene, i) => i > 0 && realSource(db, contentId, scene));
  const illustrative = pkg.scenes.filter((scene, i) => i > 0 && hasSource(scene) && scene.role !== 'demo');
  const unsafeDemo = pkg.scenes.some((scene) => scene.role === 'demo' && !realSource(db, contentId, scene));
  const recipes = [
    { id: 'face-story', name: 'Face story', description: 'Keep the presenter central and show real proof on the points that need it.', requirements: [{ text: 'An existing presenter source is selected', met: presenter }, { text: 'Demo points have a real screen or source', met: !unsafeDemo }], layout: (scene) => realSource(db, contentId, scene) ? 'split' : 'face', cardStyle: 'blue' },
    { id: 'screen-walkthrough', name: 'Screen walkthrough', description: 'Give real steps room to read. Use full-screen cutaways on recorded screens and keep the opening clear.', requirements: [{ text: 'At least one real screen recording, screenshot or source page is attached', met: screenScenes.length > 0 }, { text: 'Demo points have a real screen or source', met: !unsafeDemo }], layout: (scene) => realSource(db, contentId, scene) ? 'cutaway' : null, cardStyle: 'neo' },
    { id: 'illustrated-explainer', name: 'Illustrated explainer', description: 'Use attached illustrations or motion cards to explain the body while preserving real demos and the opening.', requirements: [{ text: 'At least one body point has an attached illustration, clip or motion card', met: illustrative.length > 0 }, { text: 'Demo points have a real screen or source', met: !unsafeDemo }], layout: (scene) => scene.role === 'demo' ? realSource(db, contentId, scene) ? 'cutaway' : null : hasSource(scene) ? 'cutaway' : null, cardStyle: 'pink' },
  ];
  const captions = { ...settings?.production?.captions, ...pkg.editSettings?.captions };
  const sfx = { ...settings?.production?.sfx, ...pkg.editSettings?.sfx };
  return { rev: draft.rev, stale: draft.stale, formats: recipes.map((recipe) => {
    const changes = [];
    const add = (id, label, reason, before, after, command) => { if (!same(before, after)) changes.push({ id, label, reason, before, after, command }); };
    // A hook always keeps the app's opening policy. A recipe never supplies footage or changes identity.
    for (const [i, scene] of pkg.scenes.entries()) {
      if (i === 0) continue;
      const layout = recipe.layout(scene);
      if (layout) add(`layout:${scene.id}`, `Point ${i + 1}: ${layout === 'cutaway' ? 'full-screen visual' : layout === 'split' ? 'presenter + visual' : 'presenter'}`, 'Use the source already attached to this point; narration, claims and source IDs stay unchanged.', sceneLayout(scene), layout, { type: 'scene.layout', sceneId: scene.id, layout });
    }
    add('captions:readable', 'Readable caption chunks', 'Keep sentences readable before adding emphasis. Caption text and timings stay unchanged.', captions.style ?? 'chunk', 'chunk', { type: 'captions.set', style: 'chunk' });
    add('captions:line', 'One caption line', 'Leave more room for the attached screen or presenter. The final render still checks readability and face clearance.', captions.maxLines ?? 2, 1, { type: 'captions.set', maxLines: 1 });
    add('style:card', `Card style: ${recipe.cardStyle}`, 'Use a consistent light card kit for this format.', pkg.cardStyle ?? 'auto', recipe.cardStyle, { type: 'style.set', cardStyle: recipe.cardStyle });
    add('sound:off', 'Keep optional effects quiet', 'Start with speech and proof; sound effects can be enabled later in the mixer.', Boolean(sfx.enabled), false, { type: 'sfx.set', enabled: false });
    return { id: recipe.id, name: recipe.name, description: recipe.description, requirements: recipe.requirements, changes };
  }) };
}

export function applyEditorFormat(db, contentId, settings, { rev, formatId, selectedChangeIds } = {}) {
  if (!Number.isSafeInteger(rev) || rev < 0 || typeof formatId !== 'string' || !Array.isArray(selectedChangeIds) || !selectedChangeIds.length || selectedChangeIds.length > 30 || selectedChangeIds.some((id) => typeof id !== 'string') || new Set(selectedChangeIds).size !== selectedChangeIds.length) throw invalid('Choose at least one distinct proposed change');
  return db.tx(() => {
    const offered = editorFormats(db, contentId, settings);
    if (offered.rev !== rev || offered.stale) throw conflict('The draft changed before the format was applied', 'Open the proposed changes again before applying them.');
    const format = offered.formats.find((f) => f.id === formatId);
    if (!format) throw invalid('Choose one of the offered formats');
    if (format.requirements.some((r) => !r.met)) throw conflict('This format is waiting for its required source', 'Attach the listed source first. The recipe will not invent a presenter or proof.');
    const chosen = selectedChangeIds.map((id) => format.changes.find((c) => c.id === id));
    if (chosen.some((c) => !c)) throw invalid('A selected change is no longer in this proposal');
    let draft = getEditorDraft(db, contentId);
    for (const change of chosen) draft = commandEditorDraft(db, contentId, draft.rev, change.command);
    db.audit('owner', 'editor.format', contentId, { formatId, changes: selectedChangeIds, rev: draft.rev });
    return { draft, appliedChangeIds: selectedChangeIds, needsApply: true };
  });
}

function checkedMaster(db, contentId, { versionId, renderId, videoSha256 } = {}) {
  getItem(db, contentId);
  const version = currentVersion(db, contentId);
  if (!version || version.id !== versionId) throw conflict('The applied version changed', 'Open Delivery again to export the current full render.');
  const render = latestRender(db, version.id);
  if (!render || render.id !== renderId || (videoSha256 && render.video_sha256 !== videoSha256)) throw conflict('The full render changed', 'Choose the latest full render before exporting another aspect ratio.');
  const gone = filmDeletedAt(render);
  if (gone) throw conflict(filmDeletedLine(gone));
  if (!HASH.test(render.video_sha256 ?? '') || !ownedMediaFile(render.video_path) || !Number.isFinite(render.duration_s) || render.duration_s <= 0 || render.duration_s > 3600) throw invalid('The full render is missing or its identity is incomplete');
  return { version, render };
}
function outputPath(contentId, deliveryId, name) {
  if (!ID.test(contentId) || !ID.test(deliveryId)) return null;
  return path.join(paths.exports, contentId, deliveryId, name);
}
function ownedOutput(file) {
  try { return fs.statSync(file).isFile() && fs.existsSync(paths.exports) && insideDir(fs.realpathSync(paths.exports), fs.realpathSync(file)); } catch { return false; }
}
function publicOutput(contentId, raw) {
  try {
  if (raw?.format !== 'ai-popup-delivery' || !ASPECTS[raw.aspectRatio] || !HASH.test(raw.videoSha256 ?? '') || !HASH.test(raw.sourceVideoSha256 ?? '') || !ID.test(raw.deliveryId ?? '') || !ID.test(raw.versionId ?? '') || !ID.test(raw.renderId ?? '') || raw.needsReview !== true || raw.inheritedApproval !== false) return null;
  const video = outputPath(contentId, raw.deliveryId, 'delivery.mp4');
  const manifest = outputPath(contentId, raw.deliveryId, 'manifest.json');
  if (!video || !ownedOutput(video) || !ownedOutput(manifest)) return null;
  if (fs.statSync(manifest).size > 64 * 1024) return null;
  const saved = parseJson(fs.readFileSync(manifest, 'utf8'), null);
  const stat = fs.statSync(video);
  const [width, height] = ASPECTS[raw.aspectRatio];
  if (!saved || saved.format !== raw.format || saved.schemaVersion !== 1 || saved.deliveryId !== raw.deliveryId || saved.contentId !== contentId
    || saved.videoSha256 !== raw.videoSha256 || saved.sourceVideoSha256 !== raw.sourceVideoSha256 || saved.renderId !== raw.renderId || saved.versionId !== raw.versionId
    || saved.aspectRatio !== raw.aspectRatio || saved.width !== width || saved.height !== height || raw.width !== width || raw.height !== height
    || saved.needsReview !== true || saved.inheritedApproval !== false || saved.framing !== 'contain-whole-master' || saved.cropping !== false
    || !Number.isSafeInteger(saved.videoBytes) || saved.videoBytes <= 0 || stat.size !== saved.videoBytes
    || !Number.isFinite(saved.videoMtimeMs) || stat.mtimeMs !== saved.videoMtimeMs) return null;
  for (const extension of ['srt', 'vtt']) {
    const caption=saved.captions?.[extension];
    if (!caption) continue;
    const file=outputPath(contentId,raw.deliveryId,`captions.${extension}`);
    if (caption.file!==`captions.${extension}` || !HASH.test(caption.sha256??'') || !ownedOutput(file) || fs.statSync(file).size>2_000_000 || sha256(fs.readFileSync(file))!==caption.sha256) return null;
  }
  return { format: raw.format, deliveryId: raw.deliveryId, aspectRatio: raw.aspectRatio, renderId: raw.renderId, versionId: raw.versionId, sourceVideoSha256: raw.sourceVideoSha256, videoSha256: raw.videoSha256, width: raw.width, height: raw.height, needsReview: true, inheritedApproval: false, framing: 'contain-whole-master', videoUrl: mediaUrl(paths.data, video), manifestUrl: mediaUrl(paths.data, manifest), srtUrl: ownedOutput(outputPath(contentId, raw.deliveryId, 'captions.srt')) ? mediaUrl(paths.data, outputPath(contentId, raw.deliveryId, 'captions.srt')) : null, vttUrl: ownedOutput(outputPath(contentId, raw.deliveryId, 'captions.vtt')) ? mediaUrl(paths.data, outputPath(contentId, raw.deliveryId, 'captions.vtt')) : null };
  } catch { return null; } // Files removed during validation are unavailable, never a reusable success.
}

export function editorDeliveryStatus(db, contentId) {
  const item = getItem(db, contentId);
  const version = currentVersion(db, item.id);
  const render = version ? latestRender(db, version.id) : null;
  const rows = db.all("SELECT id,status,last_error,result_json,payload_json FROM jobs WHERE type='editor.delivery' AND json_extract(payload_json,'$.contentId')=? ORDER BY created_at DESC,rowid DESC LIMIT 30", contentId);
  const jobs = rows.map((j) => {
    const payload = parseJson(j.payload_json, {});
    let output = j.status === 'succeeded' ? publicOutput(contentId, parseJson(j.result_json, null)) : null;
    if (output && (payload.contentId !== contentId || output.versionId !== payload.versionId || output.renderId !== payload.renderId || output.sourceVideoSha256 !== payload.videoSha256 || output.aspectRatio !== payload.aspectRatio)) output = null;
    return { id: j.id, status: j.status, last_error: j.last_error, aspectRatio: parseJson(j.payload_json, {}).aspectRatio, result: output ? { ...output, current: output.versionId === version?.id && output.renderId === render?.id } : null };
  });
  return { versionId: version?.id ?? null, render: render && ownedMediaFile(render.video_path) ? { id: render.id, videoSha256: render.video_sha256, seconds: render.duration_s } : null, jobs, outputs: jobs.flatMap((j) => j.result ? [j.result] : []) };
}
export function queueEditorDelivery(db, contentId, body) {
  if (!ASPECTS[body?.aspectRatio]) throw invalid('Choose 9:16, 1:1 or 16:9');
  return db.tx(() => {
    const { version, render } = checkedMaster(db, contentId, body);
    const idempotencyKey = `editor-delivery:${render.id}:${render.video_sha256}:${body.aspectRatio}`;
    const existing = db.get('SELECT status,result_json FROM jobs WHERE idempotency_key = ?', idempotencyKey);
    const output = existing?.status === 'succeeded' ? publicOutput(contentId, parseJson(existing.result_json, null)) : null;
    const reusable = output && output.versionId === version.id && output.renderId === render.id && output.sourceVideoSha256 === render.video_sha256 && output.aspectRatio === body.aspectRatio;
    // Finished work can be recreated after its derivative disappears or fails validation.
    // enqueue itself still keeps queued/running/paused work single-flight, even with allowRepeat.
    return { job: enqueue(db, { type: 'editor.delivery', payload: { contentId, versionId: version.id, renderId: render.id, videoSha256: render.video_sha256, aspectRatio: body.aspectRatio }, idempotencyKey, allowRepeat: Boolean(existing && !reusable), maxAttempts: 1 }), needsReview: true, inheritedApproval: false };
  });
}

export function deliveryGeometry(stream, aspectRatio) {
  const target = ASPECTS[aspectRatio];
  if (!target) throw invalid('Unsupported delivery aspect ratio');
  let width = Number(stream?.width), height = Number(stream?.height);
  const rotation = Number(stream?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? stream?.tags?.rotate ?? 0);
  const [sn, sd] = String(stream?.sample_aspect_ratio ?? '1:1').split(':').map(Number);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || width > 16384 || height > 16384) throw invalid('The master video has invalid dimensions');
  const sar = sn > 0 && sd > 0 ? sn / sd : 1;
  width *= sar;
  if (Math.abs(rotation % 180) === 90) [width, height] = [height, width];
  const [w, h] = target;
  const factor = Math.min(w / width, h / height);
  const cw = Math.min(w, Math.max(2, Math.floor(width * factor / 2) * 2));
  const ch = Math.min(h, Math.max(2, Math.floor(height * factor / 2) * 2));
  return { width: w, height: h, content: { x: Math.floor((w - cw) / 4) * 2, y: Math.floor((h - ch) / 4) * 2, width: cw, height: ch }, framing: 'contain-whole-master', cropping: false };
}

async function copyCaption(source, destination) {
  if (!source) return null;
  if (!ownedMediaFile(source) || fs.statSync(source).size > 2_000_000) throw invalid('A caption file is missing or outside the render storage');
  const hash = await sha256File(source);
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  if (await sha256File(destination) !== hash || await sha256File(source) !== hash) throw conflict('A caption file changed while exporting');
  return { file: path.basename(destination), sha256: hash };
}

export async function renderEditorDelivery({ db, contentId, versionId, renderId, videoSha256, aspectRatio, run = ffmpeg, inspect = probeMp4 }) {
  if (!ASPECTS[aspectRatio] || !ID.test(contentId ?? '') || !HASH.test(videoSha256 ?? '')) throw invalid('The delivery job is incomplete');
  const { render } = checkedMaster(db, contentId, { versionId, renderId, videoSha256 });
  if (await sha256File(render.video_path) !== videoSha256) throw conflict('The full render changed on disk');
  const sourceProbe = await inspect(render.video_path);
  const stream = sourceProbe.streams?.find((s) => s.codec_type === 'video');
  const geometry = deliveryGeometry(stream, aspectRatio);
  const duration = Number(sourceProbe.format?.duration);
  if (!Number.isFinite(duration) || Math.abs(duration - render.duration_s) > 0.3) throw invalid('The full render duration no longer matches its saved record');
  const sourceAudio = sourceProbe.streams.some((s) => s.codec_type === 'audio');
  fs.mkdirSync(paths.exports, { recursive: true });
  if (!insideDir(fs.realpathSync(paths.data), fs.realpathSync(paths.exports))) throw invalid('Export storage must stay inside the app data folder');
  const parent = path.join(paths.exports, contentId);
  fs.mkdirSync(parent, { recursive: true });
  if (!insideDir(fs.realpathSync(paths.exports), fs.realpathSync(parent))) throw invalid('The delivery folder is outside export storage');
  const deliveryId = newId('delivery');
  const dir = path.join(parent, deliveryId);
  fs.mkdirSync(dir); // This new operation never reuses or overwrites another export folder.
  const pending = path.join(dir, 'delivery.pending.mp4');
  const out = path.join(dir, 'delivery.mp4');
  const made = [pending, out, path.join(dir, 'captions.srt'), path.join(dir, 'captions.vtt'), path.join(dir, 'manifest.json')];
  try {
    const { width, height, content } = geometry;
    // FFmpeg autorotates the source. Normalize SAR before the measured contain frame.
    const vf = `scale=trunc(iw*sar/2)*2:ih,setsar=1,scale=${content.width}:${content.height},pad=${width}:${height}:${content.x}:${content.y}:color=0xF3F5FF,format=yuv420p`;
    await withX264Threads(1, () => run(['-protocol_whitelist', 'file', '-f', 'mp4', '-i', render.video_path, '-map', '0:v:0', '-map', '0:a:0?', '-vf', vf, '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-map_metadata', '-1', pending], { cwd: dir, timeoutMs: 30 * 60_000 }));
    const actual = await inspect(pending);
    const video = actual.streams?.find((s) => s.codec_type === 'video');
    if (video?.width !== width || video?.height !== height || Math.abs(Number(actual.format?.duration) - duration) > 0.3 || sourceAudio && !actual.streams?.some((s) => s.codec_type === 'audio')) throw invalid('The delivery output is incomplete or has the wrong frame');
    const srt = await copyCaption(render.srt_path, path.join(dir, 'captions.srt'));
    const vtt = await copyCaption(render.vtt_path, path.join(dir, 'captions.vtt'));
    if (await sha256File(render.video_path) !== videoSha256) throw conflict('The source render changed during export');
    checkedMaster(db, contentId, { versionId, renderId, videoSha256 });
    assertJobActive();
    fs.renameSync(pending, out);
    const outputHash = await sha256File(out);
    const stat = fs.statSync(out);
    const manifest = { format: 'ai-popup-delivery', schemaVersion: 1, deliveryId, contentId, versionId, renderId, sourceVideoSha256: videoSha256, videoSha256: outputHash, videoBytes: stat.size, videoMtimeMs: stat.mtimeMs, aspectRatio, width, height, durationSeconds: Number(actual.format.duration), framing: 'contain-whole-master', contentFrame: content, cropping: false, watermarkPreservedByWholeFrame: true, captions: { srt, vtt }, needsReview: true, inheritedApproval: false, createdAt: nowIso() };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { encoding: 'utf8', flag: 'wx' });
    db.audit('owner', 'editor.delivery', contentId, { deliveryId, versionId, renderId, aspectRatio, sourceVideoSha256: videoSha256, outputHash });
    return publicOutput(contentId, manifest);
  } catch (err) {
    // Only named derivatives in this operation's freshly created directory are removed.
    for (const file of made) fs.rmSync(file, { force: true });
    throw err;
  }
}
