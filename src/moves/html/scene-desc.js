// The one description of a picture that is allowed to reach the page. A move's frame() output goes through
// normaliseSceneDesc() first: unknown keys are dropped, numbers must be finite and in range, colours must be #RRGGBB,
// text loses its control characters and is length-capped. The result is a NEW plain object (no shared references).
// The page draws the label as glyph shapes; it is data, never markup, and nothing here is ever executed.
import { invalid } from '../../core/errors.js';
import { stripControl } from '../shared/text-safe.js';

export const SCENES = Object.freeze(['number-slab']);
export const MAX_LABEL = 40;

const HEX = /^#[0-9A-Fa-f]{6}$/;
// Allowed range per pose number (radians for rotations, 1 = normal size for scale).
const POSE_RANGE = Object.freeze({ rotX: [-3.2, 3.2], rotY: [-3.2, 3.2], rotZ: [-3.2, 3.2], scale: [0, 4], y: [-10, 10] });
const COLOR_KEYS = Object.freeze(['slab', 'text', 'rim']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function label(value, name) {
  if (typeof value !== 'string') throw invalid(`scene ${name} must be text`);
  const clean = stripControl(value).trim();
  if (!clean) throw invalid(`scene ${name} is empty`);
  if (clean.length > MAX_LABEL) throw invalid(`scene ${name} is longer than ${MAX_LABEL} characters`);
  return clean;
}

/**
 * @param {unknown} desc what move.frame() returned
 * @returns {{scene:string,label:string,fitLabel:string,pose:object,colors:object}} a fresh, clean description
 */
export function normaliseSceneDesc(desc) {
  if (!isObject(desc)) throw invalid('scene description must be an object');
  if (!SCENES.includes(desc.scene)) throw invalid(`unknown scene "${String(desc.scene).slice(0, 30)}"`);
  if (!isObject(desc.pose)) throw invalid('scene pose must be an object');
  if (!isObject(desc.colors)) throw invalid('scene colors must be an object');
  const pose = {};
  for (const [key, [lo, hi]] of Object.entries(POSE_RANGE)) {
    const v = desc.pose[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw invalid(`scene pose.${key} must be a number from ${lo} to ${hi}`);
    pose[key] = v;
  }
  const colors = {};
  for (const key of COLOR_KEYS) {
    const v = desc.colors[key];
    if (typeof v !== 'string' || !HEX.test(v)) throw invalid(`scene colors.${key} must be #RRGGBB`);
    colors[key] = v;
  }
  return { scene: desc.scene, label: label(desc.label, 'label'), fitLabel: label(desc.fitLabel, 'fitLabel'), pose, colors };
}
