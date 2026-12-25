// Phase 3A: engine pack import, verify, activate, pruning; lock; disk check; snapshot; input-key; doctor.
// Run: TEMP='C:\Users\Gaurav\Documents\ai-social-manager\.worktrees\suite-tmp' node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/riso-engine-packs.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { importPack, verifyPack, verifyPackStrict, copyVerifiedPackToDir, activatePack, getActivePack, pruneOldPacks, ENGINE_FILES, EXCLUDED, computePackSha } from '../src/riso/engine/pack.js';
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
  if (process.platform === 'win32') {
    fs.symlinkSync(targetDir, linkPath, 'junction');
  } else {
    fs.symlinkSync(targetDir, linkPath);
  }

  const dataRoot = tmpDir(t, 'data');
  await assert.rejects(() => importPack(src, dataRoot), (err) => {
    assert.match(err.message, /symlink|junction|unsafe/i);
    return true;
  });
});

test('importPack early-return: tampered manifest with traversal rel is refused (riso_pack_corrupt)', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');

  const pack = await importPack(src, dataRoot);

  // Tamper manifest to include a traversal rel — simulates an attacker who modified the pack on disk
  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));
  manifest.files[0] = { ...manifest.files[0], rel: '../../../evil.js' };
  fs.writeFileSync(path.join(pack.dir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // importPack early-return must detect the tampered manifest and refuse
  await assert.rejects(
    () => importPack(src, dataRoot),
    (err) => {
      assert.ok(err.code === 'riso_pack_corrupt' || err.code === 'riso_unsafe_path', `expected pack/unsafe code, got ${err.code}`);
      return true;
    },
  );
});

test('importPack gitRevision is null or a 40-char hex string (src path with shell injection chars)', async (t) => {
  // A srcDir whose path contains chars that would break a shell-interpolated execSync:
  // e.g. spaces + apostrophe: `git -C '/path/with space's'` would mis-parse.
  // With execFileSync (shell:false) the path is passed as an array element — no shell involved.
  const baseDir = tmpDir(t, 'inj');
  const injName = "src with spaces & 'quotes'";
  const injDir = path.join(baseDir, injName);
  fs.mkdirSync(injDir, { recursive: true });
  fakeSrcFull(injDir);
  const dataRoot = tmpDir(t, 'data');

  // Must complete without error
  const pack = await importPack(injDir, dataRoot);
  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));

  // gitRevision must be null (src is not a git repo) or a valid 40-char sha
  if (manifest.gitRevision !== null) {
    assert.match(manifest.gitRevision, /^[0-9a-f]{40}$/, 'gitRevision must be 40-char hex or null');
  }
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

test('ENGINE_FILES contains world.js (engine 7d6cb5e: scene.js imports it)', () => {
  assert.ok(ENGINE_FILES.includes('world.js'), 'world.js is in ENGINE_FILES');
});

test('ENGINE_FILES contains word-times.mjs (engine f875ec2: build-timeline.mjs imports it)', () => {
  assert.ok(ENGINE_FILES.includes('word-times.mjs'), 'word-times.mjs is in ENGINE_FILES');
});

test('ENGINE_FILES contains the format-engine runtime files (engine cf23394: scene.js imports shots.js; sync.mjs ships the beats)', () => {
  for (const name of ['shots.js', 'objects-format.js', 'objects-format-proof.js', 'objects-format-cta.js', 'objects-format-photo.js', 'objects-format-picture.js', 'card-layouts.js', 'format-card.js', 'beat-meta.js', 'card-events.js']) {
    assert.ok(ENGINE_FILES.includes(name), `${name} is in ENGINE_FILES`);
  }
});

test('ENGINE_FILES contains the card build (episode-from-card.mjs and what it imports), so the packed test/ folder can run', () => {
  for (const name of ['episode-from-card.mjs', 'format-card-check.mjs', 'card-v2.js', 'card-camera.js', 'card-camera-boxes.js', 'card-camera-framing.js', 'card-camera-gates.js', 'card-opening.js', 'card-pace.js', 'card-transitions.js', 'card-variety.js', 'card-layouts-check.js', 'card-event-gaps.mjs', 'layout-canvas.mjs', 'font-measure.js', 'font-advances.json', 'format-cards', 'tools']) {
    assert.ok(ENGINE_FILES.includes(name), `${name} is in ENGINE_FILES`);
  }
});

