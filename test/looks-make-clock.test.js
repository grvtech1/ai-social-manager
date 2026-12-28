// Make shows the lines of a video cut from his takes where they stand in that video (video-clock.js), not where the number of words would put them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion } from '../src/content/store.js';
import { makeState } from '../src/looks/make-state.js';
import { OK_CHECKS, SIGNAL_DEPS, setupScript } from './looks-make-helpers.js';

const LINE = 2.4; // s of each line in the joined clip

test('the start and end of each line and the whole length are the joined clip\'s, with no "about"; how long a shot is made stays as it was', async () => {
  const f = setupScript();
  const read = () => makeState(f.ctx, f.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  const before = await read();
  assert.ok(before.lines.every((l) => l.timeApprox), 'nothing is recorded: from the words');
  const segments = f.lineIds.map((sceneId, i) => ({ sceneId, takeId: 'ast_take', in: i * 5, out: i * 5 + LINE, frames: LINE * 30 }));
  const lines = f.lineIds.map((sceneId, i) => ({ id: `l${i}`, sceneId, start: i * LINE, end: (i + 1) * LINE }));
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES ('ast_clip', 'presenter_video', 'x.mp4', 'takes joined.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    f.item.id, new Date().toISOString(), JSON.stringify({ joinedFrom: { engine: 'lines', segments, lines } }));
  addVersion(f.db, f.item.id, { ...f.pkg, takePlan: { engine: 'lines', madeAt: new Date().toISOString(), by: 'test', points: [], lines: [] }, presenter: { mode: 'camera', assetId: 'ast_clip' } }, { createdBy: 'test' });
  const after = await read();
  const r2 = (x) => Math.round(x * 100) / 100;
  assert.deepEqual(after.lines.map((l) => [l.start, l.end, l.timeApprox]), f.lineIds.map((_, i) => [r2(i * LINE), r2((i + 1) * LINE), false]));
  assert.equal(after.seconds, r2(f.lineIds.length * LINE));
  assert.deepEqual(after.lines.map((l) => l.timing), before.lines.map((l) => l.timing));
});
