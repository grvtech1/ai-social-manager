// Cancel, no free memory, a missing or short picture: nothing broken is left behind.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { renderFootagePart } from '../src/media/footage-render.js';
import { dir, files, noBrowser as skip, nothingLeft, numbered, ROOMY, still } from './footage-render-helpers.js';

test('footage render: cancel stops it, throws the reason and leaves no file', { skip }, async () => {
  const stop = new AbortController();
  const reason = new Error('stopped by the owner');
  const job = renderFootagePart({ ...ROOMY, part: still({ startFrame: 70 }), files: files(90), dir, signal: stop.signal, beforeFrame: ({ k }) => { if (k === 2) stop.abort(reason); } });
  await assert.rejects(job, reason);
  nothingLeft('fx-under-70-');
});

test('footage render: without free memory it waits its time and then draws nothing', async () => {
  let launched = false;
  let asked = 0;
  const done = await renderFootagePart({
    part: still({ startFrame: 80 }), files: { presenter: numbered('small.mp4', 10) }, dir,
    freeMb: async () => { asked += 1; return 900; }, memoryWaitMs: 40, memoryPollMs: 10, launch: async () => { launched = true; },
  });
  assert.match(done.failed, /memory/);
  assert.ok(asked > 1);
  assert.equal(launched, false);
});

test('footage render: a video that is too short, or a missing picture, gives a reason', { skip }, async () => {
  const short = await renderFootagePart({ ...ROOMY, part: still({ startFrame: 8, frames: 6 }), files: { presenter: numbered('short.mp4', 10) }, dir });
  assert.match(short.failed, /shorter/);
  nothingLeft('fx-under-8-');
  const missing = await renderFootagePart({ ...ROOMY, part: still({ startFrame: 9 }), files: {}, dir });
  assert.match(missing.failed, /not ready/);
  const unreadable = await renderFootagePart({ ...ROOMY, part: still({ startFrame: 9 }), files: { presenter: path.join(dir, 'no-such.mp4') }, dir });
  assert.match(unreadable.failed, /not ready/);
});
