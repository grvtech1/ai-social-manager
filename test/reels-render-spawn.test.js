// TDD: runHyperFrames spawn safety (Fix 1 + M4/M5/L1/L3/L5/L6 security fixes).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-render-spawn.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import './helpers.js';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const npmCliPath = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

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

test('M4: runHyperFrames uses process.execPath (not npm) so it never gives ENOENT on win32', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const captured = {};
  const _spawn = fakeSpawnFactory({ exitCode: 0, stderr: '' }, captured);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-argv-'));
  try {
    await assert.rejects(() => runHyperFrames(dir, { _spawn }));

    // M4: must use process.execPath (node binary), NOT 'npm' which gives ENOENT on win32
    assert.equal(captured.cmd, process.execPath,
      `spawn command must be process.execPath, got: ${captured.cmd}`);
    assert.ok(Array.isArray(captured.args), 'args must be an array');
    // First arg must be the npm-cli.js path
    assert.ok(captured.args[0]?.endsWith('npm-cli.js'),
      `first arg must be npm-cli.js, got: ${captured.args[0]}`);
    assert.ok(captured.args.includes('exec'), 'args must include exec subcommand');
    assert.ok(captured.args.includes('--offline'), '--offline must be in args');
    assert.ok(captured.args.some(a => a === '--'), 'must use -- separator');
    assert.ok(captured.args.includes('hyperframes@0.8.210'), 'must pin exact package version');
    // Must NOT have shell:true or cmd /c
    assert.ok(!captured.spawnOpts?.shell, 'shell must not be true');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M4 win32 smoke: process.execPath + npm-cli.js runs hyperframes --version without ENOENT',
  { skip: !fs.existsSync(npmCliPath) && 'npm-cli.js not found (non-standard Node install)' },
  () => {
    // Check if hyperframes is in the npm cache by running --offline
    let out;
    try {
      out = execFileSync(process.execPath,
        [npmCliPath, 'exec', '--offline', '--yes', '--', 'hyperframes@0.8.210', '--version'],
        // 60 s: his npm cache is on a USB drive; on 15 Nov npm needed 12-20 s just to say ENOTCACHED (which skips this test)
        { timeout: 60_000, encoding: 'utf8' }
      );
    } catch (e) {
      const stderr = e.stderr ?? '';
      if (/ENOTCACHED|E404|not in cache/i.test(stderr)) {
        // Skip: package not in local cache on this machine
        return;
      }
      throw new assert.AssertionError({
        message: `hyperframes --version failed: ${e.message}\nstderr: ${stderr.slice(0, 400)}`,
      });
    }
    assert.match(out.trim(), /^\d+\.\d+\.\d+$/, `expected semver from --version, got: ${out.trim()}`);
  }
);

test('M5: env passed to spawn includes HF network-lockdown vars', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const captured = {};
  const _spawn = fakeSpawnFactory({ exitCode: 0 }, captured);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-env-'));
  try {
    await assert.rejects(() => runHyperFrames(dir, { _spawn }));
    const env = captured.spawnOpts?.env ?? {};
    assert.equal(env.HYPERFRAMES_NO_UPDATE_CHECK, '1', 'HYPERFRAMES_NO_UPDATE_CHECK must be 1');
    assert.equal(env.HYPERFRAMES_NO_AUTO_INSTALL, '1', 'HYPERFRAMES_NO_AUTO_INSTALL must be 1');
    assert.equal(env.HYPERFRAMES_NO_OPTIONAL_INSTALL, '1', 'HYPERFRAMES_NO_OPTIONAL_INSTALL must be 1');
    assert.equal(env.npm_config_offline, 'true', 'npm_config_offline must be true');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M5: composition with http:// URL in index.html → AppError reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-http-'));
  try {
    // Write an index.html that contains an http:// reference
    fs.writeFileSync(path.join(dir, 'index.html'),
      '<html><body><img src="http://example.com/image.png"></body></html>');
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref',
          `http:// URL in composition must give reels_http_ref, got ${err.code}: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M5: composition with https:// URL in hyperframes.json → AppError reels_http_ref', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-https-'));
  try {
    fs.writeFileSync(path.join(dir, 'hyperframes.json'),
      JSON.stringify({ assets: [{ url: 'https://cdn.example.com/font.woff2' }] }));
    await assert.rejects(
      () => runHyperFrames(dir),
      (err) => {
        assert.equal(err.code, 'reels_http_ref',
          `https:// URL in hyperframes.json must give reels_http_ref, got ${err.code}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L1: spawn cwd is NOT projectDir', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const captured = {};
  const _spawn = fakeSpawnFactory({ exitCode: 0 }, captured);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-cwd-'));
  try {
    await assert.rejects(() => runHyperFrames(dir, { _spawn }));
    const cwd = captured.spawnOpts?.cwd;
    assert.ok(cwd !== dir,
      `spawn cwd must NOT be projectDir to prevent planted scripts from running; got: ${cwd}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L3: absolute paths stripped from hf_render_failed error message', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-l3-'));
  const absPath = dir.replace(/\\/g, '/');
  const _spawn = fakeSpawnFactory({
    exitCode: 1,
    stderr: `Error reading file ${absPath}/scene.json: ENOENT`,
  });
  try {
    await assert.rejects(
      () => runHyperFrames(dir, { _spawn }),
      (err) => {
        assert.equal(err.code, 'hf_render_failed');
        // The full absolute path must not appear in the message
        assert.ok(!err.message.includes(absPath),
          `absolute path must be stripped from error message: ${err.message}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L5: generic 404 not about hyperframes does NOT trigger renderer_missing', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const _spawn = fakeSpawnFactory({
    exitCode: 1,
    stderr: 'npm error code E404\nE404 Not Found - GET https://registry.npmjs.org/some-other-package - Not found',
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-l5-'));
  try {
    await assert.rejects(
      () => runHyperFrames(dir, { _spawn }),
      (err) => {
        assert.notEqual(err.code, 'renderer_missing',
          `E404 for a different package must NOT map to renderer_missing; got ${err.code}`);
        assert.equal(err.code, 'hf_render_failed');
        return true;
      }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('L6: abort on win32 uses taskkill /T /F /PID (process tree kill)', async () => {
  if (process.platform !== 'win32') return; // only meaningful on win32
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const killArgs = [];
  let fakePid = 12345;

  const _spawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = { on: () => {}, destroy: () => {} };
    const stdout = new EventEmitter(); stdout.setEncoding = () => {};
    const stderr = new EventEmitter(); stderr.setEncoding = () => {};
    Object.assign(child, { stdout, stderr, pid: fakePid });
    child.kill = (sig) => { killArgs.push({ type: 'signal', sig }); };
    // Record taskkill spawns (match on path ending with taskkill.exe or bare 'taskkill')
    if (typeof cmd === 'string' && /taskkill/i.test(cmd)) {
      killArgs.push({ type: 'taskkill', cmd, args });
      return child;
    }
    // Never resolves (hang until abort)
    return child;
  };

  const ctrl = new AbortController();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-l6-'));
  try {
    const jobPromise = runHyperFrames(dir, { _spawn, signal: ctrl.signal });
    // Let spawn fire, then abort
    await new Promise(r => setImmediate(r));
    ctrl.abort(Object.assign(new Error('cancelled'), { code: 'job_timeout' }));
    await assert.rejects(() => jobPromise);
    // On win32, must have used taskkill /T /F /PID instead of kill('SIGKILL')
    const taskkill = killArgs.find(k => k.type === 'taskkill');
    assert.ok(taskkill, `win32 abort must use taskkill; kill calls: ${JSON.stringify(killArgs)}`);
    assert.ok(taskkill.args.includes('/T'), 'taskkill must include /T (process tree)');
    assert.ok(taskkill.args.includes('/F'), 'taskkill must include /F (force)');
    assert.ok(taskkill.args.includes(String(fakePid)),
      `taskkill must include the child PID ${fakePid}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── G: absolute taskkill path ──────────────────────────────────────────────

test('G: taskkill on win32 uses absolute path ending with taskkill.exe', async () => {
  if (process.platform !== 'win32') return;
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  let taskkillCmd = null;

  const _spawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = { on: () => {}, destroy: () => {} };
    const stdout = new EventEmitter(); stdout.setEncoding = () => {};
    const stderr = new EventEmitter(); stderr.setEncoding = () => {};
    Object.assign(child, { stdout, stderr, pid: 99 });
    child.kill = () => {};
    if (typeof cmd === 'string' && /taskkill/i.test(cmd)) {
      taskkillCmd = cmd;
      return child;
    }
    // Never resolves (hang until abort)
    return child;
  };

  const ctrl = new AbortController();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-g-'));
  try {
    const jobPromise = runHyperFrames(dir, { _spawn, signal: ctrl.signal });
    await new Promise(r => setImmediate(r));
    ctrl.abort(Object.assign(new Error('cancelled'), { code: 'job_timeout' }));
    await assert.rejects(() => jobPromise);
    assert.ok(taskkillCmd !== null, 'taskkill must be called on win32 abort');
    // G: must be an absolute path, not just 'taskkill'
    assert.ok(path.isAbsolute(taskkillCmd),
      `taskkill cmd must be an absolute path, got: ${taskkillCmd}`);
    assert.ok(taskkillCmd.toLowerCase().endsWith('taskkill.exe'),
      `taskkill path must end with taskkill.exe, got: ${taskkillCmd}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ─── E: stripAbsPaths with spaces in path ───────────────────────────────────

test('E: stripAbsPaths strips paths with spaces — no path fragment leaks after the space', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');

  // A path where the directory segment after the space is 'mentor' and 'my-project'.
  // The old regex stops at the space; those segments survive and leak path structure.
  const pathWithSpace = 'C:\\Users\\someone\\Documents\\Deops mentor\\my-project\\scene.json';
  const _spawn = fakeSpawnFactory({
    exitCode: 1,
    stderr: `Error reading file ${pathWithSpace}: ENOENT`,
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-e-'));
  try {
    await assert.rejects(
      () => runHyperFrames(dir, { _spawn }),
      (err) => {
        assert.equal(err.code, 'hf_render_failed');
        // After fix: whole path from drive letter to end-of-line or quote is replaced.
        // None of these path segments must appear in the error message.
        assert.ok(!err.message.includes('Deops mentor'),
          `'Deops mentor' directory name must be stripped, got: ${err.message}`);
        assert.ok(!err.message.includes('my-project'),
          `'my-project' path segment must be stripped, got: ${err.message}`);
        assert.ok(!err.message.includes('scene.json'),
          `'scene.json' filename must be stripped, got: ${err.message}`);
        return true;
      }
    );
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

// 15 Nov 2026: his npm cache (where hyperframes@0.8.210 lives for --offline renders) is on the USB drive D: (user .npmrc).
// When that drive is missing the old message said "warm the cache", which sends him the wrong way.
const ENOTCACHED = "npm error code ENOTCACHED\nnpm error request to https://registry.npmjs.org/hyperframes failed: cache mode is 'only-if-cached'";

test('ENOTCACHED while the drive of the npm cache is not connected: the message names the drive, says to plug it in, and may be retried', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-drive-'));
  try {
    await assert.rejects(() => runHyperFrames(dir, { _spawn: fakeSpawnFactory({ exitCode: 1, stderr: ENOTCACHED }), _npmCacheDir: () => 'Q:\npm-cache' }), (err) => {
      assert.equal(err.code, 'renderer_missing');
      assert.match(err.message, /\bQ:/, 'the drive is named');
      assert.match(err.message, /not connected/i);
      assert.match(err.hint, /plug in/i);
      assert.doesNotMatch(err.hint, /warm/i, 'not the warm-the-cache advice');
      assert.equal(err.retryable, true, 'a drive that comes back makes the same job work');
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ENOTCACHED with the npm cache folder present (or unknown): the warm-the-cache advice stays', async () => {
  const { runHyperFrames } = await import('../src/jobs/reels-render.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-hf-warm-'));
  try {
    for (const cacheDir of [() => os.tmpdir(), () => null]) {
      await assert.rejects(() => runHyperFrames(dir, { _spawn: fakeSpawnFactory({ exitCode: 1, stderr: ENOTCACHED }), _npmCacheDir: cacheDir }), (err) => {
        assert.equal(err.code, 'renderer_missing');
        assert.match(err.message, /not in the local npm cache/);
        assert.equal(err.retryable, false);
        return true;
      });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
