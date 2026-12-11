// App v5 P1B (PR B5): the Script screen controller, looks part: open (load, plan once), the tag menu, a look pick (shown at once, put
// back on failure), Plan looks again, and Undo of the AI's looks. A fake world records every call; no DOM, no fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, started, clone, FIXTURE, deferred, apiError, settle } from './v5-script-ctl-helpers.js';

const line = (env, id) => env.ctl.state.lines.find((l) => l.lineId === id);

test('start: loads the looks and the video page, draws, and plans the one line with no look - once', async () => {
  const env = await started();
  assert.deepEqual(env.log.map((c) => c[0]), ['load', 'plan', 'load']);
  assert.equal(env.ctl.state.lines.length, 8);
  assert.equal(line(env, 's7').look, 'face');
  assert.equal(env.ctl.state.unplanned, 0);
  assert.equal(env.ctl.ui.planning, false);
  assert.ok(env.redraws >= 2);
  await env.ctl.reload();
  assert.equal(env.calls('plan').length, 1, 'a reload never plans again by itself');
});

test('start: nothing to plan, nothing planned (every line has a look; read only phone; no ready script)', async () => {
  const planned = clone(FIXTURE.data);
  planned.lines = planned.lines.map((l) => ({ ...l, look: l.look ?? 'face' }));
  planned.unplanned = 0;
  assert.equal((await started({ data: planned })).calls('plan').length, 0);
  assert.equal((await started({ data: { ...clone(FIXTURE.data), canWrite: false } })).calls('plan').length, 0, 'the phone does not plan');
  assert.equal((await started({ data: { ...clone(FIXTURE.data), script: { state: 'failed', error: 'x', jobId: null } } })).calls('plan').length, 0);
});

test('start: a script that cannot be loaded leaves a plain message for the screen, never a throw', async () => {
  const env = makeEnv({ impl: { load: async () => { throw apiError('Item not found'); } } });
  await env.ctl.start();
  assert.equal(env.ctl.loadError, 'Item not found');
  assert.equal(env.ctl.state, null);
});

test('plan failure: the reason shows, planning stops, and nothing loops; Plan looks again tries once more', async () => {
  const env = makeEnv({ impl: { plan: async () => { throw apiError('The AI could not pick looks.', { hint: 'Try again.' }); } } });
  await env.ctl.start();
  await settle();
  assert.equal(env.ctl.ui.noteError, 'The AI could not pick looks. Try again.');
  assert.equal(env.ctl.ui.planning, false);
  assert.equal(env.calls('plan').length, 1);
  delete env.impl.plan;
  await env.ctl.plan();
  assert.equal(env.calls('plan').length, 2);
  assert.equal(env.ctl.ui.noteError, '');
  assert.equal(line(env, 's7').look, 'face');
});

test('the phone cannot plan, even when asked', async () => {
  const env = makeEnv({ data: { ...clone(FIXTURE.data), canWrite: false } });
  await env.ctl.start();
  await env.ctl.plan();
  assert.equal(env.calls('plan').length, 0);
});

test('the tag menu: opens on the line\'s look (the first look when it has none), moves with Up and Down, closes with focus back on the tag', async () => {
  const env = await started();
  env.ctl.openMenu('s3');
  assert.deepEqual(env.ctl.ui.menu, { lineId: 's3', active: 'screen' });
  assert.equal(env.ctl.takeFocus(), '[data-pick="screen"]');
  assert.equal(env.ctl.takeFocus(), null, 'a focus hint is used once');
  env.ctl.moveMenu(1);
  assert.equal(env.ctl.ui.menu.active, 'clip', 'catalog order, Paper drawing last');
  env.ctl.moveMenu(1); env.ctl.moveMenu(1); env.ctl.moveMenu(1); env.ctl.moveMenu(1);
  assert.equal(env.ctl.ui.menu.active, 'riso', 'stops at the end');
  env.ctl.closeMenu();
  assert.equal(env.ctl.ui.menu, null);
  assert.equal(env.ctl.takeFocus(), '[data-tag="s3"]');
  env.ctl.openMenu('s3'); env.ctl.openMenu('s3');
  assert.equal(env.ctl.ui.menu, null, 'pressing the same tag again closes it');
});

test('the tag menu closed by a click elsewhere keeps the focus where the click put it', async () => {
  const env = await started();
  env.ctl.openMenu('s3'); env.ctl.takeFocus();
  env.ctl.closeMenu({ focus: false });
  assert.equal(env.ctl.ui.menu, null);
  assert.equal(env.ctl.takeFocus(), null);
});