test('ENGINE_FILES contains the page looks (engine 864ddca), so the app can take that engine in', () => {
  for (const name of ['page-bake.js', 'page-beats.js', 'page-kit.js', 'page-paper.js', 'page-photos.js', 'page-props.js', 'objects-page-doc.js', 'objects-page-listing.js', 'objects-page-proof.js', 'objects-page-screen.js', 'card-camera-art.js', 'card-cta-word.js', 'card-holds.js', 'export-insert.mjs', 'examples']) {
    assert.ok(ENGINE_FILES.includes(name), `${name} is in ENGINE_FILES`);
  }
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
  // order = newest-first list of sha12s (as the DB would supply)
  const order = [...packs].reverse().map(p => p.sha12);
  await pruneOldPacks(dataRoot, { order });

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
  // M3: destDir must NOT exist — provide a path that does not exist yet
  const dest = path.join(tmpDir(t, 'base'), 'snap');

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
  const dest = path.join(tmpDir(t, 'base'), 'snap');

  await snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' });

  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'timeline.json')), 'timeline.json skipped');
  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'mouth.json')), 'mouth.json skipped');
  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'ENGINE.json')), 'ENGINE.json skipped');
  assert.ok(!fs.existsSync(path.join(dest, 'stage', 'rig')), 'rig/ skipped');
});

test('snapshotEpisode skips research files that do not match script_*', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = path.join(tmpDir(t, 'base'), 'snap');

  await snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' });

  assert.ok(!fs.existsSync(path.join(dest, 'research', 'other.md')), 'non-script research file skipped');
});

// acceptedVoiceDir validation tests (security: path traversal)
test('snapshotEpisode refuses "../x" as acceptedVoiceDir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = path.join(tmpDir(t, 'base'), 'snap');
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: '../x' }),
    (err) => { assert.equal(err.code, 'riso_unsafe_path'); return true; },
  );
});

test('snapshotEpisode refuses "vo_v1/../../x" as acceptedVoiceDir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = path.join(tmpDir(t, 'base'), 'snap');
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v1/../../x' }),
    (err) => { assert.equal(err.code, 'riso_unsafe_path'); return true; },
  );
});

test('snapshotEpisode refuses an absolute path as acceptedVoiceDir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = path.join(tmpDir(t, 'base'), 'snap');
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
  if (process.platform === 'win32') {
    fs.symlinkSync(outside, linkPath, 'junction');
  } else {
    fs.symlinkSync(outside, linkPath);
  }

  const dest = tmpDir(t, 'snap');
  // With M3 fix destDir must NOT exist — tmpDir creates it, so use a fresh path instead
  fs.rmSync(dest, { recursive: true, force: true });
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

// ── verifyPackStrict (H1) ─────────────────────────────────────────────────────

test('verifyPackStrict rejects empty files array', async (t) => {
  const dir = tmpDir(t, 'packbase');
  const fakeDir = path.join(dir, 'aaaaaaaaaaaa');
  fs.mkdirSync(fakeDir);
  fs.writeFileSync(path.join(fakeDir, 'manifest.json'), JSON.stringify({ sha12: 'aaaaaaaaaaaa', createdAt: '2020', files: [] }));
  await assert.rejects(
    () => verifyPackStrict(fakeDir),
    (err) => { assert.equal(err.code, 'riso_pack_corrupt'); return true; },
  );
});

test('verifyPackStrict rejects extra planted files in pack dir', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const pack = await importPack(src, dataRoot);
  // Plant extra files not in the manifest
  fs.writeFileSync(path.join(pack.dir, 'json.py'), 'planted');
  fs.writeFileSync(path.join(pack.dir, 'sitecustomize.py'), 'planted');
  await assert.rejects(
    () => verifyPackStrict(pack.dir),
    (err) => { assert.equal(err.code, 'riso_pack_corrupt'); return true; },
  );
});

test('verifyPackStrict rejects traversal rel path in manifest', async (t) => {
  const dir = tmpDir(t, 'packbase');
  const sha12 = 'bbbbbbbbbbbb';
  const fakeDir = path.join(dir, sha12);
  fs.mkdirSync(fakeDir, { recursive: true });
  fs.writeFileSync(path.join(fakeDir, 'manifest.json'), JSON.stringify({
    sha12,
    createdAt: '2020',
    files: [{ rel: '../../../secret.txt', sha256: 'a'.repeat(64) }],
  }));
  await assert.rejects(
    () => verifyPackStrict(fakeDir),
    (err) => { assert.equal(err.code, 'riso_pack_corrupt'); return true; },
  );
});

test('verifyPackStrict rejects a symlink (junction) inside the pack dir', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const pack = await importPack(src, dataRoot);
  // Plant a junction inside the pack dir
  const outside = tmpDir(t, 'out');
  const junctionPath = path.join(pack.dir, 'injected-junction');
  fs.symlinkSync(outside, junctionPath, 'junction');
  await assert.rejects(
    () => verifyPackStrict(pack.dir),
    (err) => { assert.equal(err.code, 'riso_pack_corrupt'); return true; },
  );
});

test('verifyPackStrict passes for a fresh valid pack', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const pack = await importPack(src, dataRoot);
  const result = await verifyPackStrict(pack.dir);
  assert.ok(result.ok);
  assert.equal(result.sha12, pack.sha12);
});

