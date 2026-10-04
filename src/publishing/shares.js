// Controlled temporary media delivery (fallback for Instagram's video_url mode): a single
// file, an unguessable token, a short expiry, revoked as soon as Instagram has fetched it.
import fs from 'node:fs';
import { nowIso, randomToken } from '../core/util.js';

export function createShare(db, { filePath, postId, ttlMinutes = 120 }) {
  const token = randomToken(32);
  db.run('INSERT INTO media_shares (token, path, post_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', token, filePath, postId, new Date(Date.now() + ttlMinutes * 60_000).toISOString(), nowIso());
  return token;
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
