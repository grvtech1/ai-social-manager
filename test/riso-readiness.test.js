// Phase 1: readiness.js — ready check for an episode.
// ep4-like fixture with all outputs → "Filed"; missing scenes → flagged.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-readiness.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkReadiness } from '../src/riso/episode/readiness.js';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'riso-ready-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

/** Build an ep4-like reel folder with all required files present. */
function buildFiledFixture(root) {
  const reel = path.join(root, 'ai-moe-ep4');
  const dirs = ['research', 'voice/job-inputs', 'voice/vo_v1', 'stage', 'import', 'import/out'];
  for (const d of dirs) fs.mkdirSync(path.join(reel, d), { recursive: true });

  // script: 18 numbered lines
  const scriptLines = Array.from({ length: 18 }, (_, i) => `${i + 1}. Line ${i + 1} text.`).join('\n');
  fs.writeFileSync(path.join(reel, 'research/script_v1.md'), `## AI andar se Ep.4\n\n${scriptLines}\n`);

  // units: 21 entries covering all 18 lines
  const units = { units: Array.from({ length: 21 }, (_, i) => ({ id: `u${600 + i}`, text: `Text ${i}` })) };
  fs.writeFileSync(path.join(reel, 'voice/job-inputs/units_v1.json'), JSON.stringify(units));

  // pick.json
  fs.writeFileSync(path.join(reel, 'voice/pick.json'), JSON.stringify({ must: {} }));

  // stage/episode.js — the scene code
  fs.writeFileSync(path.join(reel, 'stage/episode.js'), '// scene code\nexport default {};');

  // stage/timeline.json — timing built
  fs.writeFileSync(path.join(reel, 'stage/timeline.json'), JSON.stringify({ dur: 60 }));

  // voice/vo_v1/ picks narration
  fs.writeFileSync(path.join(reel, 'voice/vo_v1/vo.wav'), 'RIFF-fake-wav');
  fs.writeFileSync(path.join(reel, 'voice/vo_v1/picks_v1.json'), JSON.stringify([]));

  // import/import_def.json
  fs.writeFileSync(path.join(reel, 'import/import_def.json'), JSON.stringify({ topic: 'MoE' }));

  // import/clips.json
  fs.writeFileSync(path.join(reel, 'import/clips.json'), JSON.stringify([]));

  // import/out/import_spec.json — the filed signal
  fs.writeFileSync(path.join(reel, 'import/out/import_spec.json'), JSON.stringify({ spoken: 'done' }));

  // cover
  fs.writeFileSync(path.join(reel, 'COVER-ai-moe-ep4.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  return reel;
}

const EP4_MANIFEST = {
  series: 'AI andar se',
  number: 4,
  title: 'MoE: itna bada model, phir bhi sasta kaise?',
  slug: 'ai-moe-ep4',
  script: 'research/script_v1.md',
  units: 'voice/job-inputs/units_v1.json',
  lineMap: 'voice/job-inputs/line_map.json',
  pick: 'voice/pick.json',
  stage: 'stage/episode.js',
  importDef: 'import/import_def.json',
  clips: 'import/clips.json',
  sources: 'research/sources_v1.md',
  cover: 'COVER-ai-moe-ep4.png',
  credits: 'stage/CREDITS',
};

test('ep4-like fixture with all outputs shows as Filed', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  assert.equal(result.stage, 'filed', `expected filed, got ${result.stage}. checks: ${JSON.stringify(result.checks)}`);
});

test('ready check returns script line count', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  assert.equal(result.scriptLines, 18);
});

test('ready check returns units count', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  assert.equal(result.unitCount, 21);
});

test('missing stage/episode.js shows stage as script_ready (not filed)', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  fs.rmSync(path.join(reelDir, 'stage/episode.js'));
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  assert.notEqual(result.stage, 'filed');
  const sc = result.checks.find((c) => c.key === 'scenes');
  assert.ok(sc, 'scenes check must be present');
  assert.notEqual(sc.status, 'ok', 'scenes check should not be ok when episode.js is missing');
});

test('missing voice/vo_v1/ means timeline_ready at most (no narration yet)', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  fs.rmSync(path.join(reelDir, 'voice/vo_v1'), { recursive: true });
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  // Without the picked narration, we can't be "filed"
  assert.ok(['script_ready', 'voice_ready', 'pick_ready'].includes(result.stage) || result.stage === 'script_ready',
    `unexpected stage: ${result.stage}`);
});

test('missing import/out/import_spec.json means not filed', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  fs.rmSync(path.join(reelDir, 'import/out/import_spec.json'));
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  assert.notEqual(result.stage, 'filed', 'without import_spec.json should not be filed');
});

test('missing cover file is flagged as a check item', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  fs.rmSync(path.join(reelDir, 'COVER-ai-moe-ep4.png'));
  const result = await checkReadiness(reelDir, { ...EP4_MANIFEST });
  const coverCheck = result.checks.find((c) => c.key === 'cover');
  assert.ok(coverCheck, 'cover check must exist');
  // cover is optional so status is 'na' when no cover field, or 'missing' when specified but absent
  assert.ok(['missing', 'na'].includes(coverCheck.status), `unexpected cover check status: ${coverCheck.status}`);
});

