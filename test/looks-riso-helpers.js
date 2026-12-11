// Shared fixtures of the P1D D6 tests (not a test file): a Hinglish video of three lines, and the pictures of a stills step as the engine names them.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';

const NOW = '2026-12-08T06:00:00.000Z';
export const SHA = 'abcdef012345';
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]);
// Line s2 holds two sentences too long for one Paper line (18 words), so the Paper drawings are numbered 1, 2, 3, 4 for s1, s2, s2, s3.
export const SCENES = Object.freeze([
  { id: 's1', narration: 'Aap ChatGPT ko expert bolte ho?' },
  { id: 's2', narration: 'Ye trick ab kaam nahi karti hai bilkul bhi. Poori baat batao, tab jawab sahi aata hai warna nahi.' },
  { id: 's3', narration: 'Comment mein batao kya puchhte ho.' },
]);

/** A video with a script (version 1, or `versionNo`), ready for the Paper drawing button. */
export function risoVideo(db, { id = 'cnt_riso1', versionNo = 1, scenes = SCENES } = {}) {
  if (!db.get('SELECT id FROM content_items WHERE id = ?', id)) {
    db.run("INSERT INTO content_items (id, title, language, state, created_at, updated_at) VALUES (?, 'Meri video', 'hinglish', 'scripted', ?, ?)", id, NOW, NOW);
  }
  const versionId = `${id}_v${versionNo}`;
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, 'h', 'test', ?)", versionId, id, versionNo, JSON.stringify({ language: 'hinglish', hooks: [], scenes }), NOW);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, id);
  return Object.freeze({ contentId: id, versionId });
}

export const risoShot = (video, lineId, over = {}) => ({ contentId: video.contentId, versionId: video.versionId, lineId, look: 'riso', textHash: 'h1', ...over });

/** A database, a reels folder and a video: the pieces every D6 test starts from. */
export function risoWorld(name = 'riso-d6') {
  const db = freshDb(name);
  const root = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR, 'reels-'));
  return { db, root, video: risoVideo(db) };
}

/** The stills of a step: `names` are the file names the engine gives them (l01e_1.2.jpg). */
export function putStills(root, { reelRel, stepId, names, bytes = JPEG }) {
  const dir = path.join(root, reelRel, 'app', 'stills', stepId, 'stills');
  fs.mkdirSync(dir, { recursive: true });
  for (const name of names) fs.writeFileSync(path.join(dir, name), bytes);
  return dir;
}
