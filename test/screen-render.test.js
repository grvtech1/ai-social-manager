// Screen tutorial mode inside the render (src/media/screen-render.js): which file plays, the time map's filters, the
// zoom's boxes and what the render records. Pure: no FFmpeg, no OCR.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clickBoxesFor, idleNote, idlePlan, recordingTiming, screenAssets, screenKey, screenTimings, withScreenSource, zoomBoxes } from '../src/media/screen-render.js';

const settingsWith = (screenTutorial) => ({ production: { screenTutorial: { privacyBlur: true, alwaysBlur: [], idleSpeedUp: true, idleMaxSpeed: 6, stabilize: 'auto', followCursor: true, ...screenTutorial } } });
const rec = (id, extra = {}) => ({ id, kind: 'screen_recording', path: `C:/uploads/${id}.mp4`, sha256: `sha-${id}`, meta_json: null, original_name: `${id}.mp4`, ...extra });

test('screenAssets keeps each screen recording once and nothing else', () => {
  const a = rec('ast_a');
  const rows = [a, null, { id: 'ast_s', kind: 'stock_video' }, a, rec('ast_b')];
  assert.deepEqual(screenAssets(rows).map((r) => r.id), ['ast_a', 'ast_b']);
});

test('withScreenSource plays a screen recording from its clean copy, leaves everything else alone', () => {
  const screens = new Map([['ast_a', { path: 'C:/uploads/ast_a.clean-1234abcd.mp4', meta: {}, name: 'a.mp4' }]]);
  const src = { kind: 'media', asset: rec('ast_a') };
  const out = withScreenSource(src, screens);
  assert.equal(out.asset.path, 'C:/uploads/ast_a.clean-1234abcd.mp4');
  assert.equal(out.asset.id, 'ast_a', 'the asset keeps its id (QC and the privacy tick follow it)');
  assert.equal(src.asset.path, 'C:/uploads/ast_a.mp4', 'the original row is not changed');
  const stock = { kind: 'stock', asset: { id: 'ast_a', kind: 'stock_video', path: 'x.mp4' } };
  assert.equal(withScreenSource(stock, screens), stock);
  const unscanned = { kind: 'media', asset: rec('ast_z') };
  assert.equal(withScreenSource(unscanned, screens), unscanned);
  assert.equal(withScreenSource({ kind: 'visual', asset: null }, screens).asset, null);
});

test('screenKey: none without screen recordings; the switches and each file are in it, never the always-blur words', () => {
  assert.equal(screenKey([], settingsWith({})), null);
  const words = ['Asha Secretname', '98765 43210'];
  const key = screenKey([rec('ast_a')], settingsWith({ alwaysBlur: words }));
  assert.equal(key.idle, 6);
  assert.equal(key.follow, true);
  assert.deepEqual(key.files, ['unscanned']);
  assert.ok(!JSON.stringify(key).includes('Secretname') && !JSON.stringify(key).includes('98765'));
  assert.equal(screenKey([rec('ast_a')], settingsWith({ idleSpeedUp: false })).idle, 0);
  assert.equal(screenKey([rec('ast_a')], settingsWith({ followCursor: false })).follow, false);
});

const activity = [[0, 2, 'active'], [2, 10, 'idle'], [10, 14, 'active']];

test('idlePlan compresses the waiting first and keeps the average speed as factor', () => {
  assert.equal(idlePlan({ clipStart: 0, available: 14, duration: 8, activity: null, idleMax: 6, activeMax: 3 }), null);
  assert.equal(idlePlan({ clipStart: 0, available: 14, duration: 8, activity, idleMax: 1, activeMax: 3 }), null);
  const plan = idlePlan({ clipStart: 0, available: 14, duration: 8, activity, idleMax: 6, activeMax: 3 });
  assert.ok(plan, 'an 8 s idle stretch is compressible');
  assert.ok(plan.timeMap.length >= 3);
  assert.ok(plan.idleSaved > 4, `saved ${plan.idleSaved}`);
  assert.ok(Math.abs(plan.factor - plan.sourceSpan / 8) < 1e-9);
  assert.equal(plan.duration, 8);
  assert.equal(plan.cut, false);
});

test('idlePlan reads the scan on the file\'s clock: a part starting at 8 s compresses the loading at 8–18 s', () => {
  // Action 0–8 s (before the part), loading 8–18 s, action 18–20 s; the scene shows 8–20 s in 4 s.
  const fileActivity = [[0, 8, 'active'], [8, 18, 'idle'], [18, 20, 'active']];
  const plan = idlePlan({ clipStart: 8, available: 12, duration: 4, activity: fileActivity, idleMax: 6, activeMax: 3 });
  assert.ok(plan, 'the loading inside the part is compressible');
  const first = plan.timeMap[0];
  assert.equal(first.a, 0);
  assert.ok(first.b <= 0.36, `the part opens on the loading's 1× lead, not 8 s of action: ${JSON.stringify(first)}`);
  assert.ok(plan.timeMap.some((s) => s.s > 3), 'the loading plays fast');
  assert.ok(plan.idleSaved > 5, `saved ${plan.idleSaved}`);
});

