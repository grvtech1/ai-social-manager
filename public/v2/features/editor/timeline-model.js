// E1-B: timeline model — pure, no DOM, no network.
// buildTimeline(project, opts) → { rows, totalWidthPx, durationS }
// A row has { key, label, blocks[] }. A block has { id, role, left, width, row, warnings[] }.
// Phone: 3 tracks at 36 px/s; each block is at least 44 px wide.
// Desktop: the caller passes opts.px (pixels per second, default 100).
// R4-V2 E1.

/** Desktop zoom levels in px/s, plus the special 'fit' level. */
export const ZOOM_LEVELS = Object.freeze([25, 38, 50, 75, 100, 'fit']);

/** Returns the array of zoom level values (numbers + 'fit'). */
export function zoomLevels() { return [...ZOOM_LEVELS]; }

const PHONE_PX_PER_S = 36;
const DESKTOP_DEFAULT_PX = 100;
const PHONE_MIN_BLOCK_PX = 44;
const PHONE_MAX_TRACKS = 3;

// The 5 named tracks (plan §4.2). Phone shows 3 (face, broll, captions).
const TRACK_KEYS = Object.freeze(['face', 'broll', 'captions', 'music', 'sfx']);
const PHONE_TRACK_KEYS = Object.freeze(['face', 'broll', 'captions']);

// Which track a point's layout goes on.
function trackForLayout(layout) {
  if (layout === 'face') return 'face';
  if (layout === 'split') return 'face'; // split uses the face track with a marker
  if (layout === 'cutaway') return 'broll';
  return 'face';
}

/**
 * Build the read-only timeline model from the editor project.
 *
 * @param {{ package: { story: { points: Array }, editSettings: object } }} project
 *   The editor project object (from the draft).
 * @param {{ px?: number, phone?: boolean, warnings?: Array<{ id: string, kind: string }>, containerWidthPx?: number }} opts
 * @returns {{ rows: Array, totalWidthPx: number, durationS: number, pxPerS: number }}
 */
export function buildTimeline(project, opts = {}) {
  const { phone = false, warnings = [], containerWidthPx = 0 } = opts;
  const pxPerS = phone ? PHONE_PX_PER_S : (opts.px ?? DESKTOP_DEFAULT_PX);
  const trackKeys = phone ? PHONE_TRACK_KEYS : TRACK_KEYS;

  const points = project?.package?.story?.points ?? [];

  // Build a warning lookup: id → [kind, ...]
  const warnMap = new Map();
  for (const w of warnings) {
    const arr = warnMap.get(w.id) ?? [];
    arr.push(w.kind);
    warnMap.set(w.id, arr);
  }

  // Find the total duration from the last point's end time.
  let durationS = 0;
  for (const p of points) {
    const end = p.mediaRange?.end ?? 0;
    if (end > durationS) durationS = end;
  }

  const totalWidthPx = Math.round(durationS * pxPerS);

  // Build blocks, one per point, assigned to the right track row.
  const rowMap = new Map(trackKeys.map((k, i) => [k, { key: k, index: i, blocks: [] }]));

  for (const p of points) {
    const start = p.mediaRange?.start ?? 0;
    const end = p.mediaRange?.end ?? start;
    const durationBlock = end - start;
    const track = trackForLayout(p.layout ?? 'face');
    const rowObj = rowMap.get(track) ?? rowMap.get('face');

    let widthPx = Math.round(durationBlock * pxPerS);
    if (phone && widthPx < PHONE_MIN_BLOCK_PX) widthPx = PHONE_MIN_BLOCK_PX;

    rowObj.blocks.push(Object.freeze({
      id: p.id,
      role: p.role ?? 'context',
      layout: p.layout ?? 'face',
      start,
      end,
      left: Math.round(start * pxPerS),
      width: widthPx,
      row: rowObj.index,
      warnings: Object.freeze(warnMap.get(p.id) ?? []),
    }));
  }

  const rows = [...rowMap.values()].map((r) => Object.freeze({ key: r.key, index: r.index, blocks: Object.freeze([...r.blocks]) }));

  // 'fit' zoom: compute the px/s that makes the total timeline fit in the container.
  const fitPxPerS = containerWidthPx > 0 && durationS > 0
    ? Math.floor(containerWidthPx / durationS)
    : pxPerS;

  return Object.freeze({
    rows: Object.freeze(rows),
    totalWidthPx,
    durationS,
    pxPerS,
    fitPxPerS,
    phone,
  });
}

/**
 * Compute the totalWidthPx for a 'fit' zoom level given a container width.
 * @param {number} durationS
 * @param {number} containerWidthPx
 */
export function fitWidth(durationS, containerWidthPx) {
  if (!durationS || !containerWidthPx) return 0;
  return containerWidthPx;
}

/**
 * Find the block at a given x offset (in px) across all rows.
 * Returns the first block whose [left, left+width) range contains x, or null.
 */
export function blockAtX(rows, x) {
  for (const row of rows) {
    for (const block of row.blocks) {
      if (x >= block.left && x < block.left + block.width) return block;
    }
  }
  return null;
}

/**
 * Find the first block that has at least one warning.
 * Used for the "jump to warning" button.
 */
export function firstWarningBlock(rows) {
  for (const row of rows) {
    for (const block of row.blocks) {
      if (block.warnings.length > 0) return block;
    }
  }
  return null;
}