test('the tag menu: a line with no look starts on the first look; another line\'s tag moves the menu there', async () => {
  const planned = clone(FIXTURE.data);
  const env = await started({ impl: { plan: async () => ({ planned: 0, pickId: null }) }, data: planned });
  env.ctl.openMenu('s7');
  assert.deepEqual(env.ctl.ui.menu, { lineId: 's7', active: 'face' });
  env.ctl.openMenu('s2');
  assert.equal(env.ctl.ui.menu.lineId, 's2');
});

test('the tag menu does not open on the phone, for an unknown line, or while a look is being saved', async () => {
  const phone = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  phone.ctl.openMenu('s3');
  assert.equal(phone.ctl.ui.menu, null);
  const env = await started();
  env.ctl.openMenu('nope');
  assert.equal(env.ctl.ui.menu, null);
  const d = deferred();
  env.impl.setLook = () => d.promise;
  const p = env.ctl.pickLook('s3', 'riso');
  env.ctl.openMenu('s2');
  assert.equal(env.ctl.ui.menu, null);
  d.resolve({ line: { ...clone(line(env, 's3')), look: 'riso', rev: 2 } });
  await p;
});

test('the focus hint of a look pick waits while the tag is disabled (saving) and is used once it can take the focus', async () => {
  const env = await started();
  const d = deferred();
  env.impl.setLook = () => d.promise;
  const p = env.ctl.pickLook('s3', 'riso');
  await settle();
  assert.equal(env.ctl.takeFocus(() => false), null, 'the tag is disabled while it saves: nothing to focus yet');
  d.resolve({});
  await p;
  assert.equal(env.ctl.takeFocus(() => true), '[data-tag="s3"]', 'the hint was kept for the redraw that enables the tag');
  assert.equal(env.ctl.takeFocus(() => true), null, 'and it is used once');
});

test('a focus hint for a control that never comes back is dropped when nothing is busy', async () => {
  const env = await started();
  env.ctl.openMenu('s3');
  env.ctl.closeMenu();
  assert.equal(env.ctl.takeFocus(() => false), null);
  assert.equal(env.ctl.takeFocus(() => true), null, 'no stale hint is left to steal the focus later');
});

test('a look pick: shown at once (his pick, a neutral frame), saved with the rev the screen saw, then the server\'s line replaces it', async () => {
  const env = await started();
  const before = line(env, 's3');
  const d = deferred();
  env.impl.setLook = () => d.promise;
  env.ctl.openMenu('s3');
  const p = env.ctl.pickLook('s3', 'riso');
  const mid = line(env, 's3');
  assert.deepEqual({ look: mid.look, source: mid.source, kind: mid.frame.kind }, { look: 'riso', source: 'owner', kind: 'none' });
  assert.equal(env.ctl.ui.lineBusy, 's3');
  assert.equal(env.ctl.ui.menu, null, 'the menu closes');
  assert.deepEqual(env.calls('setLook')[0], ['setLook', 'cnt_1', 's3', 'riso', before.rev]);
  d.resolve({ line: { ...clone(before), look: 'riso', source: 'owner', reason: '', pickId: null, rev: before.rev + 1, frame: { kind: 'sample', url: '/v5/looks/riso.jpg', text: null, real: false } } });
  await p;
  const after = line(env, 's3');
  assert.deepEqual({ look: after.look, rev: after.rev, kind: after.frame.kind }, { look: 'riso', rev: before.rev + 1, kind: 'sample' });
  assert.equal(env.ctl.ui.lineBusy, null);
  assert.equal(env.ctl.takeFocus(), '[data-tag="s3"]');
});

test('a look pick that fails: the old look and picture come back, with the server\'s plain message under that line', async () => {
  const env = await started({ impl: { setLook: async () => { throw apiError('Change this at the laptop. A phone can look but not change it.', { status: 403 }); } } });
  const before = clone(line(env, 's3'));
  await env.ctl.pickLook('s3', 'riso');
  assert.deepEqual(clone(line(env, 's3')), before);
  assert.equal(env.ctl.ui.lineErrors.s3, 'Change this at the laptop. A phone can look but not change it.');
  assert.equal(env.ctl.ui.lineBusy, null);
  await env.ctl.pickLook('s3', 'riso');
  assert.equal(env.calls('setLook').length, 2);
});

