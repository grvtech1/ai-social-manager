// By hand: node scripts/bench/freeze-log-overhead.mjs
// Prints (never asserts) what the freeze log's SQL timer costs: 10,000 small keyed reads with it off and on. The suite proves the
// cost differently, with exact performance.now() call counts (test/freeze-log.test.js), so it never depends on laptop noise.
// A bare `SELECT 1` costs ~0.7 us, so the clock pair (~0.25 us) would look like a third of it; a keyed read (~3 us) is the cheapest
// statement the app really runs. Measured 9-18% (~0.4 us per statement); a write or a lock wait takes 100 us to seconds.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../src/db/database.js';
import { createFreezeLog } from '../../src/ops/freeze-log.js';

const STATEMENTS = 10_000;
const ROUNDS = 15;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-bench-'));
const freeze = createFreezeLog({ write: () => {} });
const db = openDatabase(path.join(dir, 'bench.db'), freeze.probe);
for (let i = 0; i < 20; i += 1) db.run("INSERT INTO settings (key, value_json, updated_at) VALUES (?, '{}', 'x')", `k${i}`);

const batch = () => {
  const t = performance.now();
  for (let i = 0; i < STATEMENTS; i += 1) db.get('SELECT value_json FROM settings WHERE key = ?', 'k7');
  return performance.now() - t;
};

batch(); // warm up
// Rounds alternate off/on and the fastest of each is compared, so a burst of noise hits both sides.
const times = { off: [], on: [] };
for (let round = 0; round < ROUNDS; round += 1) {
  for (const mode of ['off', 'on']) {
    freeze.probe.on = mode === 'on';
    times[mode].push(batch());
  }
}
const off = Math.min(...times.off);
const on = Math.min(...times.on);
console.log(`freeze-log overhead per ${STATEMENTS} statements: off ${off.toFixed(1)} ms, on ${on.toFixed(1)} ms (+${((on / off - 1) * 100).toFixed(1)}%, ${(((on - off) / STATEMENTS) * 1000).toFixed(2)} us each)`);
db.close();
fs.rmSync(dir, { recursive: true, force: true });
