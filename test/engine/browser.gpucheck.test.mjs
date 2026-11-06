// browser.gpucheck.test.mjs - F8: `gpu-test.mjs --check` launches d3d11 once (no frames), reads the WebGL renderer, compares identity + renderer with the verdict.
// BROWSER TEST: takes the shared render lock (the child waits for it), so run it alone: `node lock-status.mjs` free first, never beside another heavy job.
// The verdict file is a fresh temp file (REEL_GPU_VERDICT_FILE), so the real verdict of this machine is neither read nor changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GPU_RULE, machineIdentity, writeVerdict } from '../../src/reels/engine/lib/gpu.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'reels', 'engine');
const check = (verdictFile) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(RUNNER, 'gpu-test.mjs'), '--check'], { cwd: RUNNER, env: { ...process.env, REEL_GPU_VERDICT_FILE: verdictFile }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = ''; p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, out, err, result: JSON.parse(out.trim().split(/\r?\n/).pop().replace(/^RESULT /, '')) }));
});

test('--check prints RESULT with a renderer string and verified false on a fresh verdict file', { timeout: 300000 }, async () => {
  const d = makeTmp(test, 'gpucheck-'), file = path.join(d, 'gpu.json');
  const r = await check(file), R = r.result;
  assert.match(r.out.trim().split(/\r?\n/).pop(), /^RESULT \{/, 'the last line is the RESULT');
  assert.equal(r.code, 1, r.err);
  assert.deepEqual([R.tool, R.ok, R.code, R.exit], ['gpu-test', false, 'gpu_unverified', 1]);
  assert.equal(R.gpu.verified, false); assert.equal(R.gpu.used, 'd3d11');
  assert.equal(typeof R.gpu.renderer, 'string'); assert.ok(R.gpu.renderer.length > 5, `renderer: ${R.gpu.renderer}`);
  assert.ok(!fs.existsSync(file), '--check never writes a verdict');
  // the renderer Chrome reports is what a full gpu-test would store: a verdict made from it (same machine, same chrome) is then verified
  assert.equal(typeof R.driverVersion, 'string', 'round 2 (Sonnet M4): the GPU driver version is read through CDP SystemInfo.getInfo');
  const entry = { summary: { meanAbs_mean: 0.4, maxDiff_max: 20, pctOver8_mean: 0.4, pctOver8_worst: 1.2 }, rule: GPU_RULE, renderer: R.gpu.renderer, chromeVersion: R.chromeVersion, driverVersion: R.driverVersion, at: 'test' };
  writeVerdict(entry, { file, identity: machineIdentity() });
  const again = await check(file);
  assert.equal(again.code, again.result.gpu.renderer && /swiftshader/i.test(again.result.gpu.renderer) ? 1 : 0, again.out.slice(-600));   // a machine without a working d3d11 reports the fallback: exit 1 there is correct
  assert.equal(again.result.gpu.verified, again.code === 0);
  // a driver update: the same verdict, made with another driver version -> the real check says "not verified" and names it (the renderer string alone could not tell)
  if (again.code === 0) {
    writeVerdict({ ...entry, driverVersion: '0.0.0.1' }, { file, identity: machineIdentity() });
    const updated = await check(file);
    assert.equal(updated.code, 1, updated.out.slice(-600));
    assert.deepEqual([updated.result.code, updated.result.gpu.verified, updated.result.gpu.reason], ['gpu_unverified', false, 'mismatch:driverVersion']);
    assert.match(updated.result.message, /driverVersion/);
  }
});
