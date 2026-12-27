// The press of "How it looks": what he is asked first and what is sent. The actions with made-up calls; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPress } from '../public/v5/features/how/how.actions.js';
import { screenOf, choose, startDraft } from '../public/v5/features/how/how.model.js';

const screen = () => screenOf('cnt_1', {
  presenter: {
    presenter: { mode: 'camera', assetId: 'cam1', focusY: 0.4 },
    defaults: { focusY: 0.4, presenterHeight: 820, background: 'original', look: 'polish', cameraLayout: 'face' },
    scenes: [],
    files: { camera: [{ id: 'cam1', original_name: 'made-up.mp4', url: '/files/made-up/cam1' }], photo: [], avatar: [] },
  },
  plan: { versionId: 'ver_1', canWrite: true, video: {}, splitOrder: { now: 'faceTop' }, cardStyle: { chosen: 'auto', autoLabel: 'Blue & White' } },
  cold: { coValue: 'off', mode: 'auto', suggestion: null, options: [] },
  editor: null,
});
const PLAIN = Object.freeze({ changed: ['cardStyle'], waitingFor: null, appVoice: false, endsPlanOk: false, approvalId: null, waitingPostIds: [], autoPost: false, paidVoice: false });
const failed = (code, status, message = code) => Object.assign(new Error(message), { code, status });

/** The route's handle with the answers given here. `log` = every call, in order. */
function pageWith({ check = PLAIN, draft = { dirty: false, stale: false, rev: 3 }, save = async () => ({ versionNo: 2, queued: true }), checks = [] } = {}) {
  const log = [];
  const sc = screen();
  let state = { screen: sc, draft: choose(sc, startDraft(sc), 'cardStyle', 'pink'), ui: { check, checkError: '', saving: false, saveError: '', asking: false, done: null, toEdit: false } };
  const calls = {
    check: async () => { log.push(['check']); return checks.shift() ?? check; },
    save: async (id, body) => { log.push(['save', body]); return save(body); },
    draft: async () => { log.push(['draft']); if (draft instanceof Error) throw draft; return draft; },
    draftReset: async (id, rev) => { log.push(['draftReset', rev]); },
  };
  const press = createPress({
    id: 'cnt_1', calls, gone: () => false, get: () => state, somethingChanged: () => true,
    setUi: (patch) => { state = { ...state, ui: { ...state.ui, ...patch } }; },
    reload: async (said) => { log.push(['reload', said]); state = { ...state, ui: { ...state.ui, saving: false } }; },
  });
  return { press, log, ui: () => state.ui, names: () => log.map((c) => c[0]) };
}
const sent = (page) => page.log.find((c) => c[0] === 'save')[1];

test('with nothing to lose the press saves at once and names no OK', async () => {
  const page = pageWith();
  await page.press.use();
  assert.equal(page.ui().asking, false);
  assert.ok(page.names().includes('save'));
  assert.equal('expectedApprovalId' in sent(page), false);
});

test('an OK and a waiting post are asked about first; only the yes sends them', async () => {
  const page = pageWith({ check: { ...PLAIN, approvalId: 'apr_1', waitingPostIds: ['pst_1'] } });
  await page.press.use();
  assert.deepEqual([page.ui().asking, page.names().includes('save')], [true, false]);
  await page.press.save();
  assert.deepEqual([sent(page).expectedApprovalId, sent(page).expectedWaitingPostIds], ['apr_1', ['pst_1']]);
});

test('an OK given meanwhile: the server refuses, the check is read again and he is asked', async () => {
  const later = { ...PLAIN, approvalId: 'apr_2', waitingPostIds: [] };
  const page = pageWith({ save: async () => { throw failed('approval_changed', 409); }, checks: [later] });
  await page.press.use();
  assert.deepEqual([page.ui().asking, page.ui().saving, page.ui().check.approvalId], [true, false, 'apr_2']);
  assert.equal(page.names().includes('reload'), false);
});

test('unsaved work on Edit is read right before the save: it stops the press and links to Edit', async () => {
  const page = pageWith({ draft: { dirty: true, stale: false, rev: 4 } });
  await page.press.use();
  assert.equal(page.names().includes('save'), false);
  assert.deepEqual([page.ui().saving, page.ui().toEdit], [false, true]);
  assert.match(page.ui().saveError, /changes in Edit that are not saved/);
});

test('saved work that cannot be read stops the press too', async () => {
  const page = pageWith({ draft: failed('server_error', 500, 'The app had a problem.') });
  await page.press.use();
  assert.equal(page.names().includes('save'), false);
  assert.ok(page.ui().saveError);
});

test('a clean draft is put on the new version, so Edit is not locked after the press', async () => {
  const page = pageWith();
  await page.press.use();
  assert.deepEqual(page.names().filter((n) => n !== 'check'), ['draft', 'save', 'draftReset', 'reload']);
  assert.equal(page.log.find((c) => c[0] === 'draftReset')[1], 3);
});

test('a video Edit refuses to open keeps nothing of his there: the press goes on', async () => {
  const page = pageWith({ draft: failed('conflict', 409) });
  await page.press.use();
  assert.ok(page.names().includes('save'));
});

test('a new video that may post itself, or costs credits, is asked about first', async () => {
  for (const warned of [{ autoPost: true }, { paidVoice: true }]) {
    const page = pageWith({ check: { ...PLAIN, ...warned } });
    await page.press.use();
    assert.deepEqual([page.ui().asking, page.names().includes('save'), page.names().includes('draft')], [true, false, false], JSON.stringify(warned));
    await page.press.save();
    assert.ok(page.names().includes('save'), 'his yes sends it');
  }
});