test('importPack early-return: tampered existing pack is refused with riso_pack_corrupt', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const pack = await importPack(src, dataRoot);
  // Tamper a file in the existing pack
  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));
  fs.writeFileSync(path.join(pack.dir, manifest.files[0].rel), 'TAMPERED!');
  await assert.rejects(
    () => importPack(src, dataRoot),
    (err) => { assert.equal(err.code, 'riso_pack_corrupt'); return true; },
  );
});

// ── activatePack / getActivePack (M1) ─────────────────────────────────────────

test('activatePack refuses traversal sha12', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  await assert.rejects(
    () => activatePack(dataRoot, '..\\..\\..\\evil'),
    (err) => { assert.equal(err.code, 'riso_unsafe_path'); return true; },
  );
});

test('activatePack refuses non-hex sha12', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  await assert.rejects(
    () => activatePack(dataRoot, 'not-a-sha12!'),
    (err) => { assert.equal(err.code, 'riso_unsafe_path'); return true; },
  );
});

test('getActivePack returns null for malformed active.json', (t) => {
  const dataRoot = tmpDir(t, 'data');
  fs.mkdirSync(path.join(dataRoot, 'riso-engine'), { recursive: true });
  fs.writeFileSync(path.join(dataRoot, 'riso-engine', 'active.json'), '{not valid json}');
  assert.equal(getActivePack(dataRoot), null);
});

test('getActivePack returns null when active.json has invalid sha12', (t) => {
  const dataRoot = tmpDir(t, 'data');
  fs.mkdirSync(path.join(dataRoot, 'riso-engine'), { recursive: true });
  fs.writeFileSync(path.join(dataRoot, 'riso-engine', 'active.json'), JSON.stringify({ sha12: '../../../evil', activatedAt: '2020' }));
  assert.equal(getActivePack(dataRoot), null);
});

// ── importPack (M2) ───────────────────────────────────────────────────────────

test('importPack refuses a junction at riso-engine dir', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  // Plant a junction at dataRoot/riso-engine before importPack runs
  const redirect = tmpDir(t, 'redir');
  fs.symlinkSync(redirect, path.join(dataRoot, 'riso-engine'), 'junction');
  await assert.rejects(
    () => importPack(src, dataRoot),
    (err) => { assert.match(err.message, /symlink|junction|unsafe/i); return true; },
  );
  // redirect dir must be empty (nothing written through the junction)
  assert.deepEqual(fs.readdirSync(redirect).filter(n => !n.startsWith('.')), []);
});

test('importPack with planted subdir junction in existing pack dir refuses and writes nothing outside', async (t) => {
  const src = tmpDir(t, 'src');
  // Minimal source matching ENGINE_FILES (render.mjs + fonts/a.ttf)
  fs.writeFileSync(path.join(src, 'render.mjs'), '//r');
  fs.mkdirSync(path.join(src, 'fonts'), { recursive: true });
  fs.writeFileSync(path.join(src, 'fonts', 'a.ttf'), 'FONTDATA');
  const dataRoot = tmpDir(t, 'data');
  // Pre-compute what sha12 this source would get
  const crypto = await import('node:crypto');
  const sha = (b) => crypto.default.createHash('sha256').update(b).digest('hex');
  const sha12 = computePackSha([
    { rel: 'fonts/a.ttf', sha256: sha(Buffer.from('FONTDATA')) },
    { rel: 'render.mjs', sha256: sha(Buffer.from('//r')) },
  ]).slice(0, 12);
  // Create the pack dir with a junction at fonts/ pointing outside
  const packDir = path.join(dataRoot, 'riso-engine', sha12);
  fs.mkdirSync(packDir, { recursive: true });
  const outside = tmpDir(t, 'outside');
  fs.symlinkSync(outside, path.join(packDir, 'fonts'), 'junction');
  // importPack should detect the junction and refuse (riso_pack_corrupt or riso_unsafe_path)
  await assert.rejects(
    () => importPack(src, dataRoot),
    (err) => { assert.ok(err.code === 'riso_pack_corrupt' || err.code === 'riso_unsafe_path'); return true; },
  );
  // outside dir must be empty
  assert.deepEqual(fs.readdirSync(outside), []);
});

// ── snapshotEpisode (M3) ──────────────────────────────────────────────────────

test('snapshotEpisode refuses destDir that already exists', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = tmpDir(t, 'snap'); // already created by tmpDir
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' }),
    (err) => { assert.ok(err.code === 'riso_unsafe_path' || err.message.match(/exist/i)); return true; },
  );
});

test('snapshotEpisode refuses destDir inside reelDir', async (t) => {
  const reel = fakeReel(tmpDir(t, 'reel'));
  const dest = path.join(reel, 'stage', 'snap');
  await assert.rejects(
    () => snapshotEpisode(reel, dest, { acceptedVoiceDir: 'vo_v2' }),
    (err) => { assert.ok(err.code === 'riso_unsafe_path' || err.message.match(/inside|unsafe|overlap/i)); return true; },
  );
});

