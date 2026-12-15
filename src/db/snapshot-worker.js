// The worker thread of snapshot.js: one read-only connection, one VACUUM INTO. An error here reaches the caller as the worker's 'error'.
import { DatabaseSync } from 'node:sqlite';
import { workerData } from 'node:worker_threads';

const db = new DatabaseSync(workerData.file, { readOnly: true });
try {
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(workerData.sql);
} finally {
  db.close();
}
