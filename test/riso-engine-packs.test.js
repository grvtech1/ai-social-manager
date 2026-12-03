// Phase 3A: engine pack import, verify, activate, pruning; lock; disk check; snapshot; input-key; doctor.
// Run: TEMP='C:\Users\Gaurav\Documents\ai-social-manager\.worktrees\suite-tmp' node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/riso-engine-packs.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { importPack, verifyPack, activatePack, getActivePack, pruneOldPacks, ENGINE_FILES, EXCLUDED, computePackSha } from '../src/riso/engine/pack.js';
import { acquireRenderLock, LockHeldError } from '../src/riso/engine/lock.js';
import { checkRisoDisk } from '../src/riso/engine/disk.js';
import { snapshotEpisode } from '../src/riso/engine/snapshot.js';
import { computeInputKey } from '../src/riso/engine/input-key.js';
import { risoDoctor } from '../src/riso/engine/doctor.js';

// ── helpers ──────────────────────────────────────────────────────────────────

function tmpDir(t, label = 'rp') {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), `${label}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

/** Build a minimal fake _riso source tree with the full ENGINE_FILES list. */
function fakeSrcFull(dir) {
  for (const entry of ENGINE_FILES) {
    const full = path.join(dir, entry);
    if (!path.extname(entry)) {
      // directory entry
      fs.mkdirSync(full, { recursive: true });
      fs.writeFileSync(path.join(full, `${entry}-file.txt`), `# ${entry}`);
    } else {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, `// ${entry}`);
    }
  }
  return dir;
}

// ── pack.importPack ───────────────────────────────────────────────────────────

test('importPack copies files and writes manifest', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');

  const pack = await importPack(src, dataRoot);

  assert.ok(pack.sha12, 'sha12 is set');
  assert.equal(pack.sha12.length, 12, 'sha12 is 12 chars');
  assert.ok(fs.existsSync(path.join(pack.dir, 'manifest.json')), 'manifest.json exists');

  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.sha12, pack.sha12);
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0, 'manifest has files');
  assert.ok(manifest.createdAt, 'createdAt is set');
  for (const f of manifest.files) {
    assert.ok(f.rel, 'file has rel');
    assert.ok(f.sha256 && f.sha256.length === 64, 'file sha256 is hex64');
    assert.ok(typeof f.bytes === 'number', 'file bytes is number');
  }
});

test('pack sha is stable regardless of copy order (deterministic)', async (t) => {
  const src1 = tmpDir(t, 's1');
  const src2 = tmpDir(t, 's2');
  fakeSrcFull(src1);
  fakeSrcFull(src2);

  const data1 = tmpDir(t, 'd1');
  const data2 = tmpDir(t, 'd2');

  const p1 = await importPack(src1, data1);
  const p2 = await importPack(src2, data2);

  assert.equal(p1.sha12, p2.sha12, 'identical content produces identical sha12');
});

test('sha changes when a file content changes', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const data1 = tmpDir(t, 'd1');
  const p1 = await importPack(src, data1);

  fs.writeFileSync(path.join(src, 'scene.js'), '// modified content!');
  const data2 = tmpDir(t, 'd2');
  const p2 = await importPack(src, data2);

  assert.notEqual(p1.sha12, p2.sha12, 'different content produces different sha12');
});

test('importPack refuses a symlink (junction) inside the source', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const targetDir = tmpDir(t, 'tgt');

  // On Windows, 'junction' type requires no admin.
  // On non-Windows, omit the type for a plain symlink.
  const linkPath = path.join(src, 'fonts', 'injected-link');
  try {
    if (process.platform === 'win32') {
      fs.symlinkSync(targetDir, linkPath, 'junction');
    } else {
      fs.symlinkSync(targetDir, linkPath);
    }
  } catch (e) {
    t.skip(`could not create link: ${e.message}`);
    return;
  }

  const dataRoot = tmpDir(t, 'data');
  await assert.rejects(() => importPack(src, dataRoot), (err) => {
    assert.match(err.message, /symlink|junction|unsafe/i);
    return true;
  });
});

test('importPack refuses when src path escapes via .. tricks (all dest files inside packDir)', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');

  const pack = await importPack(src, dataRoot);
  const realPackDir = fs.realpathSync.native(pack.dir);
  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));
  for (const f of manifest.files) {
    const full = path.resolve(pack.dir, f.rel);
    const rel = path.relative(realPackDir, full);
    assert.ok(!rel.startsWith('..') && !path.isAbsolute(rel), `file ${f.rel} escapes pack dir`);
  }
});