test('snapshotEpisode refuses reelDir inside destDir', async (t) => {
  const baseDir = tmpDir(t, 'base');
  const dest = path.join(baseDir, 'dest'); // dest is parent of reel
  const reel = fakeReel(path.join(baseDir, 'dest', 'reel'));
  fs.mkdirSync(reel, { recursive: true });
  // Now reel is INSIDE dest — but dest doesn't exist yet. We need reel to exist
  // while dest is not created yet. Actually dest must NOT exist for snapshotEpisode.
  // So the test is: dest = baseDir (exists), reel = baseDir/reel (inside dest)
  const reel2 = fakeReel(path.join(tmpDir(t, 'outer'), 'snap', 'reel'));
  fs.mkdirSync(reel2, { recursive: true });
  const dest2 = path.join(tmpDir(t, 'outer'), 'snap'); // reel is inside dest2
  // dest2 doesn't exist yet (it's a subpath), and reel2 is inside dest2
  // Actually let me use a simpler setup
  const outer = tmpDir(t, 'outer');
  const destPath = path.join(outer, 'snap'); // does not exist yet
  const reelPath = fakeReel(path.join(outer, 'snap', 'reel')); // inside destPath
  fs.mkdirSync(reelPath, { recursive: true });
  await assert.rejects(
    () => snapshotEpisode(reelPath, destPath, { acceptedVoiceDir: 'vo_v2' }),
    (err) => { assert.ok(err.code === 'riso_unsafe_path' || err.message.match(/inside|unsafe|overlap/i)); return true; },
  );
});

// ── pruneOldPacks (M4) ────────────────────────────────────────────────────────

test('pruneOldPacks skips non-hex-named directories (never deletes my-notes)', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const engineDir = path.join(dataRoot, 'riso-engine');
  fs.mkdirSync(engineDir, { recursive: true });
  // A folder with a non-hex name and a manifest that claims sha12='zzz'
  const notesDir = path.join(engineDir, 'my-notes');
  fs.mkdirSync(notesDir);
  fs.writeFileSync(path.join(notesDir, 'manifest.json'), JSON.stringify({ sha12: 'zzz', createdAt: '1999' }));
  fs.writeFileSync(path.join(notesDir, 'keep.txt'), 'x');
  // Add 4 real packs to trigger pruning
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  for (let i = 0; i < 4; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// v${i}`);
    await importPack(src, dataRoot);
  }
  await pruneOldPacks(dataRoot);
  assert.ok(fs.existsSync(notesDir), 'non-hex dir was not deleted');
  assert.ok(fs.existsSync(path.join(notesDir, 'keep.txt')), 'contents intact');
});

test('pruneOldPacks skips a junction with a hex12 name (target contents intact)', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  for (let i = 0; i < 4; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// v${i}`);
    await importPack(src, dataRoot);
  }
  const engineDir = path.join(dataRoot, 'riso-engine');
  // Plant a junction with a hex12 name pointing to outside dir with manifest
  const victim = tmpDir(t, 'victim');
  fs.writeFileSync(path.join(victim, 'manifest.json'), JSON.stringify({ sha12: 'cccccccccccc', createdAt: '1990' }));
  fs.writeFileSync(path.join(victim, 'precious.txt'), 'do not delete');
  const junctionPath = path.join(engineDir, 'cccccccccccc');
  fs.symlinkSync(victim, junctionPath, 'junction');
  await pruneOldPacks(dataRoot);
  // victim dir contents must be intact (pruneOldPacks must not follow the junction)
  assert.ok(fs.existsSync(path.join(victim, 'precious.txt')), 'victim contents intact');
});

test('pruneOldPacks handles a broken junction without throwing', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  for (let i = 0; i < 4; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// v${i}`);
    await importPack(src, dataRoot);
  }
  const engineDir = path.join(dataRoot, 'riso-engine');
  // Create a junction pointing to a dir that is then deleted (broken junction)
  const victim = tmpDir(t, 'v2');
  const j = path.join(engineDir, 'dddddddddddd');
  fs.symlinkSync(victim, j, 'junction');
  fs.rmSync(victim, { recursive: true });
  await assert.doesNotReject(() => pruneOldPacks(dataRoot));
});

test('pruneOldPacks: fake future createdAt does not evict real packs', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  // Import 3 real packs (these should survive)
  const realPacks = [];
  for (let i = 0; i < 3; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// v${i}`);
    realPacks.push(await importPack(src, dataRoot));
  }
  // Plant a CORRECTLY self-consistent fake: sha12 = computePackSha(files).slice(0,12)
  // This is what a real attacker does — the old 'eeeeeeeeeeee' test was too weak.
  const engineDir = path.join(dataRoot, 'riso-engine');
  const fakeFiles = [{ rel: 'x.js', sha256: 'a'.repeat(64) }];
  const fakeSha12 = computePackSha(fakeFiles).slice(0, 12);
  const fakeDir = path.join(engineDir, fakeSha12);
  fs.mkdirSync(fakeDir, { recursive: true });
  fs.writeFileSync(path.join(fakeDir, 'manifest.json'), JSON.stringify({
    sha12: fakeSha12,
    createdAt: '9999-01-01T00:00:00.000Z',
    files: fakeFiles,
  }));
  await activatePack(dataRoot, realPacks[2].sha12);
  // Without order param → prune nothing
  await pruneOldPacks(dataRoot);
  // All 3 real packs must still exist
  for (const p of realPacks) {
    assert.ok(fs.existsSync(p.dir), `real pack ${p.sha12} should still exist`);
  }
});

