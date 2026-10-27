// A local still of the exact motion-card renderer. Reads a saved draft; never queues a render.
import { deflateSync } from 'node:zlib';
import { ok, send } from './http.js';
import { getEditorDraft } from '../content/edit-drafts.js';
import { currentVersion, latestRender } from '../content/store.js';
import { canonicalJson, parseJson } from '../core/util.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { chooseLayout, motionSpecFor, sceneLayouts, splitOrderOf } from '../media/render.js';
import { faceFrame, layoutFrame, splitFrame } from '../media/slides.js';
import { pageFrameFor } from '../media/page-motion.js';
import { createMotionCard } from '../media/motion-cards.js';
import { styleOfSettings, withCardStyle } from '../media/card-style.js';
import { withEditSettings } from '../media/edit-settings.js';

const sameNarration = (pkg) => pkg.scenes.map(({ id, narration }) => ({ id, narration }));
const defaultControl = () => ({ x: 0.5, y: 0.5, scale: 1, opacity: 1, keyframes: [] });

function queryOf(req, url) {
  const query = (url ?? new URL(req.url, 'http://127.0.0.1')).searchParams;
  if ([...query.keys()].some((key) => !['rev', 'at'].includes(key))) throw invalid('Unsupported motion preview option');
  const rawRev = query.get('rev');
  const rawAt = query.get('at');
  if (rawRev === null || !/^\d+$/.test(rawRev)) throw invalid('Open the current draft before previewing its motion');
  const rev = Number(rawRev);
  const at = rawAt === null ? null : Number(rawAt);
  if (!Number.isSafeInteger(rev) || (rawAt !== null && (rawAt.trim() === '' || !Number.isFinite(at) || at < 0 || at > 3600))) throw invalid('Motion preview needs a valid revision and scene-local time');
  return { rev, at };
}

/** Shared by JSON/frame routes so the canvas cannot diverge from the renderer's local card geometry. */
export function editorMotionPreview(db, givenSettings, contentId, sceneId, { rev, at = null }) {
  const draft = getEditorDraft(db, contentId);
  if (draft.rev !== rev || draft.stale) throw conflict('The draft changed before this motion preview', 'Reload the editor before moving this card.');
  const pkg = draft.project.package;
  const index = pkg.scenes.findIndex((scene) => scene.id === sceneId);
  if (index < 0) throw notFound('Motion scene');
  const scene = pkg.scenes[index];
  if (scene.broll?.kind !== 'motion' || !scene.broll.motion || scene.visual.type === 'media') throw invalid('Choose a scene that actually renders a motion card');
  const settings = withEditSettings(withCardStyle(givenSettings, pkg), pkg);
  const layout = chooseLayout(db, settings, pkg);
  const face = layout === 'face' || layout === 'mixed';
  const split = layout === 'split';
  if (face && index === 0 && scene.role === 'hook') throw invalid('The opening keeps your face; its motion card is not rendered');
  const perScene = face ? sceneLayouts(db, settings, pkg) : [];
  const splitHere = split || (face && perScene[index] === 'split');
  const frame = face ? faceFrame(settings) : split ? splitFrame(settings, splitOrderOf(settings, pkg)) : layoutFrame(settings);
  const geometry = pageFrameFor(settings, { full: face ? !splitHere : !split, splitF: splitHere ? splitFrame(settings, splitOrderOf(settings, pkg)) : frame });
  const version = currentVersion(db, contentId);
  const unchanged = version?.id === draft.baseVersionId
    && canonicalJson(sameNarration(pkg)) === canonicalJson(sameNarration(version.package))
    && canonicalJson(pkg.takePlan ?? null) === canonicalJson(version.package.takePlan ?? null)
    && canonicalJson(pkg.voice ?? null) === canonicalJson(version.package.voice ?? null);
  const render = unchanged ? latestRender(db, draft.baseVersionId) : null;
  const timing = parseJson(render?.timings_json, {}).scenes?.find((s) => s.sceneId === sceneId || s.id === sceneId);
  const measuredDuration = timing && Number.isFinite(timing.start) && Number.isFinite(timing.end) && timing.end > timing.start ? timing.end - timing.start : null;
  const pace = Number(settings.production.wordsPerSecond);
  const estimate = Math.max(1.2, scene.narration.trim().split(/\s+/).length / (pace > 0 && Number.isFinite(pace) ? pace : 2.5) + Number(settings.production.scenePadSeconds ?? 0));
  const duration = measuredDuration ?? Math.min(3600, estimate);
  const when = at === null ? Math.max(0, duration - 0.05) : at;
  if (when > duration) throw invalid('Choose a preview time inside this point');
  const control = structuredClone(pkg.editSettings?.transforms?.find((c) => c.sceneId === sceneId) ?? defaultControl());
  const { spec, sources } = motionSpecFor(scene, pkg);
  // No real word clock is stored on a draft. Item reveals remain explicitly estimated here.
  const card = createMotionCard({ spec, duration, frame: geometry, style: styleOfSettings(settings), cardSeed: index, sources, control });
  const root = `/api/content/${encodeURIComponent(contentId)}/editor/motion/${encodeURIComponent(sceneId)}`;
  return {
    view: {
      rev, sceneId, area: card.area, frame: { w: geometry.w, h: geometry.h },
      durationEstimate: duration, timing: measuredDuration === null ? 'estimated' : 'measured', at: when,
      wordTiming: 'estimated', notes: [...card.notes, 'Item reveals use estimated word timing in this still. Check the applied video for spoken-word synchronization.'],
      imageUrl: `${root}/frame.png?rev=${rev}&at=${when}`, control,
    },
    frameAt: () => card.frameAt(when),
  };
}

// PNG framing only: pixel content comes directly from createMotionCard.frameAt, including its background.
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, bytes) {
  const name = Buffer.from(type), out = Buffer.alloc(12 + bytes.length);
  out.writeUInt32BE(bytes.length, 0); name.copy(out, 4); bytes.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([name, bytes])), out.length - 4);
  return out;
}
export function motionRgbaPng(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 1080 * 1920 || rgba.length !== width * height * 4) throw invalid('Invalid motion preview pixels');
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}

export function registerEditorMotion(router, { db, getSettings }) {
  router.get('/api/content/:id/editor/motion/:sceneId', (req, res, { id, sceneId }, url) => {
    ok(res, editorMotionPreview(db, getSettings(), id, sceneId, queryOf(req, url)).view);
  });
  router.get('/api/content/:id/editor/motion/:sceneId/frame.png', (req, res, { id, sceneId }, url) => {
    const preview = editorMotionPreview(db, getSettings(), id, sceneId, queryOf(req, url));
    send(res, 200, motionRgbaPng(preview.frameAt(), preview.view.frame.w, preview.view.frame.h), { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
  });
}
