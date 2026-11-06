// helper for queue.test.mjs: take the render lock, log start/end to a file, hold for N ms, release.  node lockchild.mjs <name> <holdMs> <logfile> [maxWaitMs]
import fs from 'node:fs';
import { takeLock, freeLock } from '../../../src/reels/engine/lib/lock.mjs';

const [name, hold, log, maxWait] = process.argv.slice(2);
const say = (s) => fs.appendFileSync(log, `${s} ${name} ${Date.now()}\n`);
try {
  await takeLock(`child ${name}`, { maxWaitMs: maxWait ? +maxWait : undefined, log: () => {} });
  say('start'); await new Promise((r) => setTimeout(r, +hold)); say('end');
  freeLock();
} catch (e) { say('error:' + e.message.slice(0, 60)); process.exit(3); }
