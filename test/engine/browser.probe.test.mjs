// probe rules in a real page (browser): an empty hero at a beat start and a prop that flips direction every 0.2 s are found; normal beats stay silent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { probeSpec } from '../../src/reels/engine/lib/probe.mjs';
import { HERE } from './helpers.mjs';

const EMPTY = `import { el, mark } from 'engine/util.js';
export default { id: 'empty', theme: 'paper', async build(stage) {
  const c = el('div', '', 'position:absolute;left:90px;top:420px;width:900px;height:520px;background:#fff;border:4px solid #111;', stage); mark(c, 'late-card', 'solid');
  return { update(t) { c.style.display = t < 0.8 ? 'none' : 'block'; } }; } };`;
const SHAKER = `import { el, mark } from 'engine/util.js';
export default { id: 'shaker', theme: 'paper', async build(stage) {
  const c = el('div', '', 'position:absolute;left:90px;top:420px;width:900px;height:520px;background:#fff;border:4px solid #111;', stage); mark(c, 'card', 'solid');
  const beam = el('div', '', 'position:absolute;top:700px;width:300px;height:40px;background:#f60;', stage); mark(beam, 'beam', 'solid');
  return { update(t) { beam.style.left = (300 + 120 * (Math.floor(t / 0.2) % 2)) + 'px'; } }; } };`;

test('HEROEMPTY and PROPREV fire on the bad beats only, named, and not on the normal ones', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
  fs.cpSync(path.join(HERE, 'fixtures'), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'scenes/empty.js'), EMPTY); fs.writeFileSync(path.join(dir, 'scenes/shaker.js'), SHAKER);
  const f = path.join(dir, 'demo.spec.json'), raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  raw.scenes.empty = 'scenes/empty.js'; raw.scenes.shaker = 'scenes/shaker.js';
  raw.beats[1].scene = 'empty'; raw.beats[3].scene = 'shaker';          // b2 1.5-3 s, b4 4.5-6 s
  fs.writeFileSync(f, JSON.stringify(raw));
  const res = await probeSpec(loadSpec(f), { range: [1.5, 6], gpu: 'swiftshader' });
  const found = res.warnings.map((w) => `${w.code}:${w.beat}`).sort();
  assert.deepEqual(found, ['HEROEMPTY:b2', 'PROPREV:b4'], JSON.stringify(res.warnings));
  assert.match(res.warnings.find((w) => w.code === 'PROPREV').msg, /"beam" reverses direction/);
  // a waiver silences exactly that rule
  raw.beats[1].lintOk = ['HEROEMPTY']; raw.beats[3].punch = ['beam']; fs.writeFileSync(f, JSON.stringify(raw));
  assert.deepEqual((await probeSpec(loadSpec(f), { range: [1.5, 6], gpu: 'swiftshader' })).warnings, []);
});