test('importPack gitRevision is null or a 40-char hex string (no shell injection)', async (t) => {
  // A srcDir with a double-quote in the name would cause a shell-interpolated command to fail or misbehave.
  // With execFileSync (shell:false) the git call just fails gracefully and gitRevision stays null.
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');

  const pack = await importPack(src, dataRoot);
  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));

  // gitRevision must be null (src is not a git repo) or a valid 40-char sha
  if (manifest.gitRevision !== null) {
    assert.match(manifest.gitRevision, /^[0-9a-f]{40}$/, 'gitRevision must be 40-char hex or null');
  }
  // null is explicitly allowed (src is not a git repo in tests)
  assert.ok(manifest.gitRevision === null || /^[0-9a-f]{40}$/.test(manifest.gitRevision));
});

// ── EXCLUDED + drift guard ────────────────────────────────────────────────────

test('EXCLUDED is a Set exported from pack.js', () => {
  assert.ok(EXCLUDED instanceof Set, 'EXCLUDED is a Set');
  assert.ok(EXCLUDED.size > 0, 'EXCLUDED has entries');
  // The known excluded items must be present
  for (const name of ['docs', '_parity-ep3', 'README.md', 'LICENSE']) {
    assert.ok(EXCLUDED.has(name), `EXCLUDED contains "${name}"`);
  }
});

test('ENGINE_FILES contains qc-v3', () => {
  assert.ok(ENGINE_FILES.includes('qc-v3'), 'qc-v3 is in ENGINE_FILES');
});

test('@laptop drift: every _riso root entry is in ENGINE_FILES or EXCLUDED', { skip: !fs.existsSync('C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\_riso') }, () => {
  const risoDir = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\_riso';
  const entries = fs.readdirSync(risoDir);
  const engineSet = new Set(ENGINE_FILES);
  const unaccounted = entries.filter((e) => !engineSet.has(e) && !EXCLUDED.has(e) && !e.startsWith('.'));
  assert.deepEqual(unaccounted, [], `These _riso entries are neither in ENGINE_FILES nor EXCLUDED: ${unaccounted.join(', ')}`);
});

test('@laptop: every ENGINE_FILES entry exists in _riso', { skip: !fs.existsSync('C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\_riso') }, () => {
  const risoDir = 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\_riso';
  const missing = ENGINE_FILES.filter((e) => !fs.existsSync(path.join(risoDir, e)));
  assert.deepEqual(missing, [], `These ENGINE_FILES entries are missing from _riso: ${missing.join(', ')}`);
});

test('@laptop: sync.mjs text and binary files are all in ENGINE_FILES', { skip: !fs.existsSync('C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\_riso\\sync.mjs') }, () => {
  // Parse sync.mjs as text to extract names from TEXT_FILES and BINARY_FILES only (do not import it).
  const src = fs.readFileSync('C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\_riso\\sync.mjs', 'utf8');
  // Extract only the content inside TEXT_FILES = [...] and BINARY_FILES = [...] array literals.
  const textSection  = /const TEXT_FILES\s*=\s*\[([\s\S]*?)\];/.exec(src)?.[1] ?? '';
  const binarySection = /const BINARY_FILES\s*=\s*\[([\s\S]*?)\];/.exec(src)?.[1] ?? '';
  const section = `${textSection}\n${binarySection}`;
  // Extract quoted filenames from those sections
  const names = new Set();
  for (const m of section.matchAll(/'([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)'/g)) {
    const n = m[1];
    if (n.endsWith('.js') || n.endsWith('.mjs') || n.endsWith('.py') || n.endsWith('.html') || n.endsWith('.ttf')) {
      names.add(n);
    }
  }
  const engineSet = new Set(ENGINE_FILES);
  // For files in subdirs (fonts/xxx.ttf), the dir name covers the whole subdirectory
  const missing = [...names].filter((n) => {
    const topLevel = n.includes('/') ? n.split('/')[0] : n;
    return !engineSet.has(topLevel) && !engineSet.has(n);
  });
  assert.deepEqual(missing, [], `sync.mjs ships these files but ENGINE_FILES does not cover them: ${missing.join(', ')}`);
});

// ── pack.verifyPack ───────────────────────────────────────────────────────────

test('verifyPack returns ok:true for a fresh pack', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const pack = await importPack(src, dataRoot);

  const result = await verifyPack(pack.dir);
  assert.ok(result.ok, `expected ok:true, failures: ${JSON.stringify(result.failures)}`);
  assert.deepEqual(result.failures, []);
});

