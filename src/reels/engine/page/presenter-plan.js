// presenter-plan.js - presenter geometry from the 20-pose Muse rig (pure: also imported by node for the bottom-row gate and the lint).
// POSE_BBOX = bbox of the visible pixels in the 1100x808 pose canvas [x0, y0, x1]. The 15 entries below are the measured r7 values that
// the approved look was built on; tools/clean-poses.py computes the same bbox for all 20 poses into assets/pose-bbox.json (the other five).
export const POSE_BBOX = {
  rest: [295, 114, 806], point_up_left: [173, 136, 810], point_up_right: [314, 86, 983], open_palms: [168, 112, 935],
  both_hands_up: [182, 114, 917], count_1: [283, 61, 810], count_2: [239, 111, 807], count_3: [224, 61, 876],
  hand_on_chin: [304, 112, 803], thumbs_up: [246, 111, 809], wave: [202, 113, 836], point_viewer: [297, 112, 824],
  hands_on_head: [198, 112, 902], facepalm: [219, 84, 851], stop: [297, 109, 870],
};
export const RIG_H = 808, BOTTOM_OVERSHOOT = 14, RIGHT_EDGE = 1078, LEFT_LIMIT = 400, TOP_LIMIT = 1232;
// head scale is LOCKED: every pose is drawn at S_MAX unless its width / height forces a smaller scale; the floor S_MIN keeps the
// head within +/-3 % of S_MAX. A pose that would need less than S_MIN is reported (ok:false) and the lint rejects it.
export const S_MAX = 0.88, S_MIN = 0.85;
export const GLASSES_AT_1 = 211;   // measured glasses width (px) at presenter scale 1.0

export function presenterPlan(pose, table = POSE_BBOX) {
  const bb = table[pose] || POSE_BBOX[pose];
  if (!bb) throw new Error(`no bbox for pose "${pose}"`);
  const [x0, y0, x1] = bb;
  const sw = (RIGHT_EDGE - LEFT_LIMIT) / (x1 - x0);
  const sh = (1920 + BOTTOM_OVERSHOOT - TOP_LIMIT) / (RIG_H - y0);
  const s = Math.min(S_MAX, sw, sh);
  const left = RIGHT_EDGE - x1 * s;
  return { pose, s, ok: s >= S_MIN, glasses: GLASSES_AT_1 * s, left,
    box: { x: left + x0 * s, y: 1920 + BOTTOM_OVERSHOOT - (RIG_H - y0) * s, x2: left + x1 * s, y2: 1920 } };
}
