// Face-first captions: how low they may sit.
//
// Setup's safeArea.bottom (470 px by default) keeps text clear of the platform's own caption, name and buttons. In a
// face-first video your face fills the frame, so a caption that must end above y = 1920 - 470 = 1450 has no clear
// band under your neck once the neck sits low, and it jumps above your head. Face-first captions therefore use a
// smaller bottom zone: their ink (letters, outline and shadow) may reach down to y = 1920 - FACE_CAPTION_SAFE_BOTTOM,
// over your chest.
//
// It is applied to a copy of the settings, only to the captions of a face-first video whose face was measured and whose
// chin leaves too little room above Setup's line. Every other layout, and a face-first video with no face data, keeps
// Setup's value exactly (the setting is never edited).
import { H, layoutFrame } from './slides.js';
import { CAPTION_OUTLINE, CAPTION_SHADOW, captionFontSize, captionPlacement } from './captions.js';

/** The lowest the ink of a face-first caption may reach, as a distance from the bottom edge of the frame (px): y = 1720. */
export const FACE_CAPTION_SAFE_BOTTOM = 200;

// The builder places the box a caption's text sits in; its outline and shadow are drawn below that box (6 px on a real
// frame, never more than this). The box is kept that far above the line so the ink, not only the box, stays above it.
const INK_EDGE = CAPTION_OUTLINE + CAPTION_SHADOW;

/** Whether a caption of all its lines stands at Setup's line in its full size, clear of a chin at this row. */
function roomUnder(chin, settings) {
  const lineCount = settings.production.captions.maxLines;
  return Number.isFinite(chin) && !captionPlacement({ faceBottom: chin }, { settings, frame: layoutFrame(settings), fontSize: captionFontSize(settings), lineCount }).adjusted;
}

const keep = (settings, reason) => ({ settings, safeBottom: settings.production.safeArea.bottom, capped: false, reason });

/**
 * The settings the captions of this video are built with.
 * @param {object} settings  the video's settings (never changed)
 * @param {{face: boolean, faceMeasured: boolean, chin?: number, cap?: number}} where  face: a face-first (or mixed) layout;
 *   faceMeasured: the face's head top and neck were measured, in your takes or from your cut-out; chin: the lowest row it
 *   reaches; cap: for tests, the ink line's distance from the bottom edge
 * @returns {{settings: object, safeBottom: number, capped: boolean, reason: string}}
 *   the same `settings` object when nothing changes (`reason` says why), else a copy whose bottom safe area is the cap
 *   plus the room for the outline and shadow; `safeBottom` is the bottom safe area the captions are built with.
 */
export function faceCaptionZone(settings, { face, faceMeasured, chin = null, cap = FACE_CAPTION_SAFE_BOTTOM }) {
  if (!face) return keep(settings, 'not-face-first');
  if (!faceMeasured) return keep(settings, 'face-not-measured');
  if (roomUnder(chin, settings)) return keep(settings, 'room-under-chin');
  if (typeof cap !== 'number' || Number.isNaN(cap) || cap < 0) return keep(settings, 'invalid-cap');
  const boxBottom = cap + INK_EDGE;
  // The cap only ever lowers the zone: a bigger cap (even one taller than the frame) or a smaller Setup value changes nothing.
  if (cap >= H || boxBottom >= settings.production.safeArea.bottom) return keep(settings, 'already-within-cap');
  const production = { ...settings.production, safeArea: { ...settings.production.safeArea, bottom: boxBottom } };
  return { settings: { ...settings, production }, safeBottom: boxBottom, capped: true, reason: 'capped' };
}

/**
 * Where a placed caption box breaks the face-first rules, from the `placements` buildAss returns: its bottom is
 * below the line (y = 1920 - safeBottom), or the box crosses the face band (faceTop to faceBottom, as measured).
 * A caption in a reserved header band (the whole picture is moved under it) is only checked against the line.
 * @returns {Array<{index: number, kind: 'below-safe-line'|'over-face'}>} empty when every caption is where it should be
 */
export function captionZoneViolations(placements, { safeBottom, headerIndexes = [] }) {
  const line = H - safeBottom;
  const inHeader = new Set(headerIndexes);
  const found = [];
  for (const p of placements) {
    const top = p.bottom - p.height;
    if (p.bottom > line) found.push({ index: p.index, kind: 'below-safe-line', bottom: p.bottom, line });
    if (inHeader.has(p.index) || !Number.isFinite(p.faceTop) || !Number.isFinite(p.faceBottom)) continue;
    if (top < p.faceBottom && p.bottom > p.faceTop) found.push({ index: p.index, kind: 'over-face', top, bottom: p.bottom, faceTop: p.faceTop, faceBottom: p.faceBottom });
  }
  return found;
}

/**
 * What the render logs AND records (timings.captionClearance.zoneViolations, for QC and Studio) when
 * captionZoneViolations finds any: { warning, violations }, null when every caption is where it should be.
 * The warning is said once, with the count, never silently. By construction the caption builder keeps every box above
 * the line, so this is a guard: it is expected to stay null.
 */
export function captionZoneReport(placements, { safeBottom, headerIndexes = [] }) {
  const violations = captionZoneViolations(placements, { safeBottom, headerIndexes });
  if (!violations.length) return null;
  const kinds = [...new Set(violations.map((v) => v.kind))].join(', ');
  return { warning: `captions: ${violations.length} cue(s) end below y = ${H - safeBottom} or cross your face (${kinds}); check them in the exact render`, violations };
}

/** The log line of captionZoneReport (null when every caption is where it should be). */
export const captionZoneWarning = (placements, where) => captionZoneReport(placements, where)?.warning ?? null;
