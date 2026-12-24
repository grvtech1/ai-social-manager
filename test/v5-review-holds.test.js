// UI3 step 4: who holds whom on the Review screen. The OK (Approve), Reject (Change something), Check again / Make the video again (Remake)
// and the sources each hold the others while their request is on its way, and the sentence that told him to wait goes when it is over.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHolds } from '../public/v5/features/review/review.holds.js';
import { decide as D } from '../public/v5/strings/en.decide.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';

function world({ remakeBlocked = '', sourcesBlocked = '', changeBlocked = '' } = {}) {
  const log = [];
  const handle = (name, blocked) => ({ blocked: () => blocked, onBusy: (v) => log.push(`${name}:${v}`) });
  const handles = { remake: handle('remake', remakeBlocked), sources: handle('sources', sourcesBlocked), change: handle('change', changeBlocked) };
  const host = { unsay: (s) => log.push(`unsay:${s}`) };
  const holds = createHolds({ host, remake: () => handles.remake, sources: () => handles.sources, change: () => handles.change });
  return { log, holds };
}

test('the OK on its way holds Check again, the sources and the Change panel', () => {
  const w = world();
  w.holds.approve.onBusy(true);
  assert.deepEqual(w.log, ['remake:true', 'sources:true', 'change:true']);
});

test('Approve may not go while Reject is on its way, nor while work on the video runs, each with its own sentence', () => {
  assert.equal(world({ changeBlocked: D.busyElsewhere }).holds.approve.blocked(), D.busyElsewhere);
  assert.equal(world({ remakeBlocked: REMAKE.blocked }).holds.approve.blocked(), REMAKE.blocked);
  assert.equal(world().holds.approve.blocked(), '');
});

test('Reject may not go while work on the video runs, but its own flag does not hold it', () => {
  assert.equal(world({ remakeBlocked: REMAKE.blocked }).holds.change.blocked(), REMAKE.blocked);
  assert.equal(world({ sourcesBlocked: REMAKE.blocked }).holds.change.blocked(), REMAKE.blocked);
  assert.equal(world({ changeBlocked: D.busyElsewhere }).holds.change.blocked(), '');
});

test('Reject on its way holds Check again and the sources, not itself; when it ends, the wait sentence leaves the Approve box', () => {
  const w = world();
  w.holds.change.onBusy(true);
  assert.deepEqual(w.log, ['remake:true', 'sources:true']);
  w.holds.change.onBusy(false);
  assert.deepEqual(w.log, ['remake:true', 'sources:true', 'remake:false', 'sources:false', `unsay:${D.busyElsewhere}`]);
});

test('a panel that is not mounted (a layout without it) holds nothing and breaks nothing', () => {
  const holds = createHolds({ host: { unsay() {} }, remake: () => null, sources: () => null, change: () => null });
  assert.equal(holds.approve.blocked(), '');
  assert.equal(holds.change.blocked(), '');
  assert.doesNotThrow(() => { holds.approve.onBusy(true); holds.change.onBusy(false); });
});