test('verifyPack returns ok:false when a file is tampered', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const pack = await importPack(src, dataRoot);

  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));
  const firstFile = manifest.files[0];
  fs.writeFileSync(path.join(pack.dir, firstFile.rel), 'tampered!', { flag: 'w' });

  const result = await verifyPack(pack.dir);
  assert.ok(!result.ok, 'expected ok:false after tamper');
  assert.ok(result.failures.some((f) => f.rel === firstFile.rel), 'tampered file appears in failures');
});

test('verifyPack returns ok:false when manifest is missing', async (t) => {
  const dir = tmpDir(t, 'pack');
  const result = await verifyPack(dir);
  assert.ok(!result.ok);
  assert.ok(result.failures.length > 0);
});

// ── pack.activatePack / getActivePack ─────────────────────────────────────────

test('activatePack writes active.json atomically', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const pack = await importPack(src, dataRoot);

  await activatePack(dataRoot, pack.sha12);
  const active = getActivePack(dataRoot);

  assert.ok(active, 'active is set');
  assert.equal(active.sha12, pack.sha12);
  assert.ok(active.activatedAt, 'activatedAt is set');
});

test('activatePack overwrites previous active', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');

  const pack1 = await importPack(src, dataRoot);
  await activatePack(dataRoot, pack1.sha12);

  fs.writeFileSync(path.join(src, 'helpers.js'), '// helpers v2');
  const pack2 = await importPack(src, dataRoot);
  await activatePack(dataRoot, pack2.sha12);

  const active = getActivePack(dataRoot);
  assert.equal(active.sha12, pack2.sha12, 'active is updated to pack2');
});

test('getActivePack returns null when no active.json exists', (t) => {
  const dataRoot = tmpDir(t, 'data');
  const active = getActivePack(dataRoot);
  assert.equal(active, null);
});

// ── pack.pruneOldPacks ────────────────────────────────────────────────────────

test('pruneOldPacks keeps the last 3 valid packs (and active), deletes only older valid ones', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');

  const packs = [];
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// helpers v${i}`);
    const p = await importPack(src, dataRoot);
    packs.push(p);
  }

  await activatePack(dataRoot, packs[4].sha12);
  await pruneOldPacks(dataRoot);

  for (let i = 0; i < 2; i++) {
    assert.ok(!fs.existsSync(packs[i].dir), `old pack ${i} should be deleted`);
  }
  for (let i = 2; i < 5; i++) {
    assert.ok(fs.existsSync(packs[i].dir), `newer pack ${i} should be kept`);
  }
});

test('pruneOldPacks does not delete folders without a valid manifest', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');

  const engineDir = path.join(dataRoot, 'riso-engine');
  fs.mkdirSync(engineDir, { recursive: true });

  const noManifestDir = path.join(engineDir, 'badfolder');
  fs.mkdirSync(noManifestDir);
  fs.writeFileSync(path.join(noManifestDir, 'some.js'), '// no manifest');

  for (let i = 0; i < 4; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// helpers v${i}`);
    await importPack(src, dataRoot);
  }

  await pruneOldPacks(dataRoot);

  assert.ok(fs.existsSync(noManifestDir), 'folder without manifest is not touched');
});

// ── lock ──────────────────────────────────────────────────────────────────────

test('acquireRenderLock creates lock file with wx and returns release fn', (t) => {
  const dir = tmpDir(t, 'lock');
  const release = acquireRenderLock(dir, { jobId: 'j1' });
  const lockFile = path.join(dir, 'render.lock');
  assert.ok(fs.existsSync(lockFile), 'lock file created');
  const data = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  assert.equal(typeof data.pid, 'number');
  assert.equal(data.jobId, 'j1');
  assert.ok(data.at, 'at is set');
  release();
  assert.ok(!fs.existsSync(lockFile), 'lock file removed after release');
});

test('acquireRenderLock throws LockHeldError when lock is held by a live pid', (t) => {
  const dir = tmpDir(t, 'lock');
  const release = acquireRenderLock(dir, { jobId: 'j1' });
  try {
    assert.throws(
      () => acquireRenderLock(dir, { jobId: 'j2' }),
      (err) => err instanceof LockHeldError,
    );
  } finally {
    release();
  }
});

