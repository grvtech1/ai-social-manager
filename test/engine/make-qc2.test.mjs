// make-qc2.test.mjs - P1.6: make.mjs --qc v2 adds a qc2 stage (pace-check.mjs) after mux; without the flag (and without lint.profile "v2") the plan is the
// v1.2 one; a bad --qc value is a usage error; the qc2_flags code exits 60 from make and 1 from pace-check.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CODES, exitFor } from '../../src/reels/engine/lib/result.mjs';
import { run, result, tool, DEMO, arena, demoCopy } from './helpers/v13.mjs';

const plan = async (t, spec, extra = []) => { const a = arena(t); const r = await run(tool('make.mjs'), [spec, '--print-plan', '--reel-id', 'qc-demo', '--scratch', a.scratch, ...extra], a.env); return { r, R: result(r), a }; };

test('no --qc: the plan has exactly the v1.2 stages and no qc2', async (t) => {
  const { r, R, a } = await plan(t, DEMO);
  assert.equal(r.code, 0);
  assert.deepEqual(R.plan.map((p) => p.stage), ['lint', 'render', 'assemble', 'review']);
  assert.doesNotMatch(r.out, /qc2|pace-check/);
  assert.ok(!fs.existsSync(path.join(a.scratch, 'make')), 'print-plan creates nothing');
});

test('--qc v2: a qc2 stage runs pace-check on the assembled / muxed video with --out, --meta and --reel-id', async (t) => {
  const { r, R } = await plan(t, DEMO, ['--qc', 'v2']);
  assert.equal(r.code, 0);
  const stages = R.plan.map((p) => p.stage);
  assert.deepEqual(stages, ['lint', 'render', 'assemble', 'qc2', 'review']);
  const cmd = R.plan.find((p) => p.stage === 'qc2').cmd;
  assert.match(cmd, /^node pace-check\.mjs \S+qc-demo[\\/]make[\\/]demo-video\.mp4 /);
  assert.match(cmd, /--out \S+demo-qc-v2\.json/); assert.match(cmd, /--meta \S+demo-reel-meta\.json/); assert.match(cmd, /--reel-id qc-demo/);
});

test('with an audio mix, qc2 measures the muxed final (after mux)', async (t) => {
  const spec = demoCopy(t, (raw) => { raw.audio = { mix: 'mix.wav' }; });
  fs.writeFileSync(path.join(path.dirname(spec), 'mix.wav'), 'x');
  const { R } = await plan(t, spec, ['--qc', 'v2']);
  const stages = R.plan.map((p) => p.stage);
  assert.ok(stages.indexOf('qc2') === stages.indexOf('mux') + 1, stages.join(','));
  assert.match(R.plan.find((p) => p.stage === 'qc2').cmd, /pace-check\.mjs \S+demo\.mp4 /);
});

test('lint.profile "v2" in the spec turns the qc2 stage on without the flag; --skip qc2 turns it off', async (t) => {
  const spec = demoCopy(t, (raw) => { raw.lint = { profile: 'v2' }; });
  assert.ok((await plan(t, spec)).R.plan.some((p) => p.stage === 'qc2'));
  assert.ok(!(await plan(t, spec, ['--skip', 'qc2'])).R.plan.some((p) => p.stage === 'qc2'));
});

test('--qc with another value is a usage error (exit 2)', async (t) => {
  const { r, R } = await plan(t, DEMO, ['--qc', 'v3']);
  assert.equal(r.code, 2); assert.equal(R.code, 'usage');
});

test('qc2_flags: make exits 60, pace-check 1, never retryable', () => {
  assert.equal(exitFor('make', 'qc2_flags'), 60); assert.equal(exitFor('pace-check', 'qc2_flags'), 1); assert.equal(CODES.qc2_flags.retryable, false);
});
