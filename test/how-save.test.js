// "How it looks" (UI3 3.14, 3.15): every choice of the sheet as one new version and one render, the check that says what a
// press would start, and the two routes. Made-up videos only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planVideo, renderJobs, versionCount, callRoute } from './plan-hold-helpers.js';
import { addVersion } from '../src/content/store.js';
import { applyPresenter, setBroll } from '../src/content/presenter.js';
import { checkHow, saveHow } from '../src/content/how-save.js';
import { PLAN_WAIT, planApproved, planHash } from '../src/content/plan-approval.js';
import { createRouter } from '../src/web/http.js';
import { registerHow } from '../src/web/api-how.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { phoneBlocked } from '../src/web/phone.js';
import { nowIso } from '../src/core/util.js';

const asset = (db, contentId, id, kind) => {
  db.run("INSERT INTO assets (id, kind, path, original_name, origin, usage_rights, content_id, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owned', ?, ?)",
    id, kind, `made-up/${id}`, `${id}.mp4`, contentId, nowIso());
  return id;
};
const BIG = { kind: 'motion', motion: { type: 'big', value: '18 July' } };
const stock = (assetId) => ({ kind: 'stock', assetId });

/** A made-up video with his clip on screen, a card on line 2 and a stock clip on line 3. */
function cameraVideo(options = {}) {
  const v = planVideo({ name: 'how', ...options });
  const clip = asset(v.db, v.id, `ast_cam_${v.id}`, 'presenter_video');
  const made = asset(v.db, v.id, `ast_stock_${v.id}`, 'stock_video');
  const lines = v.pkg().scenes.map((s) => s.id);
  const withClips = setBroll(setBroll(v.pkg(), lines[1], BIG), lines[2], stock(made));
  addVersion(v.db, v.id, applyPresenter(withClips, { mode: 'camera', assetId: clip, focusY: 0.4, background: 'original', look: 'original' }), { createdBy: 'test' });
  return { ...v, clip, lines };
}

const press = (v, choice) => saveHow(v.db, v.settings, v.id, { versionId: v.version().id, ...choice });
const check = (v, choice) => checkHow(v.db, v.settings, v.id, { versionId: v.version().id, ...choice });
const nothingSaved = (v, act) => {
  const before = [versionCount(v.db, v.id), renderJobs(v.db, v.id).length];
  act();
  assert.deepEqual([versionCount(v.db, v.id), renderJobs(v.db, v.id).length], before, 'no version and no render');
};

test('one press with every choice: one new version and one render', () => {
  const v = cameraVideo();
  const [, card, clipLine] = v.lines;
  const before = versionCount(v.db, v.id);
  const saved = press(v, {
    presenter: { mode: 'camera', assetId: v.clip, focusY: 0.5 }, look: 'polish', splitOrder: 'clipTop', cardStyle: 'pink',
    layouts: { [card]: 'full' }, coldOpen: clipLine,
  });
  assert.equal(saved.queued, true);
  assert.deepEqual(saved.changed, ['presenter', 'look', 'splitOrder', 'cardStyle', 'layouts', 'coldOpen']);
  assert.equal(versionCount(v.db, v.id), before + 1);
  assert.equal(renderJobs(v.db, v.id).length, 1);
  const pkg = v.pkg();
  assert.deepEqual([pkg.presenter.focusY, pkg.presenter.look, pkg.presenter.splitOrder, pkg.presenter.assetId], [0.5, 'polish', 'clipTop', v.clip]);
  assert.equal(pkg.cardStyle, 'pink');
  assert.deepEqual([pkg.scenes[1].layout, pkg.scenes[1].shot], ['face', 'cutaway']);
  assert.deepEqual(pkg.coldOpen, { sceneId: clipLine });
  assert.equal(pkg.storyboard.scenes[1].by, 'owner', 'making the plan again keeps his choice');
});

test('a choice that is what the video has already changes nothing: no version, no render', () => {
  const v = cameraVideo();
  nothingSaved(v, () => {
    assert.deepEqual(press(v, {
      presenter: { mode: 'camera', assetId: v.clip, focusY: 0.4, background: 'original' }, look: 'original', cardStyle: 'auto',
      layouts: { [v.lines[1]]: 'half' }, coldOpen: 'auto',
    }), { unchanged: true });
  });
});

test('one choice that cannot be done keeps every other choice unsaved', () => {
  const v = cameraVideo();
  nothingSaved(v, () => {
    assert.throws(() => press(v, { cardStyle: 'neo', layouts: { [v.lines[0]]: 'full' } }), /no page or card/);
    assert.throws(() => press(v, { cardStyle: 'neo', coldOpen: v.lines[1] }), /cannot open the video/);
    assert.throws(() => press(v, { presenter: { mode: 'none' }, splitOrder: 'clipTop' }), /no presenter/);
  });
  assert.equal(v.pkg().cardStyle, undefined);
});

test('the sheet of an older version is refused', () => {
  const v = cameraVideo();
  nothingSaved(v, () => assert.throws(() => saveHow(v.db, v.settings, v.id, { versionId: 'ver_old', cardStyle: 'pink' }), /script changed/));
});

test('an approved video says to take the OK back, and saves nothing', () => {
  const v = cameraVideo();
  v.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", v.id);
  nothingSaved(v, () => assert.throws(() => press(v, { cardStyle: 'pink' }),
    (e) => e.status === 409 && e.message === 'This video has your OK' && /Take the OK back on Check/.test(e.hint)));
});