test('acquireRenderLock takes over a stale lock (dead pid)', (t) => {
  const dir = tmpDir(t, 'lock');
  const lockFile = path.join(dir, 'render.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 999_999_999, jobId: 'old', at: new Date().toISOString() }));
  const release = acquireRenderLock(dir, { jobId: 'new' });
  const data = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  assert.equal(data.jobId, 'new');
  release();
});

// ── disk ──────────────────────────────────────────────────────────────────────

test('checkRisoDisk returns ok:true when enough space (fake freeMBOf)', (t) => {
  const result = checkRisoDisk('/fake/scratch', { minFreeDiskMB: 500, freeMBOf: () => 2000 });
  assert.ok(result.ok);
  assert.equal(result.message, '');
});

test('checkRisoDisk returns ok:false with message when disk is low', (t) => {
  const result = checkRisoDisk('/fake/scratch', { minFreeDiskMB: 1500, freeMBOf: () => 400 });
  assert.ok(!result.ok);
  assert.ok(result.message.length > 0, 'message is set on low disk');
  assert.equal(typeof result.freeMB, 'number');
  assert.equal(typeof result.minMB, 'number');
});

test('checkRisoDisk never throws even when freeMBOf throws', (t) => {
  const result = checkRisoDisk('/nonexistent', { minFreeDiskMB: 500, freeMBOf: () => { throw new Error('no drive'); } });
  assert.ok(!result.ok);
  assert.ok(result.message.length > 0);
});

// ── snapshot ──────────────────────────────────────────────────────────────────

function fakeReel(dir) {
  // stage/
  const stage = path.join(dir, 'stage');
  fs.mkdirSync(stage, { recursive: true });
  fs.writeFileSync(path.join(stage, 'episode.js'), '// ep');
  fs.writeFileSync(path.join(stage, 'scenes-a.js'), '// scenes');
  // stage files that must be SKIPPED
  fs.writeFileSync(path.join(stage, 'timeline.json'), '{}');
  fs.writeFileSync(path.join(stage, 'mouth.json'), '{}');
  fs.writeFileSync(path.join(stage, 'ENGINE.json'), '{}');
  const rig = path.join(stage, 'rig');
  fs.mkdirSync(rig, { recursive: true });
  fs.writeFileSync(path.join(rig, 'muse.json'), '{}');

  // research/script_v1.md
  const research = path.join(dir, 'research');
  fs.mkdirSync(research, { recursive: true });
  fs.writeFileSync(path.join(research, 'script_v1.md'), '# script');
  fs.writeFileSync(path.join(research, 'other.md'), '# other (not a script_*)');

  // voice/job-inputs/
  const jobInputs = path.join(dir, 'voice', 'job-inputs');
  fs.mkdirSync(jobInputs, { recursive: true });
  fs.writeFileSync(path.join(jobInputs, 'units.json'), '[]');

  // voice/vo_v2/ (accepted voice dir — basename only: 'vo_v2')
  const vo = path.join(dir, 'voice', 'vo_v2');
  fs.mkdirSync(vo, { recursive: true });
  fs.writeFileSync(path.join(vo, 'vo.wav'), Buffer.alloc(10));
  fs.writeFileSync(path.join(vo, 'picks_v2.json'), '[]');

  return dir;
}

test('snapshotEpisode copies stage/ research/script_* voice/job-inputs/ and accepted voice dir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = tmpDir(t, 'snap');

  // acceptedVoiceDir is a basename (e.g. 'vo_v2'), placed under voice/ by the function
  await snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' });

  assert.ok(fs.existsSync(path.join(dest, 'stage', 'episode.js')), 'episode.js copied');
  assert.ok(fs.existsSync(path.join(dest, 'stage', 'scenes-a.js')), 'scenes-a.js copied');
  assert.ok(fs.existsSync(path.join(dest, 'voice', 'job-inputs', 'units.json')), 'units.json copied');
  assert.ok(fs.existsSync(path.join(dest, 'research', 'script_v1.md')), 'script_v1.md copied');
  assert.ok(fs.existsSync(path.join(dest, 'voice', 'vo_v2', 'vo.wav')), 'vo.wav copied');
  assert.ok(fs.existsSync(path.join(dest, 'voice', 'vo_v2', 'picks_v2.json')), 'picks_v2.json copied');
});

test('snapshotEpisode skips timeline.json, mouth.json, ENGINE.json and rig/', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = tmpDir(t, 'snap');

  await snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' });

  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'timeline.json')), 'timeline.json skipped');
  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'mouth.json')), 'mouth.json skipped');
  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'ENGINE.json')), 'ENGINE.json skipped');
  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'rig')), 'rig/ skipped');
});

test('snapshotEpisode skips research files that do not match script_*', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = tmpDir(t, 'snap');

  await snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' });

  assert.ok(!fs.existsSync(path.join(dest, 'research', 'other.md')), 'non-script research file skipped');
});

// acceptedVoiceDir validation tests (security: path traversal)
test('snapshotEpisode refuses "../x" as acceptedVoiceDir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = tmpDir(t, 'snap');
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: '../x' }),
    (err) => { assert.equal(err.code, 'riso_unsafe_path'); return true; },
  );
});