test('recordingTiming: one speed without a map, the map through setpts with one', () => {
  assert.equal(recordingTiming({ clipStart: 1, factor: 2 }), 'trim=start=1.000,setpts=(PTS-STARTPTS)/2.0000');
  assert.equal(recordingTiming(null), 'trim=start=0.000,setpts=(PTS-STARTPTS)/1.0000');
  const plan = idlePlan({ clipStart: 0.5, available: 13.5, duration: 8, activity, idleMax: 6, activeMax: 3 });
  const f = recordingTiming(plan);
  // The expression's commas must sit inside its quotes, or FFmpeg would read them as new filters.
  assert.match(f, /^trim=start=0\.500:duration=\d+\.\d{3},setpts=PTS-STARTPTS,setpts='[^']+\/TB'$/);
});

test('zoomBoxes: a click leads; the change right after it is its result; times move to the edited clock', () => {
  const changes = [{ t: 1.0, x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2 }, { t: 3.2, x1: 0.5, y1: 0.5, x2: 0.6, y2: 0.6 }, { t: 9.0, x1: 0.7, y1: 0.7, x2: 0.8, y2: 0.8 }];
  const clicks = [{ t: 2.75, x1: 0.4, y1: 0.4, x2: 0.64, y2: 0.58, focus: true, click: true }];
  const boxes = zoomBoxes(changes, clicks);
  assert.deepEqual(boxes.map((b) => b.t), [1.0, 2.75, 9.0], 'the change 0.45 s after the click is its own result');
  const plan = idlePlan({ clipStart: 0, available: 14, duration: 8, activity, idleMax: 6, activeMax: 3 });
  const mapped = zoomBoxes(changes, [], plan);
  assert.equal(mapped.length, 3);
  for (let k = 1; k < mapped.length; k += 1) assert.ok(mapped[k].t >= mapped[k - 1].t, 'still in order');
  assert.ok(mapped.at(-1).t <= 8 + 1e-6, 'inside the scene');
  assert.equal(changes[2].t, 9.0, 'inputs are not changed');
});

test('clickBoxesFor keeps only his clicks inside the part, timed from its start', () => {
  assert.deepEqual(clickBoxesFor(null, { clipStart: 0, span: 5 }), []);
  const cursor = { w: 1920, h: 1080, path: [[0.5, 0.5, 0.5], [6, 0.5, 0.5]], clicks: [[0.5, 0.2, 0.2], [3, 0.6, 0.4], [12, 0.9, 0.9]] };
  const boxes = clickBoxesFor(cursor, { clipStart: 2, span: 6 });
  const realClicks = boxes.filter((b) => !b.dwell);
  assert.equal(realClicks.length, 1, 'only the click at 3 s is inside 2–8 s');
  assert.ok(realClicks[0].t < 1 + 1e-9 && realClicks[0].t >= 0, `timed from the part's start, a little ahead: ${realClicks[0].t}`);
});

test('idleNote mentions a real saving only, and never the word the fit check reads', () => {
  assert.equal(idleNote(null, 6), null);
  assert.equal(idleNote({ idleSaved: 0.2 }, 6), null);
  const note = idleNote({ idleSaved: 4.24 }, 6);
  assert.match(note, /4\.2 s/);
  assert.ok(!/cut/i.test(note));
});

test('screenTimings counts what is blurred by kind, what he kept, and says when a recording was never scanned', () => {
  const screens = new Map([
    ['ast_a', { name: 'a.mp4', meta: { privacy: { status: 'ok', items: [{ id: 'p1', kind: 'email', keep: false }, { id: 'p2', kind: 'email', keep: false }, { id: 'p3', kind: 'phone', keep: true }] }, clean: { sha: 'abc', blurred: 2, stabilized: true }, cursor: { clicks: [[1, 0.5, 0.5]] } } }],
    ['ast_b', { name: 'b.mp4', meta: null }],
  ]);
  const [a, b] = screenTimings(screens, { ast_a: 4.26 });
  assert.deepEqual({ ...a }, { assetId: 'ast_a', name: 'a.mp4', status: 'ok', frames: null, stale: false, items: 3, blurred: 2, kept: 1, kinds: { email: 2 }, cleanSha: 'abc', stabilized: true, idleSaved: 4.3, cursor: 1 });
  assert.equal(b.status, 'not_scanned');
  assert.equal(b.cleanSha, null);
  assert.equal(b.idleSaved, 0);
});