test('pruneOldPacks accepts inUse Set — never deletes a pack in inUse', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const packs = [];
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// v${i}`);
    packs.push(await importPack(src, dataRoot));
  }
  await activatePack(dataRoot, packs[4].sha12);
  // packs[0] is oldest but mark it inUse (e.g., running render)
  await pruneOldPacks(dataRoot, { inUse: new Set([packs[0].sha12]) });
  assert.ok(fs.existsSync(packs[0].dir), 'inUse pack not deleted');
});

// ── lock (L1 / L3) ────────────────────────────────────────────────────────────

test('acquireRenderLock takeover race: exactly one of two takers wins', (t) => {
  const dir = tmpDir(t, 'lock');
  const lockFile = path.join(dir, 'render.lock');
  fs.mkdirSync(dir, { recursive: true });
  // Stale lock (dead pid)
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 999_999_999, jobId: 'old', at: new Date().toISOString() }));
  let wins = 0, failures = 0;
  const releases = [];
  for (let i = 0; i < 2; i++) {
    try {
      const r = acquireRenderLock(dir, { jobId: `taker${i}` });
      wins++;
      releases.push(r);
    } catch (err) {
      if (err instanceof LockHeldError) failures++;
      else throw err;
    }
  }
  for (const r of releases) r();
  assert.equal(wins, 1, 'exactly one taker wins');
  assert.equal(failures, 1, 'other taker sees LockHeldError');
});

test('acquireRenderLock release when not ours is a no-op', (t) => {
  const dir = tmpDir(t, 'lock');
  const lockFile = path.join(dir, 'render.lock');
  fs.mkdirSync(dir, { recursive: true });
  const release1 = acquireRenderLock(dir, { jobId: 'j1' });
  // Manually remove the lock and re-acquire with a different jobId
  fs.rmSync(lockFile, { force: true });
  const release2 = acquireRenderLock(dir, { jobId: 'j2' });
  // release1 no longer owns the file — must be a no-op
  release1();
  assert.ok(fs.existsSync(lockFile), 'j2 lock survives stale release1()');
  const data = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  assert.equal(data.jobId, 'j2');
  release2();
});

test('LockHeldError sanitizes injected jobId markup in message', (t) => {
  const dir = tmpDir(t, 'lock');
  const lockFile = path.join(dir, 'render.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lockFile, JSON.stringify({
    pid: process.pid,
    jobId: '<img src=x onerror=alert(1)>',
    at: '<b>',
  }));
  assert.throws(
    () => acquireRenderLock(dir, { jobId: 'j' }),
    (err) => {
      assert.ok(err instanceof LockHeldError);
      assert.ok(!err.message.includes('<img'), 'raw HTML not in message');
      return true;
    },
  );
});

test('acquireRenderLock: string pid in lock file is treated as dead', (t) => {
  const dir = tmpDir(t, 'lock');
  const lockFile = path.join(dir, 'render.lock');
  fs.mkdirSync(dir, { recursive: true });
  // Write lock with string pid (not integer)
  fs.writeFileSync(lockFile, JSON.stringify({ pid: String(process.pid), jobId: 'cli', at: new Date().toISOString() }));
  // A string pid fails pidAlive's integer check → stale takeover
  const release = acquireRenderLock(dir, { jobId: 'j' });
  const data = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  assert.equal(data.jobId, 'j', 'lock taken over (string pid treated as dead)');
  release();
});

// ── disk (L6) ─────────────────────────────────────────────────────────────────

test('checkRisoDisk rejects non-integer minFreeDiskMB', (t) => {
  assert.throws(
    () => checkRisoDisk('/fake', { minFreeDiskMB: 'abc', freeMBOf: () => 2000 }),
    (err) => { assert.ok(err.message.match(/integer|number|invalid/i)); return true; },
  );
});

test('checkRisoDisk rejects float minFreeDiskMB', (t) => {
  assert.throws(
    () => checkRisoDisk('/fake', { minFreeDiskMB: 1.5, freeMBOf: () => 2000 }),
    (err) => { assert.ok(err.message.match(/integer|number|invalid/i)); return true; },
  );
});

// ── input-key (L5) ────────────────────────────────────────────────────────────

