// reelid.test.mjs - F1: --reel-id gives a reel a fixed cache folder name, so moving or copying the spec does not lose the window cache (R3 phase 0, package B).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';
import { renderSettings, reelId } from '../../src/reels/engine/lib/settings.mjs';
import { HERE } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';

const FIX = path.join(HERE, 'fixtures');
const spec = () => loadSpec(path.join(FIX, 'demo.spec.json'));
const base = path.join(os.tmpdir(), 'reelid-scratch');

test('--reel-id puts windows in <scratch>/<id>', () => {
  const cfg = renderSettings(spec(), ['x', '--scratch', base, '--reel-id', 'ai-bijli']);
  assert.equal(cfg.scratch, path.join(path.resolve(base), 'ai-bijli'));
  assert.equal(cfg.scratchBase, path.resolve(base), 'a child process is still given the base folder');
  assert.equal(cfg.reelId, 'ai-bijli');
});

test('without --reel-id the old folder name stays (existing caches keep working)', () => {
  const S = spec(), cfg = renderSettings(S, ['x', '--scratch', base]);
  assert.equal(cfg.scratch, path.join(path.resolve(base), reelId(S)));
  assert.match(reelId(S), /^fixtures-[0-9a-f]{6}$/);
});

test('an invalid id is rejected with spec_invalid', () => {
  const bad = ['../x', '..\\x', '', 'a'.repeat(65), 'a:b', 'a..b', '.hidden', '-x', 'a b', 'a/b', 'é'];
  if (process.platform === 'win32') bad.push('con', 'NUL', 'Com1', 'lpt9');
  for (const id of bad) {
    assert.throws(() => renderSettings(spec(), ['x', '--scratch', base, '--reel-id', id]), (e) => e.code === 'spec_invalid' && /reel-id/.test(e.message), `id ${JSON.stringify(id)} must be rejected`);
  }
  // the flag without a value, or followed by another flag, is not a valid id either
  assert.throws(() => renderSettings(spec(), ['x', '--reel-id']), (e) => e.code === 'spec_invalid');
  assert.throws(() => renderSettings(spec(), ['x', '--reel-id', '--scratch', base]), (e) => e.code === 'spec_invalid');
});

test('valid ids at the edges are accepted', () => {
  for (const id of ['a', 'A1', 'ai-bijli', 'x.y_z-1', 'a'.repeat(64), '9lives']) {
    assert.equal(renderSettings(spec(), ['x', '--scratch', base, '--reel-id', id]).reelId, id);
  }
});

test('two spec paths with the same --reel-id give the same scratch folder', () => {
  const dir2 = makeTmp(test, 'reelid-copy-');
  fs.cpSync(FIX, dir2, { recursive: true });
  const a = renderSettings(loadSpec(path.join(FIX, 'demo.spec.json')), ['x', '--scratch', base, '--reel-id', 'demo']);
  const b = renderSettings(loadSpec(path.join(dir2, 'demo.spec.json')), ['x', '--scratch', base, '--reel-id', 'demo']);
  assert.equal(a.scratch, b.scratch);
  // and without the flag the two copies are different reels (the old behaviour)
  const c = renderSettings(loadSpec(path.join(FIX, 'demo.spec.json')), ['x', '--scratch', base]);
  const d = renderSettings(loadSpec(path.join(dir2, 'demo.spec.json')), ['x', '--scratch', base]);
  assert.notEqual(c.scratch, d.scratch);
});

test('a spec cannot choose its own reel id (CLI flag only)', () => {
  const S = spec(), raw = { ...S.raw, reelId: 'stolen', reel_id: 'stolen', id: 'stolen' };
  const cfg = renderSettings({ ...S, raw }, ['x', '--scratch', base]);
  assert.equal(cfg.reelId, reelId(S));
});
