// freeze.test.mjs - the p0 interface freeze: every frozen name exists (see freeze-names.txt). Packages A, B and C may fill the bodies in, never rename or remove these.
import test from 'node:test';
import assert from 'node:assert/strict';

const GPU = { GPU_RULE: 'object', deriveChoice: 'function', GPU_FLAGS: 'object', resolveGpu: 'function', gpuIdentity: 'function', GPU_CHOICE_FILE: 'string' };
const FROZEN = {
  '../../src/reels/engine/lib/result.mjs': { CODES: 'object', EngineError: 'function', runMain: 'function', emitResult: 'function', parseResult: 'function' },
  '../../src/reels/engine/lib/fsx.mjs': { renameRetry: 'function', writeFileAtomic: 'function', sha256File: 'function', fsyncFile: 'function' },
  '../../src/reels/engine/lib/gpu.mjs': { ...GPU, resolveGpuInfo: 'function', checkRenderer: 'function' },
  '../../src/reels/engine/lib/session.mjs': { ...GPU, withSession: 'function' },
  '../../src/reels/engine/lib/browserflags.mjs': { BASE_FLAGS: 'object' },
  '../../src/reels/engine/lib/specpaths.mjs': { checkSpecPaths: 'function' },
  '../../src/reels/engine/lib/spec.mjs': { loadSpec: 'function' },
  '../../src/reels/engine/lib/windows.mjs': { commitWindow: 'function', failWindow: 'function', readWindow: 'function', writeWindow: 'function' },
  '../../src/reels/engine/lib/mouthfile.mjs': { ensureMouth: 'function' },
  '../../src/reels/engine/lib/paths.mjs': { SHARED_DIR: 'string', STATE_DIR: 'string', RUNNER_ID: 'string', GPU_VERDICT_FILE: 'string', PROFILE_ROOT: 'string', SYSTEM_DRIVE: 'string' },
};

for (const [mod, names] of Object.entries(FROZEN)) {
  test(`freeze: ${mod.replace('../', '')} exports ${Object.keys(names).join(', ')}`, async () => {
    const m = await import(mod);
    for (const [name, type] of Object.entries(names)) assert.equal(typeof m[name], type, `${mod} ${name}`);
  });
}

test('freeze: session.mjs re-exports the gpu.mjs bindings (same objects)', async () => {
  const [s, g] = await Promise.all([import('../../src/reels/engine/lib/session.mjs'), import('../../src/reels/engine/lib/gpu.mjs')]);
  for (const name of Object.keys(GPU)) assert.equal(s[name], g[name], name);
});
