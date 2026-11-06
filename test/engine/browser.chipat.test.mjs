// chip.at (engine page): a fact chip with `at` is hidden before that time and pops in after it; a chip without `at` is there from the beat start.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSpec, mouthPath } from '../../src/reels/engine/lib/spec.mjs';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { HERE } from './helpers.mjs';

test('a chip with at appears at its time (and pops in), one without at is visible from the beat start', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chip-'));
  fs.cpSync(path.join(HERE, 'fixtures'), dir, { recursive: true });
  const f = path.join(dir, 'demo.spec.json'), raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  raw.beats[1].chips = [{ v: '7 pts', s: 'early, no at' }, { v: '9 pts', s: 'late', at: 2.5 }];        // b2 = 1.5-3 s
  fs.writeFileSync(f, JSON.stringify(raw));
  const S = loadSpec(f), vis = async (sess, t) => { await sess.seek(t); const b = (await sess.report()).boxes; return ['fact-0', 'fact-1'].map((n) => { const x = b.find((y) => y.name === n); return x ? x.vis : null; }); };
  await withSession(S, { gpu: 'swiftshader', mouthFile: mouthPath(S, ''), owner: 'chip.at test' }, async (sess) => {
    assert.deepEqual(await vis(sess, 1.8), [true, false], 'before at: only the chip without at');
    assert.deepEqual(await vis(sess, 2.45), [true, false], 'just before at');
    assert.deepEqual(await vis(sess, 2.8), [true, true], 'after at: both');
    await sess.seek(2.5 + 0.09);                                                                      // mid pop: partly transparent, scaled
    const op = await sess.page.evaluate("parseFloat(getComputedStyle(document.querySelector('[data-box=\"fact-1\"]')).opacity)");
    assert.ok(op > 0.2 && op < 0.8, `mid-pop opacity ${op}`);
  });
});
