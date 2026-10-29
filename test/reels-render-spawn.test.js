// TDD Fix 1: runHyperFrames must use `npm exec --offline` (never `npx --yes` alone).
// Uses the injectable _spawn option added to runHyperFrames for testability.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-render-spawn.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import './helpers.js';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

// ── fake spawn factory ────────────────────────────────────────────────────────

/**
 * Returns a fake spawn function.
 * @param {{ exitCode?: number, stderr?: string }} opts
 * @param {object} captured  — will be mutated: { cmd, args, opts }
 */
function fakeSpawnFactory({ exitCode = 1, stderr = '' } = {}, captured = {}) {
  return function fakeSpawn(cmd, args, spawnOpts) {
    Object.assign(captured, { cmd, args, spawnOpts });
    const child = new EventEmitter();
    child.stdin = { on: () => {}, destroy: () => {} };
    const stdout = new EventEmitter(); stdout.setEncoding = () => {};
    const stderrEE = new EventEmitter(); stderrEE.setEncoding = () => {};
    Object.assign(child, { stdout, stderr: stderrEE });
    child.kill = () => {};
    setImmediate(() => {
      if (stderr) child.stderr.emit('data', stderr);
      child.emit('close', exitCode);
    });
    return child;
  };
}

// ── tests ─────────────────────────────────────────────────────────────────────

test('runHyperFrames: spawns npm exec --offline (never npx --yes without --offline)', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const captured = {};
  const _spawn = fakeSpawnFactory({ exitCode: 0, stderr: '' }, captured);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-argv-'));
  try {
    // Exit 0 but no out/render.mp4 → rejects with hf_render_failed.
    // We only assert on the spawn call args.
    await assert.rejects(() => runHyperFrames(dir, { _spawn }));

    assert.equal(captured.cmd, 'npm', `spawn command must be npm, got: ${captured.cmd}`);
    assert.ok(Array.isArray(captured.args), 'args must be an array');
    assert.ok(captured.args.includes('exec'), 'args must include "exec" (npm exec subcommand)');
    assert.ok(captured.args.includes('--offline'), '--offline must be in args');
    // Old unsafe pattern: --yes without --offline must never appear
    const hasYes = captured.args.includes('--yes');
    const hasOffline = captured.args.includes('--offline');
    if (hasYes) {
      assert.ok(hasOffline, '--yes must not appear without --offline in the same invocation');
    }
    assert.ok(captured.args.some(a => a === '--'),
      'must use -- separator between npm flags and package args');
    assert.ok(captured.args.includes('hyperframes@0.8.210'), 'must pin exact package version');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runHyperFrames: ENOTCACHED → AppError code renderer_missing', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const _spawn = fakeSpawnFactory({
    exitCode: 1,
    stderr: 'npm error code ENOTCACHED\nnpm error in --offline mode, package not in local cache',
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-notcached-'));
  try {
    await assert.rejects(
      () => runHyperFrames(dir, { _spawn }),
      (err) => {
        assert.equal(err.code, 'renderer_missing',
          `expected renderer_missing, got ${err.code}: ${err.message}`);
        assert.ok(/install|cache|hyperframes/i.test(err.message + (err.hint ?? '')),
          `error must tell user how to install; got: ${err.message} / hint: ${err.hint}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runHyperFrames: offline E404 → AppError code renderer_missing (not hf_render_failed)', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const _spawn = fakeSpawnFactory({
    exitCode: 1,
    stderr: 'npm error code E404\nE404 Not Found - GET https://registry.npmjs.org/hyperframes - Not found',
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-e404-'));
  try {
    await assert.rejects(
      () => runHyperFrames(dir, { _spawn }),
      (err) => {
        assert.equal(err.code, 'renderer_missing',
          `E404 in offline mode must map to renderer_missing, got ${err.code}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runHyperFrames: non-cache failure (real render error) → AppError code hf_render_failed', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const _spawn = fakeSpawnFactory({
    exitCode: 1,
    stderr: 'Error: Canvas context null at frame 42 — check your composition',
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-renderfail-'));
  try {
    await assert.rejects(
      () => runHyperFrames(dir, { _spawn }),
      (err) => {
        assert.equal(err.code, 'hf_render_failed',
          `render error must map to hf_render_failed, got ${err.code}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
