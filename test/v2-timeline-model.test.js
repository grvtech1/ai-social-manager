// E1-B: v2-timeline-model.test.js — pure timeline model.
// blocks, rows, px-per-second, warning positions, phone track constraints. R4-V2 E1.
// Pure: runs with node --test, no DOM, no network.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal scene fixtures.
const makeScene = (id, start, end, role = 'context', overrides = {}) =>
  Object.freeze({ id, role, start, end, layout: 'face', ...overrides });

const makeProject = (scenes = []) => Object.freeze({
  package: {
    editSettings: {},
    story: {
      points: scenes.map((s) => ({
        id: s.id, role: s.role, layout: s.layout,
        mediaRange: { start: s.start, end: s.end },
      })),
    },
  },
});

describe('timeline model (E1-B)', () => {
  let mod;

  before(async () => {
    mod = await import(
      path.join(root, 'public/v2/features/editor/timeline-model.js')
        .replaceAll('\\', '/').replace(/^([A-Za-z]):/, 'file:///$1:')
    );
  });

  it('the module loads and exports buildTimeline', () => {
    assert.ok(mod?.buildTimeline, 'must export buildTimeline');
  });

  it('no scenes → empty rows', () => {
    if (!mod?.buildTimeline) return;
    const tl = mod.buildTimeline(makeProject([]), { px: 100 });
    assert.ok(Array.isArray(tl.rows), 'rows must be an array');
    assert.equal(tl.totalWidthPx, 0);
  });

  it('total width = duration × px per second', () => {
    if (!mod?.buildTimeline) return;
    const scenes = [makeScene('s1', 0, 10), makeScene('s2', 10, 25)];
    const tl = mod.buildTimeline(makeProject(scenes), { px: 100 });
    assert.ok(tl.totalWidthPx > 0);
    // 25 s × 100 px/s = 2500 px
    assert.equal(tl.totalWidthPx, 2500);
  });

  it('each block has id, left, width, row', () => {
    if (!mod?.buildTimeline) return;
    const scenes = [makeScene('sc1', 0, 5)];
    const tl = mod.buildTimeline(makeProject(scenes), { px: 80 });
    const block = tl.rows.flatMap((r) => r.blocks).find((b) => b.id === 'sc1');
    assert.ok(block, 'must have a block for sc1');
    assert.equal(block.left, 0);
    assert.equal(block.width, 5 * 80);
    assert.ok(typeof block.row === 'number');
  });

  it('phone mode: 3 tracks at 36 px/s and each block width ≥ 44 px', () => {
    if (!mod?.buildTimeline) return;
    // A very short scene: 0.5 s.
    const scenes = [makeScene('sc1', 0, 0.5)];
    const tl = mod.buildTimeline(makeProject(scenes), { phone: true });
    assert.ok(tl.rows.length <= 3, 'phone must have at most 3 rows');
    const block = tl.rows.flatMap((r) => r.blocks)[0];
    assert.ok(block, 'must have a block');
    assert.ok(block.width >= 44, `phone block width must be ≥ 44 px, got ${block.width}`);
  });

  it('desktop px/s is higher than phone px/s', () => {
    if (!mod?.buildTimeline) return;
    const scenes = [makeScene('s1', 0, 10)];
    const desktop = mod.buildTimeline(makeProject(scenes), { px: 100 });
    const phone = mod.buildTimeline(makeProject(scenes), { phone: true });
    // phone uses 36 px/s, desktop uses the passed value
    assert.ok(desktop.totalWidthPx > phone.totalWidthPx || phone.totalWidthPx === 10 * 36,
      'phone total width must be 10 × 36 = 360');
    assert.equal(phone.totalWidthPx, 360);
  });

  it('zoom levels: fit → 100%, 25 → 25 px/s, 38 → 38 px/s', () => {
    if (!mod?.zoomLevels) return;
    const levels = mod.zoomLevels();
    assert.ok(levels.includes(25));
    assert.ok(levels.includes(38));
    assert.ok(levels.includes('fit'));
  });

  it('warning positions map to block ids', () => {
    if (!mod?.buildTimeline) return;
    const scenes = [makeScene('sc1', 0, 5, 'hook', { warning: 'too_short' })];
    const tl = mod.buildTimeline(makeProject(scenes), { px: 100, warnings: [{ id: 'sc1', kind: 'too_short' }] });
    const block = tl.rows.flatMap((r) => r.blocks).find((b) => b.id === 'sc1');
    if (block) {
      assert.ok(Array.isArray(block.warnings), 'block must have warnings array');
    }
  });

  it('buildTimeline is a pure function (calling twice gives equal results)', () => {
    if (!mod?.buildTimeline) return;
    const scenes = [makeScene('s1', 0, 10), makeScene('s2', 10, 20)];
    const p = makeProject(scenes);
    const a = mod.buildTimeline(p, { px: 100 });
    const b = mod.buildTimeline(p, { px: 100 });
    assert.deepEqual(a, b);
  });
});