test('a look pick refused because another window changed the line: the message shows and the lines are read again', async () => {
  const env = await started({ impl: { setLook: async () => { throw apiError('This line\'s look changed in another window. Reload.', { status: 409 }); } } });
  const loads = env.calls('load').length;
  await env.ctl.pickLook('s3', 'riso');
  assert.equal(env.ctl.ui.lineErrors.s3, 'This line\'s look changed in another window. Reload.');
  assert.equal(env.calls('load').length, loads + 1);
});

test('a look pick that changes nothing (the look already there) only closes the menu; the phone and a busy line make no call', async () => {
  const env = await started();
  env.ctl.openMenu('s3');
  await env.ctl.pickLook('s3', 'screen');
  assert.equal(env.calls('setLook').length, 0);
  assert.equal(env.ctl.ui.menu, null);
  const phone = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  await phone.ctl.pickLook('s3', 'riso');
  assert.equal(phone.calls('setLook').length, 0);
  const d = deferred();
  env.impl.setLook = () => d.promise;
  const first = env.ctl.pickLook('s2', 'face');
  await env.ctl.pickLook('s3', 'riso');
  assert.equal(env.calls('setLook').length, 1, 'one save at a time');
  d.resolve({ line: { ...clone(line(env, 's2')), look: 'face', rev: 9 } });
  await first;
});

test('the arrow keys move the active look and the focus; Enter on that option is its own click (data-pick), so there is no separate pick-active call', async () => {
  const env = await started();
  env.ctl.openMenu('s3');
  env.ctl.moveMenu(1);
  assert.equal(env.ctl.ui.menu.active, 'clip');
  assert.equal(env.ctl.takeFocus(), '[data-pick="clip"]');
  assert.equal(env.ctl.pickActive, undefined);
  await env.ctl.pickLook('s3', 'clip');
  assert.deepEqual(env.calls('setLook')[0].slice(2, 4), ['s3', 'clip']);
});

test('Undo of the AI\'s looks: the lines it planned go back, "taken back" shows with the kept count, and the plan does NOT run again by itself', async () => {
  const env = await started();
  const plans = env.calls('plan').length;
  const undoId = env.ctl.state.lines.find((l) => l.pickId)?.pickId;
  assert.equal(undoId, 'pck_lookplan0001');
  await env.ctl.undo(undoId);
  assert.deepEqual(env.calls('undo')[0], ['undo', 'cnt_1', 'pck_lookplan0001']);
  assert.equal(env.ctl.ui.undone, true);
  assert.equal(env.ctl.ui.noteMessage, 'Looks taken back.');
  assert.ok(env.ctl.state.unplanned > 0);
  assert.equal(env.calls('plan').length, plans, 'no loop');
  assert.equal(env.ctl.viewUi().undone, true);
});

test('the "taken back" note goes away when every line has a look again (Plan looks again, or he picks them)', async () => {
  const env = await started();
  await env.ctl.undo('pck_lookplan0001');
  await env.ctl.plan();
  assert.equal(env.ctl.ui.undone, false);
  assert.equal(env.ctl.ui.noteMessage, '');
  assert.equal(env.ctl.state.unplanned, 0);
  const again = await started();
  await again.ctl.undo('pck_lookplan0001');
  again.ctl.state.lines.forEach(() => {});
  for (const l of again.ctl.state.lines.filter((x) => x.look === null)) await again.ctl.pickLook(l.lineId, 'face');
  assert.equal(again.ctl.state.unplanned, 0);
  assert.equal(again.ctl.viewUi().undone, false, 'nothing left to say');
});

test('an Undo that fails shows the plain reason and changes nothing; the phone makes no Undo call', async () => {
  const env = await started({ impl: { undo: async () => { throw apiError('Already undone', { status: 409 }); } } });
  await env.ctl.undo('pck_lookplan0001');
  assert.equal(env.ctl.ui.noteError, 'Already undone');
  assert.equal(env.ctl.ui.undone, false);
  const phone = await started({ data: { ...clone(FIXTURE.data), canWrite: false } });
  await phone.ctl.undo('pck_lookplan0001');
  assert.equal(phone.calls('undo').length, 0);
});

test('stop: nothing is drawn after the screen is closed', async () => {
  const env = makeEnv();
  const d = deferred();
  env.impl.load = () => d.promise;
  const start = env.ctl.start();
  env.ctl.stop();
  d.resolve({ looks: clone(FIXTURE.data), approved: false, scheduled: false });
  await start;
  await settle();
  assert.equal(env.redraws, 0);
  assert.equal(env.calls('plan').length, 0);
});