test('the check says what a press would start and saves nothing', () => {
  const v = cameraVideo();
  nothingSaved(v, () => {
    assert.deepEqual(check(v, { cardStyle: 'blue' }), { changed: ['cardStyle'], waitingFor: null, appVoice: false, endsPlanOk: false, approvalId: null, waitingPostIds: [], autoPost: false, paidVoice: false });
    assert.deepEqual(check(v, { cardStyle: 'auto' }), { unchanged: true });
  });
  assert.equal(v.db.get("SELECT COUNT(*) AS n FROM edit_decisions").n, 0, 'nothing is learned from a look');
});

test('"Nobody" on a video that lives from his voice says it waits for his voice recording', () => {
  const v = cameraVideo({ settingsPatch: { production: { voice: { provider: 'upload' } } } });
  const said = check(v, { presenter: { mode: 'none' } });
  assert.equal(said.waitingFor, 'your voice recording');
  const saved = press(v, { presenter: { mode: 'none' } });
  assert.equal(saved.waitingFor, 'your voice recording');
  assert.equal(renderJobs(v.db, v.id).length, 0);
});

test('"Nobody" with the app\'s voice chosen in Settings says the app\'s voice will speak', () => {
  const v = cameraVideo();
  assert.equal(check(v, { presenter: { mode: 'none' } }).appVoice, true);
});

test('an AI-voice video: a change of half or full ends the OK on the plan and waits for it again', () => {
  const v = planVideo({ name: 'how-ai', fullAi: true });
  const lines = v.pkg().scenes.map((s) => s.id);
  const card = setBroll(v.pkg(), lines[1], BIG);
  const clip = asset(v.db, v.id, `ast_av_${v.id}`, 'avatar_video');
  const onScreen = applyPresenter(card, { mode: 'avatar', assetId: clip, focusY: 0.4 });
  addVersion(v.db, v.id, { ...onScreen, storyboard: { ...onScreen.storyboard, approvedAt: null } }, { createdBy: 'test' });
  const stored = v.pkg();
  addVersion(v.db, v.id, { ...stored, storyboard: { ...stored.storyboard, approvedAt: nowIso(), approvedHash: planHash(stored) } }, { createdBy: 'test' });
  assert.equal(planApproved(v.pkg()), true);
  assert.equal(check(v, { cardStyle: 'pink' }).endsPlanOk, false, 'the card style is not part of the plan he approved');
  assert.equal(check(v, { layouts: { [lines[1]]: 'full' } }).endsPlanOk, true);
  assert.equal(planApproved(v.pkg()), true, 'a check ends nothing');
  const ai = planVideo({ name: 'how-ai-voice', fullAi: true, approved: 'hash' });
  const moved = setBroll(ai.pkg(), ai.pkg().scenes[1].id, BIG);
  addVersion(ai.db, ai.id, { ...moved, presenter: { mode: 'none', assetId: null } }, { createdBy: 'test' });
  const held = press(ai, { cardStyle: 'pink' });
  assert.equal(held.waitingFor, PLAN_WAIT, 'a plan without his OK is kept, not made');
  assert.equal(renderJobs(ai.db, ai.id).length, 0);
});

function router(db, settings) {
  const made = createRouter();
  const ctx = { db, getSettings: () => settings, secrets: { has: () => false }, log: { info() {}, warn() {} } };
  registerHow(made, ctx);
  registerPresenter(made, ctx);
  return made;
}

test('the routes: PUT saves, POST check saves nothing, a body without its version or with a wrong shape is refused', async () => {
  const v = cameraVideo();
  const app = router(v.db, v.settings);
  const url = `/api/content/${v.id}/how`;
  const versionId = v.version().id;
  for (const body of [{ cardStyle: 'pink' }, { versionId, layouts: [] }, { versionId, look: 7 }, { versionId, coldOpen: 'No Such Line!' }, { versionId, presenter: { focusY: 3 } }]) {
    const refused = await callRoute(app, 'PUT', url, body);
    assert.equal(refused.status, 422, JSON.stringify(body));
  }
  const before = versionCount(v.db, v.id);
  const checked = await callRoute(app, 'POST', `${url}/check`, { versionId, cardStyle: 'pink' });
  assert.deepEqual([checked.status, checked.data.changed, versionCount(v.db, v.id)], [200, ['cardStyle'], before]);
  const saved = await callRoute(app, 'PUT', url, { versionId, cardStyle: 'pink' });
  assert.deepEqual([saved.status, saved.data.changed, saved.data.queued, versionCount(v.db, v.id)], [200, ['cardStyle'], true, before + 1]);
});

test('the phone may not change how a video looks', () => {
  assert.equal(phoneBlocked('PUT', '/api/content/cnt_1/how'), true);
  assert.equal(phoneBlocked('POST', '/api/content/cnt_1/how/check'), true);
});

test('GET presenter also says the look and the camera layout a video starts with', async () => {
  const v = cameraVideo();
  const got = await callRoute(router(v.db, v.settings), 'GET', `/api/content/${v.id}/presenter`);
  assert.deepEqual([got.data.defaults.look, got.data.defaults.cameraLayout], [v.settings.presenter.look, v.settings.presenter.cameraLayout]);
});
