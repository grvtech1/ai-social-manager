// TDD Fix 2: Path safety for POST /api/reels/render.
// Tests validateReelsPaths() before it is wired into the route.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-render-paths.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './helpers.js';

// ── helpers ────────────────────────────────────────────────────────────────────

/** Create a temp dir tree:  root/proj/assets/voice.wav  and  root/proj/spec.json */
function makeTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-'));
  const proj = path.join(root, 'my-reel');
  fs.mkdirSync(path.join(proj, 'assets'), { recursive: true });
  const voice = path.join(proj, 'assets', 'voice.wav');
  const spec  = path.join(proj, 'spec.json');
  fs.writeFileSync(voice, Buffer.alloc(44));
  fs.writeFileSync(spec, '{}');
  return { root, proj, voice, spec };
}

function imp() {
  return import('../src/web/reels-paths.js');
}

// ── tests ─────────────────────────────────────────────────────────────────────

test('validateReelsPaths: valid paths inside root → returns resolved absolute paths', async () => {
  const { validateReelsPaths } = await imp();
  const { root, proj, voice, spec } = makeTree();
  try {
    const result = validateReelsPaths(proj, voice, spec, root);
    // The result is a real path; a temp root can be a short 8.3 name (C:\Users\RUNNER~1\...), so compare real to real.
    const realRoot = process.platform === 'win32' ? fs.realpathSync.native(root) : fs.realpathSync(root);
    assert.ok(result.projectDir.startsWith(realRoot), 'projectDir must be resolved under root');
    assert.ok(result.voiceFile.startsWith(result.projectDir), 'voiceFile must be under projectDir');
    assert.ok(result.specFile.startsWith(result.projectDir), 'specFile must be under projectDir');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateReelsPaths: projectDir outside allowed root → AppError 400, no full path in message', async () => {
  const { validateReelsPaths } = await imp();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-root-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-out-'));
  const voice = path.join(outside, 'v.wav'); fs.writeFileSync(voice, Buffer.alloc(44));
  const spec  = path.join(outside, 's.json'); fs.writeFileSync(spec, '{}');
  try {
    assert.throws(
      () => validateReelsPaths(outside, voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`, 'must be a 400');
        assert.ok(!err.message.includes(outside), 'error must not echo the full path');
        assert.ok(!err.message.includes(root), 'error must not echo the root path');
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('validateReelsPaths: voiceFile outside projectDir → AppError 400', async () => {
  const { validateReelsPaths } = await imp();
  const { root, proj, spec } = makeTree();
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-elswhere-'));
  const outsideVoice = path.join(elsewhere, 'voice.wav');
  fs.writeFileSync(outsideVoice, Buffer.alloc(44));
  try {
    assert.throws(
      () => validateReelsPaths(proj, outsideVoice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        assert.ok(!err.message.includes(elsewhere), 'must not echo full path');
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(elsewhere, { recursive: true, force: true });
  }
});

test('validateReelsPaths: specFile outside projectDir → AppError 400', async () => {
  const { validateReelsPaths } = await imp();
  const { root, proj, voice } = makeTree();
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-spec-'));
  const outsideSpec = path.join(elsewhere, 'spec.json');
  fs.writeFileSync(outsideSpec, '{}');
  try {
    assert.throws(
      () => validateReelsPaths(proj, voice, outsideSpec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(elsewhere, { recursive: true, force: true });
  }
});

test('validateReelsPaths: path traversal (..) in projectDir → AppError 400', async () => {
  const { validateReelsPaths } = await imp();
  // Build a path string that uses .. to escape the root
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-trav-'));
  const sub = path.join(root, 'proj'); fs.mkdirSync(sub);
  const traversal = path.join(sub, '..', '..', os.tmpdir(), 'anything');
  const voice = path.join(sub, 'v.wav'); fs.writeFileSync(voice, Buffer.alloc(44));
  const spec  = path.join(sub, 's.json'); fs.writeFileSync(spec, '{}');
  try {
    // The traversal dir may or may not exist; realpathSync will reject it
    assert.throws(
      () => validateReelsPaths(traversal, voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateReelsPaths: non-existent projectDir → AppError 400', async () => {
  const { validateReelsPaths } = await imp();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-nonex-'));
  try {
    const missing = path.join(root, 'does-not-exist');
    const voice = path.join(root, 'v.wav'); fs.writeFileSync(voice, Buffer.alloc(44));
    const spec  = path.join(root, 's.json'); fs.writeFileSync(spec, '{}');
    assert.throws(
      () => validateReelsPaths(missing, voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        assert.ok(!err.message.includes(root), 'must not echo full path');
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateReelsPaths: voiceFile wrong extension (not .wav) → AppError 400', async () => {
  const { validateReelsPaths } = await imp();
  const { root, proj, spec } = makeTree();
  const mp3 = path.join(proj, 'voice.mp3');
  fs.writeFileSync(mp3, Buffer.alloc(44));
  try {
    assert.throws(
      () => validateReelsPaths(proj, mp3, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        assert.match(err.message, /\.wav/, 'error must mention .wav extension');
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateReelsPaths: specFile wrong extension (not .json) → AppError 400', async () => {
  const { validateReelsPaths } = await imp();
  const { root, proj, voice } = makeTree();
  const yaml = path.join(proj, 'spec.yaml');
  fs.writeFileSync(yaml, 'topic: test');
  try {
    assert.throws(
      () => validateReelsPaths(proj, voice, yaml, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        assert.match(err.message, /\.json/, 'error must mention .json extension');
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateReelsPaths: empty projectsRoot → AppError 400 (route disabled)', async () => {
  const { validateReelsPaths } = await imp();
  const { root, proj, voice, spec } = makeTree();
  try {
    assert.throws(
      () => validateReelsPaths(proj, voice, spec, ''),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        assert.ok(!err.message.includes(root), 'must not echo paths');
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ── L4: UNC / \\?\ paths rejected before realpath ────────────────────────────

test('L4: UNC path (\\\\server\\share) in projectDir → rejected before realpath', async () => {
  const { validateReelsPaths } = await imp();
  const { root, voice, spec } = makeTree();
  try {
    assert.throws(
      () => validateReelsPaths('\\\\server\\share\\proj', voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        return true;
      },
      'UNC path must be rejected'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('L4: \\\\?\\ extended path in projectDir → rejected before realpath', async () => {
  const { validateReelsPaths } = await imp();
  const { root, voice, spec } = makeTree();
  try {
    assert.throws(
      () => validateReelsPaths('\\\\?\\C:\\proj', voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        return true;
      },
      '\\\\?\\ extended path must be rejected'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ── D: mixed-slash UNC paths (path.win32.resolve catches them) ───────────────

test('D: mixed-slash UNC "\/srv/share" is rejected before realpath', async () => {
  const { validateReelsPaths } = await imp();
  const { root, voice, spec } = makeTree();
  try {
    assert.throws(
      () => validateReelsPaths('\\/srv/share/proj', voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        return true;
      },
      'mixed-slash UNC must be rejected'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('D: mixed-slash UNC "/\\\\srv\\\\share" is rejected before realpath', async () => {
  const { validateReelsPaths } = await imp();
  const { root, voice, spec } = makeTree();
  try {
    assert.throws(
      () => validateReelsPaths('/\\\\srv\\share', voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500, `expected 4xx, got ${err.status}`);
        return true;
      },
      'mixed-slash /\\\\ UNC must be rejected'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('L4: projectDir equal to root (not a strict child) → rejected', async () => {
  const { validateReelsPaths } = await imp();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-paths-strictchild-'));
  // Create voice.wav and spec.json directly inside root (same level as root itself)
  const voice = path.join(root, 'v.wav'); fs.writeFileSync(voice, Buffer.alloc(44));
  const spec  = path.join(root, 's.json'); fs.writeFileSync(spec, '{}');
  try {
    // root as projectDir means projectDir === root, not a child of it
    assert.throws(
      () => validateReelsPaths(root, voice, spec, root),
      (err) => {
        assert.ok(err.status >= 400 && err.status < 500,
          `expected 4xx for projectDir === root, got ${err.status}`);
        return true;
      },
      'projectDir must be a strict child of root, not root itself'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
