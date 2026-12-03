// Thin wrapper over src/media/covers.js newRunDir and src/media/cover-choice.js chooseCover.
// Mirrors tools/app/file-cover.mjs but takes injected functions so callers
// (the riso.file job) do not need to manage their own database connection.
// The cover PNG must be 1080x1920; probe verifies this before any writes.
import fs from 'node:fs';
import path from 'node:path';

/**
 * File an external 1080x1920 PNG as a cover for a content item's newest finished render.
 * @param {object} db          - App database
 * @param {string} contentId   - e.g. cnt_...
 * @param {string} pngPath     - Absolute path to the cover PNG
 * @param {string} words       - Short caption text (up to 60 chars)
 * @param {object} appMods     - { probe, newRunDir, chooseCover }
 * @param {boolean} choose     - If true, mark this cover as chosen
 * @returns {Promise<{ name: string, chosen?: object }>}
 */
export async function fileCover(db, contentId, pngPath, words, { probe, newRunDir, chooseCover }, choose = false) {
  if (!fs.existsSync(pngPath)) throw new Error(`cover PNG not found: ${pngPath}`);
  const probed = await probe(pngPath);
  const v = probed.streams.find((s) => s.codec_type === 'video');
  if (!(v?.width === 1080 && v?.height === 1920)) {
    throw new Error(`cover must be 1080x1920 (got ${v?.width}x${v?.height})`);
  }

  const render = db.get(
    "SELECT id, dir FROM renders WHERE content_id = ? AND status = 'succeeded' ORDER BY created_at DESC, rowid DESC LIMIT 1",
    contentId,
  );
  if (!render?.dir || !fs.existsSync(render.dir)) {
    throw new Error(`no finished render found for ${contentId} on this PC`);
  }

  const { name, dir } = newRunDir(render.dir);
  const look = 'blast';
  const file = `cover-1A-${look}.png`;
  fs.copyFileSync(pngPath, path.join(dir, file));

  const manifest = {
    line: String(words ?? '').slice(0, 60),
    badge: '',
    prop: '',
    take: 'designed by Claude Code from frames of this video',
    avatar: false,
    from: null,
    createdAt: new Date().toISOString(),
    frames: [],
    candidates: [{ id: '1A', file, look, t: null, issues: [], edges: null }],
  };
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify(manifest, null, 1));

  if (!choose) return { name };
  const chosen = chooseCover(db, render.id, { run: name, id: '1A' }, 'claude-code');
  return { name, chosen };
}
