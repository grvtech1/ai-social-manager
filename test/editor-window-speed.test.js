// Phase 1c: "Preview this section" (2c) honours a part's own speed exactly as the full join does.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { FPS } from '../src/edit/cut.js';
import { sliceEdit, sliceSegments } from '../src/edit/window.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { windowFixture, handEdit } from './editor-window-fixture.js';

// take a: 0-2 s at 1x (60 frames), 2-3 s at 1.2x (25 frames, a speed seam), then a cut to take b 5-6 s at 1x.
const EDIT = Object.freeze({
  speed: 1,
  segments: [
    { takeId: 'a', in: 0, out: 2, f0: 0, f1: 60, frames: 60, lineId: 'l1', sceneId: 's1' },
    { takeId: 'a', in: 2, out: 3, f0: 60, f1: 90, frames: 25, speed: 1.2, speedSeam: true, lineId: 'l1', sceneId: 's1' },
    { takeId: 'b', in: 5, out: 6, f0: 150, f1: 180, frames: 30, lineId: 'l2', sceneId: 's2' },
  ],
  words: [], lines: [], markers: [], cuts: [85 / FPS], seconds: 115 / FPS,
});

test('sliceSegments: a sped part trimmed at its own speed, never at the pace; it keeps its speed', () => {
  const [part] = sliceSegments(EDIT.segments, 65, 85, EDIT.speed);
  assert.deepEqual([part.f0, part.f1, part.frames, part.speed], [66, 90, 20, 1.2]);
  const [tail] = sliceSegments(EDIT.segments, 60, 70, EDIT.speed);
  assert.deepEqual([tail.f0, tail.f1, tail.frames], [60, 72, 10]);
  const sum = sliceSegments(EDIT.segments, 30, 100, EDIT.speed).reduce((t, s) => t + s.frames, 0);
  assert.equal(sum, 70, 'the window frame count adds up');
});

test('sliceEdit: a speed seam is not a picture cut in the window either', () => {
  const win = sliceEdit(EDIT, { f0: 30, f1: 115 });
  assert.deepEqual(win.cuts, [Math.round((55 / FPS) * 1000) / 1000]);
});

test('window preview: the window join gets each part\'s own speed', async () => {
  const f = windowFixture();
  const base = handEdit(f.takeA, f.takeB);
  const sped = { ...base.segments[1], f0: 150, f1: 300, frames: 125, speed: 1.2, speedSeam: true };
  const edit = { ...base, segments: [base.segments[0], sped, ...base.segments.slice(2)], seconds: 14.167 };
  const joins = [];
  const deps = {
    plan: async () => ({ story: { pieces: [] }, edit }),
    match: async () => ({}),
    join: async (args) => { joins.push(args); fs.writeFileSync(args.out, 'window join'); return { file: args.out, seconds: 5, matched: {}, batches: 1 }; },
    render: async (args) => {
      const renderId = newId('rnd');
      const dir = path.join(paths.media, args.contentId, renderId);
      fs.mkdirSync(dir, { recursive: true });
      const video = path.join(dir, 'final.mp4');
      fs.writeFileSync(video, `preview ${renderId}`);
      f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, created_at) VALUES (?, ?, 'ver_stub', 'range_preview', ?, ?, 5, ?)", renderId, args.contentId, dir, video, nowIso());
      return { renderId, reused: false, durationSeconds: 5 };
    },
  };
  await renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from: 3.5, length: 10, deps });
  assert.equal(joins.length, 1);
  const withSpeed = joins[0].segments.filter((s) => s.speed === 1.2);
  assert.equal(withSpeed.length, 1, 'the sped part reaches the window join');
  assert.equal(withSpeed[0].speedSeam, true, 'and so does its speed seam, so the join adds no fade there');
  assert.ok(joins[0].segments.filter((s) => s.speed === undefined).length >= 1, 'the other parts carry no speed');
  f.db.close();
});