test('computeInputKey throws when snapshotDir does not exist', async (t) => {
  await assert.rejects(
    () => computeInputKey('/nonexistent/snap/dir', 'sha12'),
    (err) => { assert.ok(err.message || err.code); return true; },
  );
});

test('computeInputKey throws when a junction is inside the snapshot', async (t) => {
  const snap = tmpDir(t, 'snap');
  fs.writeFileSync(path.join(snap, 'a.js'), 'x');
  const outside = tmpDir(t, 'out');
  fs.symlinkSync(outside, path.join(snap, 'injected'), 'junction');
  await assert.rejects(
    () => computeInputKey(snap, 'sha12'),
    (err) => { assert.ok(err.message.match(/symlink|junction|link|unsafe/i) || err.code); return true; },
  );
});
// ── Round 4 security tests ────────────────────────────────────────────────────

// MEDIUM: copyVerifiedPackToDir TOCTOU — file tampered between verify and copy
test('copyVerifiedPackToDir: TOCTOU — planted file after verify is not in copy', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const p = await importPack(src, dataRoot);
  const destDir = path.join(tmpDir(t, 'base'), 'job');
  // Tamper AFTER verifyPackStrict returns: hook mkdirSync which fires in that window
  const origMkdir = fs.mkdirSync;
  let fired = false;
  fs.mkdirSync = function (dirPath, ...args) {
    if (!fired && typeof dirPath === 'string' && path.resolve(dirPath) === path.resolve(destDir)) {
      fired = true;
      fs.writeFileSync(path.join(p.dir, 'sitecustomize.py'), 'EVIL');
      fs.writeFileSync(path.join(p.dir, 'render.mjs'), 'EVIL_CONTENT');
    }
    return origMkdir.call(fs, dirPath, ...args);
  };
  try {
    let err = null;
    try { await copyVerifiedPackToDir(p.dir, destDir); } catch (e) { err = e; }
    if (err) {
      assert.ok(
        err.code === 'riso_pack_corrupt' || err.code === 'riso_unsafe_path',
        `expected riso_pack_corrupt, got ${err.code}: ${err.message}`,
      );
    } else {
      assert.ok(
        !fs.existsSync(path.join(destDir, 'sitecustomize.py')),
        'planted sitecustomize.py must not be in the verified copy',
      );
      assert.notEqual(
        fs.readFileSync(path.join(destDir, 'render.mjs'), 'utf8'),
        'EVIL_CONTENT',
        'tampered render.mjs content must not be in the verified copy',
      );
    }
  } finally {
    fs.mkdirSync = origMkdir;
    try { fs.unlinkSync(path.join(p.dir, 'sitecustomize.py')); } catch { /* ignore */ }
  }
});

// LOW: sha12 type confusion — array bypasses HEX12_RE
test('activatePack: array type confusion is refused', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const p = await importPack(src, dataRoot);
  await assert.rejects(
    () => activatePack(dataRoot, [p.sha12]),
    (err) => {
      assert.ok(err.code === 'riso_unsafe_path' || err.message.match(/hex|string|invalid/i));
      return true;
    },
  );
});

test('getActivePack: array in active.json returns null', (t) => {
  const dataRoot = tmpDir(t, 'data');
  const engineDir = path.join(dataRoot, 'riso-engine');
  fs.mkdirSync(engineDir, { recursive: true });
  fs.writeFileSync(path.join(engineDir, 'active.json'), JSON.stringify({ sha12: ['4a21f8a385e1'] }));
  assert.equal(getActivePack(dataRoot), null, 'array sha12 in active.json must return null');
});

test('verifyPackStrict: array expectedSha12 is refused', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const dataRoot = tmpDir(t, 'data');
  const p = await importPack(src, dataRoot);
  await assert.rejects(
    () => verifyPackStrict(p.dir, [p.sha12]),
    (err) => {
      assert.ok(err.code === 'riso_pack_corrupt' || err.message.match(/hex|string|invalid/i));
      return true;
    },
  );
});

// LOW: snapshot ..snap inside reel is refused (prefix-bypass edge case)
test('snapshot: destDir named ..snap inside reel is refused', async (t) => {
  const reel = tmpDir(t, 'reel');
  fs.mkdirSync(path.join(reel, 'stage'));
  fs.writeFileSync(path.join(reel, 'stage', 'e.js'), 'x');
  await assert.rejects(
    () => snapshotEpisode(reel, path.join(reel, '..snap'), {}),
    (err) => {
      assert.ok(err.code === 'riso_unsafe_path' || err.message.match(/inside|reel/i));
      return true;
    },
    'destDir named ..snap (inside reel) must be refused',
  );
});

