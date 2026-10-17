// Controlled temporary media delivery (what Instagram fetches: carousel pictures, a Reel's chosen cover, the video in
// the video_url mode): a single file, an unguessable token, a short expiry, revoked as soon as the step has ended.
import fs from 'node:fs';
import path from 'node:path';
import { nowIso, randomToken } from '../core/util.js';

/** File kinds whose extension a share link carries (Instagram's own examples are all ".jpg" links). */
export const SHARE_EXTENSIONS = Object.freeze(['.jpg', '.jpeg', '.png', '.mp4']);

export function createShare(db, { filePath, postId, ttlMinutes = 120 }) {
  const token = randomToken(32);
  db.run('INSERT INTO media_shares (token, path, post_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', token, filePath, postId, new Date(Date.now() + ttlMinutes * 60_000).toISOString(), nowIso());
  return token;
}

/** The public link of a share: /share/<token>, plus the file's own extension when it is a picture or a video. */
export function shareUrl(origin, token, filePath = '') {
  const ext = path.extname(String(filePath)).toLowerCase();
  return new URL(`/share/${token}${SHARE_EXTENSIONS.includes(ext) ? ext : ''}`, origin).href;
}

export function resolveShare(db, token) {
  if (!/^[A-Za-z0-9_-]{40,}$/.test(String(token ?? ''))) return null;
  const row = db.get('SELECT * FROM media_shares WHERE token = ?', token);
  if (!row || row.revoked || row.expires_at < nowIso() || !fs.existsSync(row.path)) return null;
  db.run('UPDATE media_shares SET used_count = used_count + 1 WHERE token = ?', token);
  return row.path;
}

export function revokeShares(db, postId) {
  db.run('UPDATE media_shares SET revoked = 1 WHERE post_id = ?', postId);
}

/** One link ended (the video Instagram fetched, as soon as its try is over). */
export function revokeShare(db, token) {
  db.run('UPDATE media_shares SET revoked = 1 WHERE token = ?', token);
}

/** Every link still open, at start-up (no publish step runs before the worker starts). Returns how many were ended. */
export function revokeAllShares(db) {
  return Number(db.run('UPDATE media_shares SET revoked = 1 WHERE revoked = 0').changes ?? 0);
}
