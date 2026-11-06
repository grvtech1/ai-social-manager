// browser.gate.test.mjs - the gate paths of render.mjs end to end with a REAL browser render (round 2, Sonnet M3): the gate reads the finished .part.mp4, the window only becomes visible
// (commitWindow) after the gate has run, and a window that fails the gate becomes <window>.failed.mp4 with no manifest. One 30-frame window of the demo scene (gatefail.spec.json:
// far too little motion for the measured gate). BROWSER TEST: the render child takes the shared render lock, so run it alone: `node lock-status.mjs` free first.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { parseResult } from '../../src/reels/engine/lib/result.mjs';

const RUNNER = path.resolve(HERE, '..', '..', 'src', 'reels', 'engine'), SPEC = path.join(HERE, 'fixtures', 'gatefail.spec.json');
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('--gate on: a window that fails the gate ends as .failed.mp4 without a manifest, RESULT gate_failed exit 5; the same window renders and commits with --gate off', { timeout: 300000 }, (t) => {
  const scratch = makeTmp(t, 'gate-'), win = path.join(scratch, 'gatefail', 'win');
  const render = (...args) => spawnSync(process.execPath, [path.join(RUNNER, 'render.mjs'), SPEC, '--windows-only', '--no-lint', '--gpu', 'swiftshader', '--scratch', scratch, '--reel-id', 'gatefail', ...args],
    { cwd: RUNNER, encoding: 'utf8', timeout: 240000 });

  const bad = render('--gate', 'on'), R = parseResult(bad.stdout);
  assert.equal(bad.status, 5, bad.stderr + bad.stdout.slice(-400));
  assert.deepEqual([R?.tool, R?.ok, R?.code, R?.exit, R?.retryable], ['render', false, 'gate_failed', 5, false]);
  assert.ok(R.failures.some((f) => f.check === 'motion-mean'), `failures: ${JSON.stringify(R.failures)}`);
  const files = fs.readdirSync(win);
  assert.equal(files.filter((f) => f.endsWith('.failed.mp4')).length, 1, files.join(', '));
  assert.deepEqual(files.filter((f) => !f.endsWith('.failed.mp4')), [], 'no .part.mp4, no plain .mp4 and no manifest is left for a window that failed its gate');

  const dry = render('--gate', 'on', '--dry-run'), D = parseResult(dry.stdout);
  assert.equal(dry.status, 0); assert.deepEqual(D.windows, { total: 1, cached: 0, rendered: 0 }, 'a failed window is not cached: the next run renders it again');

  const ok = render('--gate', 'off'), O = parseResult(ok.stdout);
  assert.equal(ok.status, 0, ok.stderr + ok.stdout.slice(-400)); assert.deepEqual([O.ok, O.code, O.windows], [true, 'ok', { total: 1, cached: 0, rendered: 1 }]);
  const mp4 = fs.readdirSync(win).find((f) => /^w00-[0-9a-f]+\.mp4$/.test(f)), man = JSON.parse(fs.readFileSync(path.join(win, mp4.replace(/\.mp4$/, '.json')), 'utf8'));
  assert.equal(man.bytes, fs.statSync(path.join(win, mp4)).size); assert.equal(man.sha256, sha256(path.join(win, mp4)));
  assert.match(man.engine, /^v1\.2/); assert.match(man.chromeVersion, /Chrome\/\d+/); assert.deepEqual(Object.keys(man.timing).sort(), ['seek', 'shot', 'write']); assert.deepEqual(man.gate, { ok: null, skipped: true });
  assert.ok(!fs.readdirSync(win).some((f) => f.endsWith('.part.mp4')));
});
