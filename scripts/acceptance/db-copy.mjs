// A read-only COPY of the live database for acceptance scripts (VACUUM INTO: the live file is opened read-only and
// never written). The copy lives in a folder of its own that is removed whatever happens: the work throws, VACUUM
// INTO fails half way, or the script is stopped with Ctrl-C (callers register makeCopyCleanup on SIGINT).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** A function that removes the folder; safe to call twice and never throws. */
export function makeCopyCleanup(dir) {
  return () => {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* nothing more to do */ }
  };
}

/**
 * Run work(db) on a read-only copy of livePath; the copy is gone afterwards in every case.
 * @param {string} livePath
 * @param {(db: DatabaseSync) => any} work
 * @param {{ tmpRoot?: string, onFolder?: (cleanup: () => void) => void }} [opts] onFolder gets the cleanup as soon as the folder exists (to hook SIGINT)
 */
export async function withReadOnlyCopy(livePath, work, { tmpRoot = os.tmpdir(), onFolder = () => {} } = {}) {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'ig-safe-'));
  const cleanup = makeCopyCleanup(dir);
  onFolder(cleanup);
  let live = null;
  let db = null;
  try {
    const copy = path.join(dir, 'copy.db');
    live = new DatabaseSync(livePath, { readOnly: true });
    live.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`);
    live.close();
    live = null;
    db = new DatabaseSync(copy, { readOnly: true });
    return await work(db);
  } finally {
    for (const handle of [db, live]) { try { handle?.close(); } catch { /* already closed */ } }
    cleanup();
  }
}