// LOW: snapshot destDir parent is a junction
test('snapshot: destDir parent is a junction is refused', async (t) => {
  const reel = tmpDir(t, 'reel');
  fs.mkdirSync(path.join(reel, 'stage'));
  fs.writeFileSync(path.join(reel, 'stage', 'e.js'), 'x');
  const realTarget = tmpDir(t, 'jtarget');
  const jlinkDir = path.join(tmpDir(t, 'base'), 'jparent');
  fs.symlinkSync(realTarget, jlinkDir, 'junction');
  await assert.rejects(
    () => snapshotEpisode(reel, path.join(jlinkDir, 'snap'), {}),
    (err) => {
      assert.ok(err.code === 'riso_unsafe_path' || err.message.match(/junction|symlink|parent/i));
      return true;
    },
    'destDir under a junction parent must be refused',
  );
});

// LOW: snapshot ABA swap — fd-based copy detects swap between lstat and open
test('snapshot: ABA swap between lstat and open is detected', async (t) => {
  const reel = tmpDir(t, 'reel');
  fs.mkdirSync(path.join(reel, 'stage'));
  fs.writeFileSync(path.join(reel, 'stage', 'e.js'), 'GOOD_CONTENT_XYZ');
  const otherDir = tmpDir(t, 'other');
  const secretFile = path.join(otherDir, 'secret.txt');
  fs.writeFileSync(secretFile, 'SECRET_EVIL_HIJACK');
  const destDir = path.join(tmpDir(t, 'base'), 'snap');
  // Inject ABA *between* lstatBefore capture and openSync — the real TOCTOU window.
  // Using openSync intercept (not lstatSync) ensures lstatBefore sees the original file
  // while openSync gets the swapped file, which is what fstat-vs-lstat should detect.
  const origOpen = fs.openSync;
  let injected = false;
  fs.openSync = function (p, ...args) {
    if (!injected && typeof p === 'string' && p.endsWith('e.js')) {
      injected = true;
      try {
        const target = String(p);
        fs.renameSync(target, target + '.aba-bak');
        fs.copyFileSync(secretFile, target);
      } catch { /* ignore if race */ }
    }
    return origOpen.call(fs, p, ...args);
  };
  try {
    let err = null;
    try { await snapshotEpisode(reel, destDir, {}); } catch (e) { err = e; }
    if (err) {
      assert.ok(err.code === 'riso_unsafe_path', `expected riso_unsafe_path, got ${err.code}: ${err.message}`);
    } else {
      const copied = fs.readFileSync(path.join(destDir, 'stage', 'e.js'), 'utf8');
      assert.notEqual(copied, 'SECRET_EVIL_HIJACK', 'ABA swap must not result in secret content in snapshot');
    }
  } finally {
    fs.openSync = origOpen;
    const bakPath = path.join(reel, 'stage', 'e.js.aba-bak');
    if (fs.existsSync(bakPath)) try { fs.renameSync(bakPath, path.join(reel, 'stage', 'e.js')); } catch { /* ignore */ }
  }
});

// LOW: pruneOldPacks: self-consistent fakes with future createdAt must not evict real packs
test('pruneOldPacks: self-consistent fake packs with future createdAt do not evict real packs', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const realPacks = [];
  for (let i = 0; i < 3; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// v${i}`);
    realPacks.push(await importPack(src, dataRoot));
  }
  const engineDir = path.join(dataRoot, 'riso-engine');
  for (let k = 0; k < 3; k++) {
    const fakeFiles = [{ rel: `x${k}.js`, sha256: 'a'.repeat(64) }];
    const s12 = computePackSha(fakeFiles).slice(0, 12);
    const fakeDir = path.join(engineDir, s12);
    fs.mkdirSync(fakeDir, { recursive: true });
    fs.writeFileSync(path.join(fakeDir, 'manifest.json'), JSON.stringify({
      sha12: s12, createdAt: '9999-01-01T00:00:00.000Z', files: fakeFiles,
    }));
  }
  await pruneOldPacks(dataRoot); // no order param → must prune nothing
  for (const p of realPacks) {
    assert.ok(fs.existsSync(p.dir), `real pack ${p.sha12} evicted by self-consistent fake — must not happen`);
  }
});

// LOW: pruneOldPacks with order param: keeps newest 3 by order and deletes older
test('pruneOldPacks with order param: keeps newest 3 by order, deletes older', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  const packs = [];
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(path.join(src, 'helpers.js'), `// v${i}`);
    packs.push(await importPack(src, dataRoot));
  }
  await activatePack(dataRoot, packs[4].sha12);
  // order: newest first
  const order = [...packs].reverse().map((p) => p.sha12);
  await pruneOldPacks(dataRoot, { order });
  assert.ok(!fs.existsSync(packs[0].dir), 'oldest pack deleted');
  assert.ok(!fs.existsSync(packs[1].dir), 'second oldest deleted');
  assert.ok(fs.existsSync(packs[2].dir), 'third newest kept');
  assert.ok(fs.existsSync(packs[3].dir), 'second newest kept');
  assert.ok(fs.existsSync(packs[4].dir), 'newest (active) kept');
});

