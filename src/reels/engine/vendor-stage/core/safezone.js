// core/safezone.js - Instagram Reels UI zones on a 1080x1920 frame where TEXT may not sit (the presenter and
// decorative shapes may). Conservative set taken from the commonly published 1080x1920 Reels safe-zone templates,
// rounded outward: the bottom 440 px (caption, @handle, audio line, follow/CTA pill) and the right 150 px from
// y 820 down (like / comment / share / save / audio rail). Not re-checked against the live app on 18 Nov.
export const IG_ZONES = Object.freeze([
  Object.freeze({ name: 'ig-bottom', x: 0, y: 1480, w: 1080, h: 440 }),
  Object.freeze({ name: 'ig-rail', x: 930, y: 820, w: 150, h: 1100 }),
]);

// first zone a rect {x, y, w, h} (1080-wide frame px) overlaps, or null
export function inZone(r, zones = IG_ZONES) {
  for (const z of zones) if (r.x < z.x + z.w && r.x + r.w > z.x && r.y < z.y + z.h && r.y + r.h > z.y) return z.name;
  return null;
}
