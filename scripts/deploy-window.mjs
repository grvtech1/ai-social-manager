// Called by scripts/deploy.ps1 before it stops the app: exit 0 = safe to deploy, 3 = a post is going out or is due
// within the window (reasons printed), 1 = could not check. Read-only on the live database.
//   node scripts/deploy-window.mjs [windowMinutes]
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../src/config.js';
import { deployBlockers, DEPLOY_WINDOW_MINUTES } from '../src/ops/deploy-window.js';

const windowMinutes = Number(process.argv[2] ?? DEPLOY_WINDOW_MINUTES);
if (!Number.isFinite(windowMinutes) || windowMinutes < 0) {
  console.error(`Not a number of minutes: ${process.argv[2]}`);
  process.exit(1);
}
if (!fs.existsSync(paths.db)) {
  console.log('No database yet: nothing is scheduled.');
  process.exit(0);
}
let raw;
try {
  raw = new DatabaseSync(paths.db, { readOnly: true });
  const blockers = deployBlockers({ all: (sql, ...params) => raw.prepare(sql).all(...params) }, { windowMinutes });
  if (!blockers.length) {
    console.log(`No post is going out or due in the next ${windowMinutes} min.`);
    process.exit(0);
  }
  console.log(`Not now: ${blockers.length} post(s) going out or due in the next ${windowMinutes} min:`);
  for (const b of blockers) console.log(`  - ${b}`);
  process.exit(3);
} catch (err) {
  console.error(`Could not check the schedule: ${err.message}`);
  process.exit(1);
} finally {
  raw?.close();
}