// LOW: lock: empty reread after rename treated as held, not stale
test('lock: unreadable reread after rename is treated as held', (t) => {
  const dir = tmpDir(t, 'lock');
  const lockFile = path.join(dir, 'render.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 999_999_999, jobId: 'old', at: new Date().toISOString() }));
  let calls = 0;
  assert.throws(
    () => acquireRenderLock(dir, { jobId: 'B' }, {
      alive: (pid) => {
        calls++;
        if (pid === 999_999_999 && calls === 1) {
          fs.writeFileSync(lockFile, ''); // simulate A writing empty lock mid-write
        }
        return false;
      },
    }),
    (err) => {
      assert.ok(err instanceof LockHeldError, `expected LockHeldError, got ${err.constructor.name}: ${err.message}`);
      return true;
    },
    'empty reread must be treated as held, not stale',
  );
});

// LOW: lock: put-back after alive=true does not clobber C's fresh lock
test('lock: put-back after alive=true does not clobber third taker', (t) => {
  const dir = tmpDir(t, 'lock');
  const lockFile = path.join(dir, 'render.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lockFile, JSON.stringify({ pid: 999_999_999, jobId: 'old', at: new Date().toISOString() }));
  let calls = 0;
  assert.throws(
    () => acquireRenderLock(dir, { jobId: 'B' }, {
      alive: (pid) => {
        calls++;
        if (calls === 1) {
          // B reads old lock (stale); A writes new lock to file
          fs.writeFileSync(lockFile, JSON.stringify({ pid: 111, jobId: 'A', at: new Date().toISOString() }));
          return false;
        }
        if (pid === 111) {
          // After rename: reread has A (pid=111) alive=true; C now takes the file
          fs.writeFileSync(lockFile, JSON.stringify({ pid: 222, jobId: 'C', at: new Date().toISOString() }));
          return true;
        }
        return false;
      },
    }),
    (err) => {
      assert.ok(err instanceof LockHeldError, `expected LockHeldError, got ${err.constructor.name}`);
      // C's lock must still be there (not overwritten by put-back)
      const content = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      assert.equal(content.jobId, 'C', 'C lock must not be clobbered by put-back');
      return true;
    },
    'put-back must not clobber C',
  );
});

// LOW: L2 — boundaryError must not expose abs path in .cause
test('L2: boundaryError does not expose absolute path in .cause', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  // Trigger a raw fs error by using a path that contains a file as a directory component
  const aFile = path.join(tmpDir(t, 'x'), 'afile.txt');
  fs.writeFileSync(aFile, 'x');
  let err;
  try { await importPack(src, path.join(aFile, 'sub')); } catch (e) { err = e; }
  assert.ok(err, 'should throw');
  if (err.cause) {
    const causeMsg = String(err.cause.message || '');
    assert.ok(!causeMsg.includes(':\\') && !causeMsg.includes('/Users/'),
      `cause.message must not leak absolute path: ${causeMsg}`);
  }
});

// LOW: L2 — activatePack error message must not echo untrusted input
test('L2: activatePack error message does not echo untrusted input', async (t) => {
  const dataRoot = tmpDir(t, 'data');
  const payload = '<script>alert(1)</script>';
  let err;
  try { await activatePack(dataRoot, payload); } catch (e) { err = e; }
  assert.ok(err, 'should throw');
  assert.ok(!err.message.includes(payload), `error message must not echo input: ${err.message}`);
});

// ── round 4: a new engine file must stop the import, never make a pack without it ──────────────
test('importPack refuses an engine top-level entry it does not know (new engine file)', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  fs.writeFileSync(path.join(src, 'brand-new-module.js'), '// a file a newer engine added');
  const dataRoot = tmpDir(t, 'data');
  await assert.rejects(() => importPack(src, dataRoot), (err) => {
    assert.match(err.message, /brand-new-module\.js/);
    return true;
  });
  assert.ok(!fs.existsSync(path.join(dataRoot, 'riso-engine')) || fs.readdirSync(path.join(dataRoot, 'riso-engine')).filter((n) => /^[0-9a-f]{12}$/.test(n)).length === 0, 'no pack was written');
});

test('importPack ignores tool caches at the engine top level', async (t) => {
  const src = tmpDir(t, 'src');
  fakeSrcFull(src);
  fs.mkdirSync(path.join(src, '.pytest_cache'), { recursive: true });
  fs.writeFileSync(path.join(src, '.pytest_cache', 'README.md'), 'cache');
  const pack = await importPack(src, tmpDir(t, 'data'));
  const manifest = JSON.parse(fs.readFileSync(path.join(pack.dir, 'manifest.json'), 'utf8'));
  assert.ok(!manifest.files.some((f) => f.rel.startsWith('.pytest_cache')), 'cache not packed');
});

test('ENGINE_FILES lists the v3 engine modules sync.mjs needs', () => {
  for (const f of ['transitions.js', 'vfx-v3.js']) assert.ok(ENGINE_FILES.includes(f), `${f} missing from ENGINE_FILES`);
});
