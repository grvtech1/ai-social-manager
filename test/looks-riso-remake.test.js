// P1D D6: "Make it again" on a Paper drawing line goes through the same remake rules as every shot and starts the ONE Paper run of the video.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-riso-remake.test.js
import './helpers.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { remakeShot } from '../src/looks/remake-service.js';
import { OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { SHA, risoWorld } from './looks-riso-helpers.js';

const ACTIVE = path.join(paths.data, 'riso-engine', 'active.json');
const setPack = (on) => {
  fs.mkdirSync(path.dirname(ACTIVE), { recursive: true });
  if (on) fs.writeFileSync(ACTIVE, JSON.stringify({ sha12: SHA }));
  else fs.rmSync(ACTIVE, { force: true });
};
after(() => setPack(false));

function world({ enabled = true, pack = true } = {}) {
  const w = risoWorld('riso-remake');
  setPack(pack);
  const settings = settingsFor(w.db);
  const ctx = { db: w.db, settings: { ...settings, risoReels: { ...settings.risoReels, enabled } }, dataDir: paths.data, secrets: { has: () => false } };
  const deps = { ...SIGNAL_DEPS, risoPack: () => (pack ? { sha12: SHA } : null) };
  const remake = (lineId) => remakeShot(ctx, w.video.contentId, lineId, { look: 'riso' }, { checks: OK_CHECKS, deps });
  const runs = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'riso.from_content'").n;
  return { ...w, remake, runs };
}

test('remake on a Paper line: 202, one riso run queued, and no shot.render job', async () => {
  const w = world();
  const done = await w.remake('s1');
  assert.equal(done.status, 202);
  assert.deepEqual([done.data.shot.lineId, done.data.shot.look, done.data.shot.state], ['s1', 'riso', 'queued']);
  assert.equal(done.data.job.status, 'queued');
  assert.equal(w.runs(), 1);
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'shot.render'").n, 0);
});

test('remake on a second line of the same video finds the same run (one run, not two)', async () => {
  const w = world();
  const first = await w.remake('s1');
  const second = await w.remake('s3');
  assert.equal(second.status, 202);
  assert.equal(second.data.job.id, first.data.job.id);
  assert.equal(w.runs(), 1);
});

test('remake is refused with the reason and the Fix when Paper drawing is off or no pack is active, and nothing is queued', async () => {
  for (const over of [{ enabled: false }, { pack: false }]) {
    const w = world(over);
    await assert.rejects(() => w.remake('s1'), (err) => err.code === 'look_unavailable' && err.status === 409 && err.details.reason.length > 0 && err.details.fix.length > 0);
    assert.equal(w.runs(), 0);
  }
});
