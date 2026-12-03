// Parse machine-readable progress lines from riso render.mjs stdout (--progress flag).
//
// The engine prints:
//   progress <done>/<total>   — when --progress is active, about once per second of video
//   worker k: frame a/b       — per-worker chatter (not totals; ignored here)
//
// Rules:
//   - Only numbers parsed, never child text — hostile output cannot inject words.
//   - Bounded quantifiers: frame indices up to 9 999 999.
//   - Returns null for unrecognised / per-worker lines.
//   - Returns frozen objects.
//   - Finished = done === total AND zero exit, never a "done" line (engine has none).

const PROGRESS_RE = /^progress (\d{1,7})\/(\d{1,7})$/;
const MAX_FRAME = 9_999_999;

/**
 * Parse one stdout line from riso render.mjs.
 * @param {string} line
 * @returns {{ kind: 'progress', done: number, total: number } | null}
 */
export function parseRisoProgress(line) {
  if (typeof line !== 'string') return null;
  const t = line.trim();
  const m = PROGRESS_RE.exec(t);
  if (!m) return null;
  const done = Number(m[1]);
  const total = Number(m[2]);
  if (total < 1 || done > MAX_FRAME || total > MAX_FRAME) return null;
  return Object.freeze({ kind: 'progress', done, total });
}
