// Phase 04 acceptance scripts (p04-t4-deck.mjs, p04-t6-hooks.mjs): they refuse an output or child data folder in or around a
// data folder (also through a link), treat an empty path as missing, and work only in a fresh folder of their own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshWork, given, removeWork, unsafeDir } from '../scripts/acceptance/p04-guard.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = (name) => path.join(here, '..', 'scripts', 'acceptance', name);

/** A throw-away world: <root>/live (stands for the live data folder), <root>/out, and a link <root>/link -> live. */
function world(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p04-guard-'));
  const live = path.join(root, 'live');
  fs.mkdirSync(live);
  const link = path.join(root, 'link');
  fs.symlinkSync(live, link, process.platform === 'win32' ? 'junction' : 'dir');
  const before = process.env.ASM_LIVE_DATA_DIR;
  process.env.ASM_LIVE_DATA_DIR = live;
  t.after(() => {
    if (before === undefined) delete process.env.ASM_LIVE_DATA_DIR;
    else process.env.ASM_LIVE_DATA_DIR = before;
    fs.unlinkSync(link); // the link first, so nothing below can follow it
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, live, link };
}

test('unsafeDir refuses a folder inside the live data folder, the live folder itself, and a folder that holds it', (t) => {
  const { root, live } = world(t);
  assert.match(unsafeDir(path.join(live, 'out')), /live data folder/);
  assert.match(unsafeDir(live), /live data folder/);
  assert.match(unsafeDir(root), /holds the live data folder/);
  assert.equal(unsafeDir(path.join(root, 'out')), null, 'a sibling of the live folder is fine');
});

test('unsafeDir sees through a link (junction on Windows) into the live data folder', (t) => {
  const { link } = world(t);
  assert.match(unsafeDir(path.join(link, 'not-made-yet', 'out')), /live data folder/);
});

test('given treats an empty or blank value as missing', () => {
  assert.equal(given('', '  ', undefined, null, 'x'), 'x');
  assert.equal(given('', undefined), null);
});

test('freshWork makes a new empty folder per run; removeWork removes only a folder strictly inside the output folder', (t) => {
  const { root } = world(t);
  const out = path.join(root, 'out');
  const a = freshWork(out, 'work');
  const b = freshWork(out, 'work');
  assert.notEqual(a, b);
  assert.deepEqual(fs.readdirSync(a), []);
  removeWork(out, a);
  assert.equal(fs.existsSync(a), false);
  removeWork(out, out);
  assert.equal(fs.existsSync(out), true, 'the output folder itself is never removed');
  removeWork(path.join(out, 'x'), b);
  assert.equal(fs.existsSync(b), true, 'a folder outside the given output folder is never removed');
});

/** Runs one acceptance script and returns { code, err }; it must stop at its guards, long before any app code loads. */
function run(name, args, env) {
  const r = spawnSync(process.execPath, [script(name), ...args], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30000 });
  return { code: r.status, err: r.stderr };
}

for (const name of ['p04-t4-deck.mjs', 'p04-t6-hooks.mjs']) {
  const toolsFlag = name === 'p04-t4-deck.mjs' ? '--tools' : '--tools-a6';
  test(`${name}: an output folder inside the live data folder is refused (exit 2) and nothing is made there`, (t) => {
    const { root, live } = world(t);
    const out = path.join(live, 'acceptance-out');
    const r = run(name, [out, toolsFlag, root, '--a1', path.join(root, 'none.json')], { ASM_LIVE_DATA_DIR: live });
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /REFUSED: .*live data folder/);
    assert.equal(fs.existsSync(out), false);
  });
  test(`${name}: an output folder that holds the live data folder is refused (exit 2)`, (t) => {
    const { root, live } = world(t);
    const r = run(name, [root, toolsFlag, root, '--a1', path.join(root, 'none.json')], { ASM_LIVE_DATA_DIR: live });
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /REFUSED: .*holds the live data folder/);
    assert.deepEqual(fs.readdirSync(root).sort(), ['link', 'live'], 'no work folder was made');
  });
  test(`${name}: an empty tools path is missing, not the current folder (exit 2)`, (t) => {
    const { root } = world(t);
    const envName = name === 'p04-t4-deck.mjs' ? 'AIPOP_TOOLS_ROOT' : 'AIPOP_TOOLS_A6';
    const r = run(name, [path.join(root, 'out')], { [envName]: '', AIPOP_A1_FIXTURES: path.join(root, 'none.json') });
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /REFUSED: give the tools folder/);
  });
}

test('harnessErrorsExit3: an uncaught error (also a rejected top-level await) exits 3 and names the kept work folder', (t) => {
  const { root } = world(t);
  const probe = path.join(root, 'probe.mjs');
  const guardUrl = new URL('../scripts/acceptance/p04-guard.mjs', import.meta.url).href;
  fs.writeFileSync(probe, `import { harnessErrorsExit3 } from ${JSON.stringify(guardUrl)};\nharnessErrorsExit3(() => 'the-work-folder');\nawait Promise.reject(new Error('probe broke'));\n`);
  const r = spawnSync(process.execPath, [probe], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /HARNESS ERROR \(no scenario verdict\): Error: probe broke/);
  assert.match(r.stderr, /work folder kept: the-work-folder/);
});

test('p04-t4-deck.mjs child mode refuses a --data folder inside the live data folder (exit 2) before any save', (t) => {
  const { root, live } = world(t);
  const data = path.join(live, 'child-data');
  const r = run('p04-t4-deck.mjs', ['--child', 'save', '--op', 'a7_op_x_0001', '--data', data, '--spec', path.join(root, 'none.json'), '--tools', root, '--a1', path.join(root, 'none.json')], { ASM_LIVE_DATA_DIR: live });
  assert.equal(r.code, 2, r.err);
  assert.match(r.err, /REFUSED: .*live data folder/);
  assert.equal(fs.existsSync(data), false);
});
