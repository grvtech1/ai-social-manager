// UI3, Script screen, "Earlier versions": the controller, and the same controller on the app's real routes. Looking writes nothing; a version comes
// back only after his Yes to a question that is still true; unsaved changes in Edit stop it; a clean Edit draft that fell behind is no obstacle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiError, clone, FIXTURE, makeEnv, settle } from './v5-script-ctl-helpers.js';
import { call, setup, WORDS } from './line-edit-helpers.js';
import { contentDetail, currentVersion } from '../src/content/store.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { isWorking } from '../src/content/working.js';
import { registerEditor } from '../src/web/api-editor.js';
import { getSettings } from '../src/core/settings.js';
import { loadScript, scriptApi } from '../public/v5/features/script/script.api.js';
import { createScriptController } from '../public/v5/features/script/script.controller.js';
import { clickAction, keyAction, askingOf, focusSelector, runAction } from '../public/v5/features/script/script.events.js';
import { OLD as O } from '../public/v5/strings/en.script-tries.js';
import { WRITE } from '../public/v5/strings/en.write.js';

const row = (id, no) => Object.freeze({ id, no, by: 'you', what: 'x', at: '2026-12-26T15:44:00.000Z', hadOk: false, refused: false });
const video = (over = {}) => ({ state: 'scripted', working: false, finished: false, ownClips: [], versions: [row('ver_fixture01', 2), row('ver_1', 1)], ...over });
const OLD_PACKAGE = { id: 'ver_1', package: { scenes: [{ narration: 'Purani line ek.' }, { narration: 'Purani line do.' }] } };

/** The Script controller in the fake world, with the calls of this part and a video page that can change under it. */
async function world(over = {}) {
  const env = makeEnv(over);
  env.video = video(over.video);
  env.log2 = [];
  const answers = { version: async () => clone(OLD_PACKAGE), draft: async () => ({ rev: 5, dirty: false, stale: false }), draftReset: async () => ({ rev: 6, dirty: false, stale: false }), restore: async () => { env.data.versionId = 'ver_new'; env.video = video({ versions: [row('ver_new', 3), ...env.video.versions] }); return { version: { version_no: 3 }, job: { id: 'job_1' } }; }, ...over.answers };
  const calls = Object.fromEntries(Object.entries(answers).map(([name, fn]) => [name, async (...args) => { env.log2.push([name, ...args]); return fn(...args); }]));
  env.ctl = createScriptController({
    id: 'cnt_1', calls, redraw: () => { env.redraws += 1; }, timers: { set: () => 1, clear: () => {} }, go: () => {}, pollMs: 1, maxPolls: 1,
    load: async () => { if (env.down) throw apiError('The app did not answer'); return { looks: clone(env.data), approved: env.approved, scheduled: env.scheduled, video: env.video }; },
  });
  env.did = (name) => env.log2.filter(([n]) => n === name);
  await env.ctl.start();
  await settle();
  return env;
}
const planned = () => { const data = clone(FIXTURE.data); data.lines = data.lines.map((l) => ({ ...l, look: l.look ?? 'face' })); data.unplanned = 0; return data; };
const looking = async (over = {}) => {
  const env = await world({ data: planned(), ...over });
  env.ctl.oldToggle();
  await env.ctl.oldLook('ver_1');
  return env;
};
const asked = async (over) => { const env = await looking(over); env.ctl.oldAsk(); return env; };

test('spread the pile, look at one, close it: only reads; the focus follows', async () => {
  const env = await looking();
  assert.deepEqual(env.log2, [['version', 'cnt_1', 'ver_1']]);
  assert.deepEqual(env.ctl.ui.old.script.lines, ['Purani line ek.', 'Purani line do.']);
  assert.equal(env.ctl.takeFocus(), '[data-hold="oldv"]');
  await env.ctl.oldLook('ver_1'); // the same button now says Close
  assert.equal(env.ctl.ui.old.id, null);
  assert.equal(env.ctl.takeFocus(), '[data-old-look="ver_1"]');
  env.ctl.oldToggle();
  assert.equal(env.ctl.ui.old.open, false);
  await env.ctl.oldLook('ver_none');
  assert.equal(env.did('version').length, 1, 'a version that is not in the pile is not asked for');
});

test('a version that cannot be opened: said in plain words, and the pile stays usable', async () => {
  const env = await looking({ answers: { version: async () => { throw apiError('Version not found', { status: 404 }); } } });
  assert.equal(env.ctl.ui.old.error, 'Could not open version 1. Version not found');
  assert.equal(env.ctl.ui.old.busy, '');
});