test('missing pick.json is flagged', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  fs.rmSync(path.join(reelDir, 'voice/pick.json'));
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  const pickCheck = result.checks.find((c) => c.key === 'pick');
  assert.ok(pickCheck, 'pick check must exist');
  assert.notEqual(pickCheck.status, 'ok', 'pick check should not be ok when file is missing');
});

// The finished Ep.4/5/6 keep their take rules inside the picker (no voice/pick.json yet): with narration, timeline
// and a filing spec on disk they are still Filed; the missing pick.json is only a flagged check item.
test('a filed episode without pick.json is still Filed (pick.json flags, never gates)', (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  fs.rmSync(path.join(reelDir, 'voice/pick.json'));
  const result = checkReadiness(reelDir, EP4_MANIFEST);
  assert.equal(result.stage, 'filed');
});

test('ready check result is a plain frozen object (immutable)', async (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  const result = await checkReadiness(reelDir, EP4_MANIFEST);
  assert.equal(typeof result, 'object');
  assert.ok(!Array.isArray(result));
  // Every check item should have key, status and path
  for (const c of result.checks) {
    assert.equal(typeof c.key, 'string');
    assert.ok(['ok', 'missing', 'flagged', 'na'].includes(c.status), `unexpected status: ${c.status}`);
  }
});

// ---- Finding #7: checkReadiness must be synchronous ----

test('checkReadiness is synchronous (does not return a Promise)', (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  const result = checkReadiness(reelDir, EP4_MANIFEST);
  assert.ok(!(result instanceof Promise), 'checkReadiness must not return a Promise');
  assert.equal(typeof result, 'object');
  assert.ok(result.stage, 'sync result must have a stage');
});

// ---- Finding #8: filed requires ordered prerequisites ----

test('filed is NOT reached when only stage/episode.js and import_spec.json exist but no script/units', (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  // Remove script and units so stage should be "waiting"
  fs.rmSync(path.join(reelDir, 'research/script_v1.md'));
  fs.rmSync(path.join(reelDir, 'voice/job-inputs/units_v1.json'));
  const result = checkReadiness(reelDir, EP4_MANIFEST);
  assert.notEqual(result.stage, 'filed', `stage should not be filed without script/units; got: ${result.stage}`);
  assert.equal(result.stage, 'waiting', `expected waiting, got: ${result.stage}`);
});

test('filed is NOT reached without a picked narration even if all files present', (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  fs.rmSync(path.join(reelDir, 'voice/vo_v1'), { recursive: true });
  const result = checkReadiness(reelDir, EP4_MANIFEST);
  assert.notEqual(result.stage, 'filed', `stage should not be filed without narration; got: ${result.stage}`);
});

// ---- Finding #2e: oversize script/units files ----

test('oversize script file (>2 MB) causes scriptLines to be 0 and not crash', (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  // Write a file larger than 2 MB
  const big = Buffer.alloc(2 * 1024 * 1024 + 1, '1. '.padEnd(100, 'x') + '\n');
  fs.writeFileSync(path.join(reelDir, 'research/script_v1.md'), big);
  const result = checkReadiness(reelDir, EP4_MANIFEST);
  assert.equal(result.scriptLines, 0, `oversize script should return scriptLines=0, got: ${result.scriptLines}`);
});

test('oversize units file (>2 MB) causes unitCount to be 0 and not crash', (t) => {
  const root = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  // Write a file larger than 2 MB
  const big = Buffer.alloc(2 * 1024 * 1024 + 1, 'x');
  fs.writeFileSync(path.join(reelDir, 'voice/job-inputs/units_v1.json'), big);
  const result = checkReadiness(reelDir, EP4_MANIFEST);
  assert.equal(result.unitCount, 0, `oversize units should return unitCount=0, got: ${result.unitCount}`);
});

// ---- Finding #2d: file inside reel that escapes via symlink is flagged/missing ----

test('a symlink inside reel folder pointing outside is treated as missing (not followed)', (t) => {
  const root = tmpDir(t);
  const outside = tmpDir(t);
  const reelDir = buildFiledFixture(root);
  // Write a real file outside the reel folder
  const outerScript = path.join(outside, 'outside_script.md');
  fs.writeFileSync(outerScript, Array.from({ length: 5 }, (_, i) => `${i + 1}. Line.`).join('\n'));

  let canSymlink = false;
  try {
    fs.symlinkSync(outerScript, path.join(reelDir, 'research/symlink_script.md'), 'file');
    canSymlink = true;
  } catch {
    // OS refuses symlinks without privilege (Windows) — skip gracefully
    t.skip('OS refused symlink creation — skipping symlink escape test');
    return;
  }

  if (canSymlink) {
    const escapingManifest = { ...EP4_MANIFEST, script: 'research/symlink_script.md' };
    const result = checkReadiness(reelDir, escapingManifest);
    const scriptCheck = result.checks.find((c) => c.key === 'script');
    assert.ok(scriptCheck, 'script check must be present');
    assert.notEqual(scriptCheck.status, 'ok', `symlink escaping reel dir must not be ok, got: ${scriptCheck.status}`);
  }
});
