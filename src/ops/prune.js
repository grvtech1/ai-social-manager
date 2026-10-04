// Disk housekeeping. Renders take ~20-60 MB each and every edit makes a new one, so old,
// unusable render folders are deleted after N days. A folder is KEPT when any render that uses
// it (reused renders share their source's folder) belongs to a current version, an active
// approval, or a post. Exports and backups are separate copies and are never touched here.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { nowIso } from '../core/util.js';

function dirSize(dir) {
  let total = 0;
  for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) total += fs.statSync(path.join(f.parentPath ?? f.path, f.name)).size;
  }
  return total;
}

export function pruneRenders(db, { olderThanDays, now = new Date(), dryRun = false }) {
  const cutoff = new Date(now.getTime() - olderThanDays * 86_400_000).toISOString();
  const inUse = new Set(
    db.all(
      `SELECT r.dir FROM renders r JOIN content_items c ON c.current_version_id = r.version_id WHERE c.state != 'cancelled'
       UNION SELECT r.dir FROM renders r JOIN approvals a ON a.render_id = r.id WHERE a.revoked_at IS NULL
       UNION SELECT r.dir FROM renders r JOIN approvals a ON a.render_id = r.id JOIN posts p ON p.approval_id = a.id
       UNION SELECT dir FROM renders WHERE created_at >= ? OR status = 'running'`,
      cutoff
    ).map((r) => path.resolve(r.dir))
  );
  const candidates = db.all("SELECT id, dir FROM renders WHERE created_at < ? AND status IN ('succeeded', 'failed') AND dir IS NOT NULL", cutoff);
  const base = path.resolve(paths.media) + path.sep;
  let freedBytes = 0;
  const removed = [];
  for (const r of candidates) {
    const dir = path.resolve(r.dir);
    if (inUse.has(dir) || !dir.startsWith(base)) continue;
    if (fs.existsSync(dir)) {
      freedBytes += dirSize(dir);
      if (!dryRun) fs.rmSync(dir, { recursive: true, force: true });
    }
    removed.push(r.id);
  }
  if (!dryRun && removed.length) {
    db.tx(() => {
      for (const id of removed) db.run("UPDATE renders SET status = 'pruned', finished_at = COALESCE(finished_at, ?) WHERE id = ?", nowIso(), id);
    });
  }
  // Voice previews are cheap to regenerate.
  const previews = path.join(paths.media, 'previews');
  if (!dryRun && fs.existsSync(previews)) {
    for (const f of fs.readdirSync(previews)) {
      const file = path.join(previews, f);
      if (fs.statSync(file).mtime.toISOString() < cutoff) fs.rmSync(file, { force: true });
    }
  }
  return { removedRenders: removed.length, freedMB: Math.round(freedBytes / 1e6), dryRun };
}
