// Parse machine-readable progress lines from riso render.mjs stdout.
// Rules:
//   - Only numbers parsed, not child text — hostile output cannot inject words.
//   - Bounded quantifiers: frame indices up to 999999.
//   - Returns null for unrecognised lines.
//   - Returns frozen objects.

const FRAME_RE = /^frame (\d{1,6})\/(\d{1,6})$/;
const DONE_RE = /^done$/;
const MAX_FRAME = 999_999;

/**
 * Parse one stdout line from riso render.mjs.
 * @param {string} line
 * @returns {{ kind: 'frame', done: number, total: number }
 *           | { kind: 'done' }
 *           | null}
 */
export function parseRisoProgress(line) {
  if (typeof line !== 'string') return null;
  const t = line.trim();
  if (DONE_RE.test(t)) return Object.freeze({ kind: 'done' });
  const m = FRAME_RE.exec(t);
  if (!m) return null;
  const done = Number(m[1]);
  const total = Number(m[2]);
  if (done > MAX_FRAME || total > MAX_FRAME || total < 1) return null;
  return Object.freeze({ kind: 'frame', done, total });
}
