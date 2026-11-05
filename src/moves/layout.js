// Layout solver: picks a free zone in the 1080×1920 canvas that does not overlap the presenter's face.
// Fallback order: full size in each zone → shrink to 0.75 → null (drop with a note).
// The zone list is read by compose.js and layout tests.

/** All available placement zones in the 1080×1920 output frame. */
export const ZONES = Object.freeze([
  { id: 'card',      x: 40,  y: 160,  w: 1000, h: 540  },
  { id: 'top',       x: 40,  y: 80,   w: 1000, h: 320  },
  { id: 'bottom',    x: 40,  y: 1550, w: 1000, h: 350  },
  { id: 'lower',     x: 0,   y: 1480, w: 1080, h: 160  }, // lower zone — tape strips: boxes up to 160 px tall, centred on y=1560 (strip y 1500-1620)
  { id: 'mid-right', x: 580, y: 720,  w: 460,  h: 400  },
  { id: 'mid-left',  x: 40,  y: 720,  w: 460,  h: 400  },
  { id: 'full',      x: 0,   y: 0,    w: 1080, h: 1920 }, // full-screen moves (kinetic-word); always selected by id, never as fallback
]);

/**
 * True when rectangle `a` overlaps rectangle `b`.
 * @param {{ x, y, w, h }} a
 * @param {{ x, y, w, h }} b
 */
export function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Centre a `size` inside `zone`. Returns null when the size doesn't fit.
 * @param {{ w, h }} size
 * @param {{ x, y, w, h }} zone
 * @returns {{ x, y, w, h } | null}
 */
function fitInZone(size, zone) {
  if (size.w > zone.w || size.h > zone.h) return null;
  return {
    x: zone.x + Math.floor((zone.w - size.w) / 2),
    y: zone.y + Math.floor((zone.h - size.h) / 2),
    w: size.w,
    h: size.h,
  };
}

/**
 * Pick a free zone for a move, avoiding the presenter's face.
 *
 * Returns `{ x, y, w, h }` of the chosen placement, or `null` when all zones are blocked.
 * When `null` is returned the caller should drop the move and log a note.
 *
 * @param {{ moveSize: { w, h }, faceRect: { x, y, w, h } | null, preferredZone?: string }} opts
 */
export function pickZone({ moveSize, faceRect, preferredZone }) {
  const zones = preferredZone
    ? [ZONES.find((z) => z.id === preferredZone), ...ZONES.filter((z) => z.id !== preferredZone)].filter(Boolean)
    : [...ZONES];

  for (const zone of zones) {
    // Try full size first
    const full = fitInZone(moveSize, zone);
    if (full && (!faceRect || !rectsOverlap(full, faceRect))) return full;

    // Shrink to 0.75 and try again
    const small = fitInZone({ w: Math.round(moveSize.w * 0.75), h: Math.round(moveSize.h * 0.75) }, zone);
    if (small && (!faceRect || !rectsOverlap(small, faceRect))) return small;
  }

  return null; // caller drops the move with a note
}
