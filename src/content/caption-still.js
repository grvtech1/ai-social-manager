// Captions and sound (#/captions): one caption exactly as the video will burn it for what the draft says now, and a picture of this video with no caption on it.
// Read only. Words, size and place are read out of buildAss itself (the file the video is burned with), so the still cannot drift from the render.
import fs from 'node:fs';
import path from 'node:path';
import { LOOKS } from '../../public/v5/features/edit/capfx/index.js';
import { captionTexts, hasHindiLetters } from '../../public/v5/features/edit/capfx/preview.js';
import { buildAss, captionKeyTerms, captionLimits, pointCues, timeWords } from '../media/captions.js';
import { cardStyleId, withCardStyle } from '../media/card-style.js';
import { faceCaptionZone } from '../media/face-caption-zone.js';
import { chooseLayout, clipSourceFor, splitFrameOf } from '../media/render.js';
import { H, W, layoutFrame } from '../media/slides.js';
import { paths } from '../config.js';
import { insideDir } from '../core/safe-paths.js';
import { canonicalJson, parseJson } from '../core/util.js';
import { mediaUrl } from '../web/http.js';
import { captionFace } from './caption-face.js';
import { getEditorDraft } from './edit-drafts.js';
import { withEditSettings } from '../media/edit-settings.js';
import { presenterMode } from './presenter.js';
import { currentVersion } from './store.js';

const RECENT = 8;

/** What buildAss wrote for its first caption: { lines: [[word]], size, x, bottom } in pixels of the 1080 x 1920 frame. */
export function captionOfAss(ass) {
  const rows = ass.split('\n');
  const style = rows.find((r) => r.startsWith('Style: Caption,')).slice('Style: '.length).split(',');
  const parts = rows.find((r) => r.startsWith('Dialogue: ')).split(',');
  const text = parts.slice(9).join(','); // the nine fields before the text have no comma
  const tags = text.match(/^(?:\{[^}]*\})*/)[0];
  const pos = tags.match(/\\pos\(([\d.]+),([\d.]+)\)/);
  const size = tags.match(/\\fs(\d+)/);
  const [fontSize, marginL, marginR, marginV] = [2, 19, 20, 21].map((i) => Number(style[i]));
  return {
    lines: text.replace(/\{[^}]*\}/g, '').split('\\N').map((line) => line.split(' ').filter(Boolean)),
    size: size ? Number(size[1]) : fontSize,
    x: pos ? Number(pos[1]) : (marginL + W - marginR) / 2,
    bottom: pos ? Number(pos[2]) : H - (Number(parts[7]) || marginV),
  };
}

const drawnFrom = (scene) => canonicalJson({ narration: scene.narration, visual: scene.visual ?? null, broll: scene.broll ?? null });

/** A line whose moving footage, web page or motion card the video shows: its scene_i.png is only the card drawn round or under it. */
const showsClip = (db, scene) => {
  const src = clipSourceFor(db, scene);
  return src.kind !== 'visual' && !(src.kind === 'media' && !/video|recording/.test(src.asset?.kind ?? ''));
};

/** The newest picture the renderer drew of a line that still reads and looks the same: { scene, file, timings } or null. */
function pictureOf(db, settings, rows, pkg) {
  const style = cardStyleId(settings, pkg);
  for (const row of rows) {
    const made = parseJson(row.package_json, {});
    if (cardStyleId(settings, made) !== style) continue;
    const then = made.scenes ?? [];
    for (const scene of pkg.scenes) {
      if (showsClip(db, scene)) continue;
      const i = then.findIndex((s) => s.id === scene.id && drawnFrom(s) === drawnFrom(scene));
      if (i < 0 || !row.dir) continue;
      const file = path.join(row.dir, `scene_${i}.png`);
      if (insideDir(paths.media, file) && fs.existsSync(file)) return { scene, file, timings: parseJson(row.timings_json, {}) };
    }
  }
  return null;
}

/** The words the video shows together: the first caption of the line with two words or more (so a look can mark one). */
function cueText(scene, seconds, { settings, frame }) {
  const texts = pointCues([timeWords(scene.narration, 0, seconds || undefined)], captionLimits(settings, frame), Infinity).map((cue) => cue.text);
  return texts.find((t) => t.includes(' ')) ?? texts[0] ?? '';
}