test('Bring it back asks first and sends nothing; Keep sends nothing; Yes sends the draft revision and the version, once', async () => {
  const env = await asked();
  assert.equal(env.ctl.ui.old.step, 'warn');
  assert.equal(env.ctl.takeFocus(), '[data-hold="old"]');
  env.ctl.oldKeep();
  assert.equal(env.ctl.ui.old.step, 'look');
  assert.equal(env.ctl.takeFocus(), '[data-old="back"]');
  assert.equal(env.did('restore').length, 0);
  env.ctl.oldAsk();
  await Promise.all([env.ctl.oldConfirm(), env.ctl.oldConfirm()]);
  assert.deepEqual(env.did('restore'), [['restore', 'cnt_1', { rev: 5, versionId: 'ver_1' }]]);
  assert.equal(env.did('draftReset').length, 0);
  assert.equal(env.ctl.ui.old.message, `Version 1 is back in use.${O.preview}`);
  assert.equal(env.ctl.ui.old.id, null);
  assert.equal(env.ctl.ui.old.open, true, 'the pile stays spread, with the new version on top');
  assert.equal(env.ctl.takeFocus(), '[data-old="toggle"]');
});

test('the OK or a post that came while the question was open: nothing is sent, the question is asked again with what is true now', async () => {
  const env = await asked();
  env.approved = true; env.scheduled = true;
  await env.ctl.oldConfirm();
  assert.equal(env.did('restore').length + env.did('draft').length, 0);
  assert.equal(env.ctl.ui.old.error, O.changed);
  assert.equal(env.ctl.ui.old.step, 'warn');
  await env.ctl.oldConfirm();
  assert.equal(env.did('restore').length, 1, 'the second Yes was to the full question');
  assert.ok(env.ctl.ui.old.message.endsWith(`${O.okBack}${O.postStopped}`));
});

test('another version in use by now: asked again; when it is the very one he looks at, the sheet closes and says so', async () => {
  const env = await asked();
  env.data.versionId = 'ver_1';
  await env.ctl.oldConfirm();
  assert.equal(env.did('restore').length, 0);
  assert.equal(env.ctl.ui.old.id, null);
  assert.equal(env.ctl.ui.old.message, O.changedSince);
});

test('unsaved changes in Edit stop it, with the way to Edit; a clean draft that fell behind is put on the version in use first', async () => {
  const dirty = await asked({ answers: { draft: async () => ({ rev: 5, dirty: true, stale: true }) } });
  await dirty.ctl.oldConfirm();
  assert.equal(dirty.ctl.ui.old.error, O.unsaved);
  assert.equal(dirty.ctl.ui.old.toEdit, true);
  assert.equal(dirty.did('draftReset').length + dirty.did('restore').length, 0, 'his work in Edit is not touched');
  const stale = await asked({ answers: { draft: async () => ({ rev: 5, dirty: false, stale: true }) } });
  await stale.ctl.oldConfirm();
  assert.deepEqual(stale.log2.slice(-2).map((c) => [c[0], c[2]]), [['draftReset', 5], ['restore', { rev: 6, versionId: 'ver_1' }]]);
});

test('while the app works on the video nothing is sent and it says to wait; a refusal for the same reason says the same', async () => {
  const env = await asked();
  env.video = video({ working: true });
  await env.ctl.oldConfirm();
  assert.equal(env.did('draft').length, 0);
  assert.equal(env.ctl.ui.old.error, O.working);
  const late = await asked({ answers: { restore: async () => { late.video = video({ working: true }); throw apiError('This video still has an edit or render in progress', { status: 409, hint: 'Wait for that job to finish before applying this draft.' }); } } });
  await late.ctl.oldConfirm();
  assert.equal(late.ctl.ui.old.error, O.working);
  assert.equal(late.ctl.ui.old.step, 'warn');
});

test('another refusal keeps the server\'s sentence; a lost reply is looked up: done when the version changed, else "no clear reply"', async () => {
  const no = await asked({ answers: { restore: async () => { throw apiError('The finished file is gone', { status: 409 }); } } });
  await no.ctl.oldConfirm();
  assert.equal(no.ctl.ui.old.error, 'It was not brought back. The finished file is gone');
  const lost = (went) => async () => { if (went) env2.data.versionId = 'ver_new'; throw Object.assign(new Error('timeout'), { code: 'timeout', status: 0 }); };
  let env2 = await asked({ answers: { restore: lost(true) } });
  await env2.ctl.oldConfirm();
  assert.equal(env2.ctl.ui.old.message, 'Version 1 is back in use.');
  env2 = await asked({ answers: { restore: lost(false) } });
  await env2.ctl.oldConfirm();
  assert.equal(env2.ctl.ui.old.error, WRITE.unknown);
});

test('the video page cannot be read again after Yes: nothing is sent; a posted video and the phone get no question', async () => {
  const env = await asked();
  env.down = true;
  await env.ctl.oldConfirm();
  assert.equal(env.did('draft').length, 0);
  assert.equal(env.ctl.ui.old.error, 'The app did not answer');
  const posted = await asked({ video: { state: 'published' } });
  assert.equal(posted.ctl.ui.old.step, 'look');
  const phone = await asked({ data: { ...planned(), canWrite: false } });
  assert.equal(phone.ctl.ui.old.step, 'look');
});

