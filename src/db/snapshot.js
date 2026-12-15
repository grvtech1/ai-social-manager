// A consistent copy of the database (VACUUM INTO) made in a worker thread on its own connection: on the app's thread it held every
// page and request for as long as the copy took (3 s in the freeze log of 14 Dec).
import { Worker } from 'node:worker_threads';
import { assertJobActive } from '../core/job-context.js';

const vacuumInto = (target) => `VACUUM INTO '${target.replace(/'/g, "''")}'`;

/** Writes the copy to `target` (a new file). Rejects with SQLite's own message when it cannot. */
export async function snapshotDatabase(db, target) {
  assertJobActive();
  const file = db.raw.location();
  if (!file) { // a database in memory has no second connection
    db.exec(vacuumInto(target));
    return;
  }
  await new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./snapshot-worker.js', import.meta.url), {
      workerData: { file, sql: vacuumInto(target) },
      execArgv: ['--disable-warning=ExperimentalWarning'],
    });
    worker.once('error', reject);
    worker.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`The database copy stopped (code ${code})`))));
  });
  assertJobActive(); // a job stopped during the copy ends here, not after the next steps of a backup (the copy itself cannot be cut short)
}