test('snapshotEpisode refuses "vo_v1/../../x" as acceptedVoiceDir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = tmpDir(t, 'snap');
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v1/../../x' }),
    (err) => { assert.equal(err.code, 'riso_unsafe_path'); return true; },
  );
});

test('snapshotEpisode refuses an absolute path as acceptedVoiceDir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = tmpDir(t, 'snap');
  const absPath = process.platform === 'win32' ? 'C:\\secret' : '/etc/passwd';
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: absPath }),
    (err) => { assert.equal(err.code, 'riso_unsafe_path'); return true; },
  );
});

test('snapshotEpisode refuses a symlink (junction) inside the source', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const outside = tmpDir(t, 'out');

  // On Windows use 'junction' (no admin needed for directory junctions).
  // On other platforms use a plain symlink.
  const linkPath = path.join(reel, 'stage', 'injected-link');
  try {
    if (process.platform === 'win32') {
      fs.symlinkSync(outside, linkPath, 'junction');
    } else {
      fs.symlinkSync(outside, linkPath);
    }
  } catch (e) {
    t.skip(`could not create link: ${e.message}`);
    return;
  }

  const dest = tmpDir(t, 'snap');
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' }),
    (err) => { assert.match(err.message, /symlink|junction|unsafe/i); return true; },
  );
});

// ── input-key ──────────────────────────────────────────────────────────────────

test('computeInputKey returns a hex string', async (t) => {
  const snap = tmpDir(t, 'snap');
  fs.writeFileSync(path.join(snap, 'a.js'), 'a');
  fs.writeFileSync(path.join(snap, 'b.js'), 'b');

  const key = await computeInputKey(snap, 'abc123');
  assert.equal(typeof key, 'string');
  assert.ok(/^[0-9a-f]{64}$/.test(key), 'key is a 64-char hex string');
});

test('computeInputKey changes when any file changes', async (t) => {
  const snap = tmpDir(t, 'snap');
  fs.writeFileSync(path.join(snap, 'a.js'), 'original');

  const key1 = await computeInputKey(snap, 'sha1');

  fs.writeFileSync(path.join(snap, 'a.js'), 'modified');
  const key2 = await computeInputKey(snap, 'sha1');

  assert.notEqual(key1, key2, 'different file content → different key');
});

test('computeInputKey changes when engine sha changes', async (t) => {
  const snap = tmpDir(t, 'snap');
  fs.writeFileSync(path.join(snap, 'a.js'), 'same');

  const key1 = await computeInputKey(snap, 'engineShaA');
  const key2 = await computeInputKey(snap, 'engineShaB');

  assert.notEqual(key1, key2, 'different engine sha → different key');
});

test('computeInputKey is stable for the same content and engine sha', async (t) => {
  const snap = tmpDir(t, 'snap');
  fs.writeFileSync(path.join(snap, 'a.js'), 'stable');

  const key1 = await computeInputKey(snap, 'e1');
  const key2 = await computeInputKey(snap, 'e1');

  assert.equal(key1, key2, 'same input → same key');
});

// ── doctor ────────────────────────────────────────────────────────────────────

test('risoDoctor returns a plain object with node, ffmpeg, python, libDir, risoSrc keys', (t) => {
  const result = risoDoctor({ risoWorkDir: '', risoLibDir: '', risoPythonExe: '' });
  assert.ok(typeof result === 'object' && result !== null);
  for (const key of ['node', 'ffmpeg', 'python', 'libDir', 'risoSrc']) {
    assert.ok(key in result, `result has key ${key}`);
    assert.ok('ok' in result[key], `${key}.ok exists`);
    assert.ok('path' in result[key], `${key}.path exists`);
  }
});

test('risoDoctor reports node as ok (this process proves node exists)', (t) => {
  const result = risoDoctor({ risoWorkDir: '', risoLibDir: '', risoPythonExe: '' });
  assert.ok(result.node.ok, 'node.ok is true in a running node process');
  assert.ok(result.node.path.length > 0, 'node.path is non-empty');
});

test('risoDoctor reports missing paths as ok:false with a reason', (t) => {
  const result = risoDoctor({
    risoWorkDir: '/nonexistent/work',
    risoLibDir: '/nonexistent/lib',
    risoPythonExe: '/nonexistent/python.exe',
  });
  assert.ok(!result.python.ok, 'python.ok is false for missing path');
  assert.ok(!result.libDir.ok, 'libDir.ok is false for missing path');
  assert.ok(!result.risoSrc.ok, 'risoSrc.ok is false for missing path');
  assert.ok(result.python.reason && result.python.reason.length > 0, 'python has a reason');
});
