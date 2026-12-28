// Offline operations used by the PowerShell scripts: backup | restore <name> | attention
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { createLogger } from '../src/core/logger.js';
import { applyPendingRestore, createBackup, pruneBackups, stageRestore, verifyBackup } from '../src/ops/backup.js';
import path from 'node:path';
import { recordRestore } from '../src/ops/after-restore.js';
import { getSettings } from '../src/core/settings.js';

const [cmd, arg] = process.argv.slice(2);
ensureDataDirs();
const log = createLogger({ dir: paths.logs });

if (cmd === 'backup') {
  const db = openDatabase(paths.db);
  const keep = getSettings(db).backup.keep;
  const r = await createBackup(db, { keep });
  db.close();
  console.log(`Backup written: ${r.file} (${(r.size / 1e6).toFixed(1)} MB)`);
  if (r.note) console.log(r.note);
  // As the app's own backup job does: older backups go only once the new one passed its restore drill.
  const drill = await verifyBackup(path.basename(r.file));
  if (!drill.ok) {
    console.error(`The new backup failed its check (${drill.problem}): it and every older backup are kept.`);
    process.exit(1);
  }
  const { deleted } = pruneBackups(keep, r.databaseOnly, { protect: [path.basename(r.file)] });
  console.log(`Checked: it restores. ${deleted.length ? `Removed ${deleted.length} older backup(s).` : 'No older backups removed.'}`);
} else if (cmd === 'restore') {
  if (!arg) throw new Error('Usage: ops.mjs restore <backup-file-name>');
  const r = await stageRestore(arg);
  const restored = await applyPendingRestore(log); // installed locked down (after-restore.js)
  const db = openDatabase(paths.db);
  recordRestore(db, restored, log);
  db.close();
  console.log(`Restored ${r.staged}. The previous database was kept as app.db.pre-restore-*. Publishing stays stopped until you lift the emergency stop (Operations).`);
} else if (cmd === 'attention') {
  const db = openDatabase(paths.db);
  const posts = db.all("SELECT p.platform, p.state, p.last_error, p.recovery_hint, c.title FROM posts p JOIN content_items c ON c.id = p.content_id WHERE p.state IN ('needs_reconciliation', 'missed', 'failed', 'held_for_review', 'uploaded_private')");
  const jobs = db.all("SELECT type, status, last_error FROM jobs WHERE status IN ('failed', 'paused') AND updated_at >= ?", new Date(Date.now() - 3 * 86400_000).toISOString());
  const review = db.get("SELECT COUNT(*) AS n FROM content_items WHERE state = 'review_required'").n;
  db.close();
  console.log(`Items waiting for review: ${review}`);
  console.log(posts.length ? 'Posts needing attention:' : 'No posts need attention.');
  for (const p of posts) console.log(`  [${p.platform}] ${p.title} — ${p.state}: ${p.last_error ?? ''} ${p.recovery_hint ? `(${p.recovery_hint})` : ''}`);
  console.log(jobs.length ? 'Failed or paused jobs (last 3 days):' : 'No failed or paused jobs.');
  for (const j of jobs) console.log(`  ${j.type} ${j.status}: ${String(j.last_error ?? '').slice(0, 160)}`);
  console.log('Open the dashboard → Operations → Jobs / Publishing for actions.');
} else {
  console.log('Usage: node scripts/ops.mjs backup | restore <name> | attention');
  process.exit(1);
}