test('the presses: each control has its action and keeps the focus; Escape keeps the script; Next waits while it works', async () => {
  const el = (dataset) => ({ dataset, disabled: false });
  const types = Object.fromEntries(['toggle', 'all', 'close', 'back', 'confirm', 'cancel'].map((v) => [v, clickAction(el({ old: v })).type]));
  assert.deepEqual(types, { toggle: 'oldToggle', all: 'oldAll', close: 'oldClose', back: 'oldAsk', confirm: 'oldConfirm', cancel: 'oldKeep' });
  assert.deepEqual(clickAction(el({ oldLook: 'ver_1' })), { type: 'oldLook', id: 'ver_1' });
  assert.equal(clickAction(el({ old: 'nonsense' })), null);
  assert.equal(focusSelector(el({ oldLook: 'ver_1' })), '[data-old-look="ver_1"]');
  const env = await asked();
  assert.equal(askingOf(env.ctl.ui), 'old');
  const key = keyAction({ key: 'Escape' }, { menuOpen: false, asking: 'old' });
  await runAction(env.ctl, key);
  assert.equal(env.ctl.ui.old.step, 'look');
});

// ---- the same controller on the app's real routes ----

async function realWorld() {
  const f = setup();
  registerEditor(f.router, { db: f.db, getSettings: () => getSettings(f.db) });
  const id = f.item.id;
  const calls = [];
  const api = async (method, path, body) => {
    calls.push(`${method} ${path.replace(id, 'ID')}`);
    if (method === 'GET' && path === `/api/content/${id}`) return { ...contentDetail(f.db, id), working: isWorking(f.db, id) };
    if (method === 'GET' && path.includes('/versions/')) { const v = f.db.get('SELECT * FROM content_versions WHERE id = ?', path.split('/').at(-1)); return { ...v, package: JSON.parse(v.package_json) }; }
    const r = await call(f.router, method, path, body);
    if (r.body.ok) return r.body.data;
    throw Object.assign(new Error(r.body.error.message), { ...r.body.error, status: r.status });
  };
  const ctl = createScriptController({ id, load: () => loadScript(api, id), calls: scriptApi(api), redraw: () => {}, timers: { set: () => 1, clear: () => {} }, go: () => {}, pollMs: 1, maxPolls: 1 });
  await ctl.reload();
  const jobsDone = () => f.db.run("UPDATE jobs SET status = 'succeeded'");
  const bringBack = async (versionId) => { if (!ctl.ui.old.open) ctl.oldToggle(); await ctl.oldLook(versionId); ctl.oldAsk(); await ctl.oldConfirm(); };
  return { ...f, id, ctl, calls, jobsDone, bringBack, now: () => currentVersion(f.db, id) };
}

test('on the real routes: a line is changed, the render is done, and the version before comes back word for word as a new version', async () => {
  const w = await realWorld();
  const first = w.now();
  getEditorDraft(w.db, w.id); // Edit was opened once: its draft has no change and follows the next version by itself
  await w.edit('s2', WORDS);
  await w.ctl.reload();
  const versions = w.versions();
  await w.bringBack(first.id); // the render of the new words still waits
  assert.equal(w.ctl.ui.old.error, O.working);
  assert.equal(w.versions(), versions);
  w.jobsDone();
  await w.ctl.oldConfirm();
  assert.equal(w.ctl.ui.old.error, '');
  assert.match(w.ctl.ui.old.message, /^Version \d+ is back in use\./);
  assert.equal(w.versions(), versions + 1);
  assert.deepEqual(w.now().package.scenes.map((s) => s.narration), first.package.scenes.map((s) => s.narration));
  assert.equal(w.now().change_note, `Restored version ${first.version_no}`);
  assert.ok(!w.calls.includes('POST /api/content/ID/editor/reset'), 'the clean draft followed by itself: no Reset was needed');
  assert.equal(getEditorDraft(w.db, w.id).stale, false);
});

test('on the real routes: changes in Edit that are not saved are kept, and the old version does not come back over them', async () => {
  const w = await realWorld();
  const first = w.now();
  await w.edit('s2', WORDS);
  w.jobsDone();
  const draft = getEditorDraft(w.db, w.id);
  commandEditorDraft(w.db, w.id, draft.rev, { type: 'point.move', sceneId: 's3', toIndex: 1 });
  await w.ctl.reload();
  const versions = w.versions();
  await w.bringBack(first.id);
  assert.equal(w.ctl.ui.old.error, O.unsaved);
  assert.equal(w.versions(), versions);
  assert.equal(getEditorDraft(w.db, w.id).dirty, true, 'his changes are still there');
});