/** Every caption of the script, for judging the room they need (their times do not matter for that). */
const videoCues = (pkg, { settings, frame }) => pkg.scenes.flatMap((scene) => pointCues([timeWords(String(scene.narration ?? ''), 0)], captionLimits(settings, frame), Infinity));

/**
 * -> { kinetic, hand, presenter, faceMeasured, picture: url | null, caption: { lines, size, x, bottom } | null }
 * picture: only for a video whose whole frame is the app's own drawing (no presenter); caption: null for moving words (not drawn here).
 */
export function captionStill(db, given, contentId) {
  const draft = getEditorDraft(db, contentId);
  const pkg = draft.stale ? currentVersion(db, contentId).package : draft.project.package;
  const settings = withEditSettings(withCardStyle(given, pkg), pkg);
  const presenter = presenterMode(pkg) !== 'none';
  const rows = db.all(
    `SELECT r.dir, r.timings_json, v.package_json FROM renders r JOIN content_versions v ON v.id = r.version_id
     WHERE r.content_id = ? AND r.status IN ('succeeded', 'preview') ORDER BY r.created_at DESC, r.rowid DESC LIMIT ?`,
    contentId, RECENT,
  );
  const found = presenter ? null : pictureOf(db, given, rows, pkg);

  const layout = chooseLayout(db, settings, pkg);
  const face = layout === 'face' || layout === 'mixed';
  const split = layout === 'split';
  const clearance = captionFace(db, settings, contentId, pkg); // where his face stands in a face-first video
  const zone = faceCaptionZone(settings, { face, faceMeasured: Boolean(clearance), chin: clearance?.faceBottom }).settings;
  const frame = split ? splitFrameOf(db, settings, pkg) : layoutFrame(zone);
  const capSettings = split ? { ...zone, production: { ...zone.production, captions: { ...zone.production.captions, maxLines: frame.captionMaxLines } } } : zone;
  const cap = capSettings.production.captions;
  const hand = pkg.editSettings?.captions?.cues?.length ? pkg.editSettings.captions.cues : null;
  const kinetic = cap.style === 'kinetic' && !hand;

  const scene = found?.scene ?? pkg.scenes.find((s) => String(s.narration ?? '').trim()) ?? null;
  const seconds = (found?.timings ?? parseJson(rows[0]?.timings_json, {})).scenes?.find((s) => s.sceneId === scene?.id)?.speech ?? 0;
  const text = hand ? String(hand[0].text ?? '') : scene ? cueText(scene, seconds, { settings: capSettings, frame }) : '';
  const cue = { start: 0, end: 2, text, ...(clearance ? { faceTop: clearance.faceTop, faceBottom: clearance.faceBottom } : {}) };
  const how = { frame, keyTerms: cap.keyTerms ? captionKeyTerms(pkg) : null, byHand: Boolean(hand), hindi: hasHindiLetters(captionTexts(pkg)) };
  const inLook = (highlightStyle) => ({ ...capSettings, production: { ...capSettings.production, captions: { ...cap, highlightStyle } } });
  // which moving looks the video would leave for the plain one, for want of room beside his face: judged over every caption, as the video is
  const every = kinetic || !clearance ? [] : (hand ?? videoCues(pkg, { settings: capSettings, frame })).map(({ start, end, text: said }) => ({ start, end, text: said, faceTop: clearance.faceTop, faceBottom: clearance.faceBottom }));
  const crowded = Object.keys(LOOKS).filter((style) => every.length && buildAss(every, { ...how, settings: inLook(style) }).plainForRoom);
  const built = text && !kinetic ? buildAss([cue], { ...how, settings: crowded.includes(cap.highlightStyle) ? inLook('colour') : capSettings }) : null;
  const caption = built ? built.drawn?.[0] ?? captionOfAss(built.ass) : null; // a moving look says itself where it drew

  return {
    kinetic,
    hand: Boolean(hand),
    presenter,
    faceMeasured: Boolean(clearance),
    picture: found ? mediaUrl(paths.data, found.file) : null,
    caption,
    crowded,
  };
}
