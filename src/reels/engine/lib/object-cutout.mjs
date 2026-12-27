// object-cutout.mjs (lib) - a 3D object as a see-through cut-out: the numbers (frames, the rectangle that is kept, the picture size, the desk width),
// and the v 2 record a desk engine reads. The canvas itself is read by lib/session.mjs (ink, canvas).
// Pure apart from the model manifest (through lib/object-shot.mjs).
import { modelOf } from './object-shot.mjs';

export const CUTOUT_FPS = 15, CUTOUT_MAX_FRAMES = 60, CUTOUT_MAX_PX = 820;       // a desk decodes every picture at its start
const SHARP = 1.4;                                                              // picture px for each desk px: still sharp at the camera's closest zoom
// how wide each object lies on the desk, in desk px (a printed sheet there is about 1040 wide). A hand table: the models' own sizes in mm are not real ones.
export const DESK_W = Object.freeze({
  classic_laptop: 460, television_02: 440, metal_tool_chest: 460, CashRegister_01: 420, cardboard_box_01: 420, filmstrip_projector_8mm: 440,
  binder_notebook: 440, Megaphone_01: 380, security_camera_01: 360, vintage_video_camera: 320, kite_shield: 280, alarm_clock_01: 280,
  seadogs_compass: 280, mousetrap: 260, fire_alarm: 220, lightbulb_led: 170,
});

export function cutoutFrames(duration) {
  if (!(Number.isFinite(duration) && duration >= 1)) throw new Error(`object cut-out: duration must be 1-4 s, got ${duration}`);
  const n = Math.round(duration * CUTOUT_FPS);
  if (n > CUTOUT_MAX_FRAMES) throw new Error(`object cut-out: ${duration} s is ${n} pictures; a cut-out is at most ${CUTOUT_MAX_FRAMES / CUTOUT_FPS} s (it keeps its last pose on the desk)`);
  return n;
}

/** the frames that are drawn first to find the kept rectangle: every 4th, the last, and the ones round each event (its pop is the widest moment) */
export function sampleFrames(frames, events = []) {
  const at = new Set([frames - 1]);
  for (let i = 0; i < frames; i += 4) at.add(i);
  for (const e of events) for (const d of [0, 0.07, 0.14, 0.2]) at.add(Math.round((e + d) * CUTOUT_FPS));
  return [...at].filter((i) => i >= 0 && i < frames).sort((a, b) => a - b);
}

/** the union of the drawn boxes {x, y, w, h} (null = an empty picture), with 1.5 % margin, inside a W x H frame */
export function keptBox(boxes, W, H) {
  const drawn = boxes.filter(Boolean);
  if (!drawn.length) throw new Error('object cut-out: nothing is drawn (every sampled picture is empty)');
  const x0 = Math.min(...drawn.map((b) => b.x)), y0 = Math.min(...drawn.map((b) => b.y));
  const x1 = Math.max(...drawn.map((b) => b.x + b.w)), y1 = Math.max(...drawn.map((b) => b.y + b.h));
  const pad = Math.max(4, Math.round(Math.max(x1 - x0, y1 - y0) * 0.015));
  const x = Math.max(0, x0 - pad), y = Math.max(0, y0 - pad);
  return { x, y, w: Math.min(W, x1 + pad) - x, h: Math.min(H, y1 + pad) - y };
}

export const isInside = (box, frame) => box.x >= frame.x && box.y >= frame.y && box.x + box.w <= frame.x + frame.w && box.y + box.h <= frame.y + frame.h;

export function outSize(crop, deskW) {
  const k = Math.min(1, (deskW * SHARP) / crop.w, CUTOUT_MAX_PX / Math.max(crop.w, crop.h));
  return { w: Math.round(crop.w * k), h: Math.round(crop.h * k) };
}

/** insert.json, version 2: the frames are f0001.. beside it, t is in seconds from the first one */
export function cutoutRecord({ pick, spec, line, frames, size, duration }) {
  const [b] = spec.beats;
  return {
    v: 2, kind: 'aipop.insert', type: 'cutout', first: 1, frames, ext: 'webp', w: size.w, h: size.h, fps: +(frames / duration).toFixed(3), duration,
    still: 'still.png', deskW: DESK_W[pick.id], events: (b.events || []).map((t) => ({ t, cue: 'soft-hit' })), colours: [], line,
    object: pick.id, matched: pick.matched, why: pick.why, licences: [{ what: `3D model ${pick.id}`, ...modelOf(pick.id) }],
  };
}
