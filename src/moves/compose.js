// compose.js: turns resolved move instances into the composeFace overlay shape.
// The shape { sequence: { pattern }, x, y, start, end, layer, fadeIn } is consumed
// by composeFace in src/media/split.js (lines 373-456).
//
// A `moveId` field is added to each overlay so render.js hooks can filter them
// without coupling the general composeFace path to moves.

/** ffmpeg caps usable inputs; cap move overlays conservatively at 30. */
const MAX_MOVE_OVERLAYS = 30;

/**
 * Turn resolved move instances into the composeFace overlay shape.
 * Caps at MAX_MOVE_OVERLAYS; extra instances are silently dropped.
 *
 * @param {Array<{uid, hash, box:{x,y,w,h}, start, end, layer}>} instances
 * @returns {Array<{sequence:{pattern}, x, y, start, end, layer, fadeIn, moveId}>}
 */
export function composeMoveOverlays(instances) {
  return instances.slice(0, MAX_MOVE_OVERLAYS).map((inst) => ({
    sequence: { pattern: `mv_${inst.hash}_%04d.png` },
    x: inst.box.x,
    y: inst.box.y,
    start: inst.start,
    end: inst.end,
    layer: inst.layer ?? 'above',
    fadeIn: false,
    moveId: inst.uid, // tag for render.js hooks to filter move overlays from face overlays
  }));
}

/**
 * Overlay chain for non-face (split / full-screen) layouts.
 * Returns the same overlay shape as composeMoveOverlays; composeFace handles it.
 *
 * @param {Array} instances
 * @returns {Array}
 */
export function overlayChain(instances) {
  return composeMoveOverlays(instances);
}
