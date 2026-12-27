// The hidden copy of a screen recording and his choices: a "hide it again" that arrives while the copy is being drawn is
// never lost, a choice made during a full scan is not written over, and the read says what a new copy draws again and
// whether the last scan still stands. Made-up details only; no FFmpeg, no OCR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { nowIso, parseJson } from '../src/core/util.js';
import { withJobContext } from '../src/core/job-context.js';
import { createRouter } from '../src/web/http.js';
import { registerScreen } from '../src/web/api-screen.js';
import * as screen from '../src/media/screen-analyze.js';

function runInJob(fn) {
  let released = false;
  const scope = { signal: new AbortController().signal, active: true, ownsLease: () => !released };
  const out = withJobContext(scope, fn);
  if (out && typeof out.then === 'function') return out.finally(() => { released = true; });
  released = true;
  return out;
}

const EMAIL = { id: 'p1', kind: 'email', label: 'a•••@example.com', vk: 'v1', t0: 1, t1: 2, keys: [] };
const PHONE = { id: 'p2', kind: 'phone', label: '98••••••10', vk: 'v2', t0: 3, t1: 4, keys: [] };
const choice = (item) => ({ kind: item.kind, vk: item.vk });

let count = 0;
function setup({ keep = [], items = [EMAIL, PHONE], contentId = null, meta = true } = {}) {
  count += 1;
  const db = freshDb('redraw');
  const settings = settingsFor(db, { production: { screenTutorial: { privacyBlur: true } } });
  const id = `ast_redraw${count}`;
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'made up');
  const stored = {
    v: screen.SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts: screen.optsHash(settings), at: nowIso(),
    video: { w: 1280, h: 720, duration: 9, fps: 30 }, keep,
    privacy: { status: 'ok', frames: 4, items: items.map((it) => ({ ...it, keep: screen.isKept(keep, it) })), blurs: [] },
    clean: null,
  };
  runInJob(() => db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, content_id, created_at, meta_json) VALUES (?, 'screen_recording', ?, 'sha1', 'user_upload', 'owned', 'rec.mp4', ?, ?, ?)",
    id, file, contentId, nowIso(), meta ? JSON.stringify({ screen: stored }) : null,
  ));
  const read = () => db.get('SELECT * FROM assets WHERE id = ?', id);
  const sc = () => parseJson(read().meta_json, {}).screen;
  const choose = (list) => runInJob(() => db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ screen: { ...sc(), keep: list } }), id));
  return { db, settings, id, read, sc, choose };
}

/** The blur of a fake encode: one window for each item that is not marked "not private". */
const blurWindows = (items, { keep }) => items.filter((it) => !screen.isKept(keep, it)).map((it) => ({ item: it.id }));

function deps(onEncode) {
  const drawn = [];
  return {
    drawn,
    blurWindows,
    blurGraph: (windows) => { drawn.push(windows.map((w) => w.item)); return ''; },
    ffmpeg: async (args) => {
      fs.writeFileSync(args.at(-1), `drawn ${drawn.length}`);
      await onEncode?.(drawn.length);
    },
  };
}

const redraw = (kit, fake) => runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: kit.settings, deps: fake, reblur: true }));

test('a "hide it again" chosen while the copy is being drawn is drawn too, not written over', async () => {
  const kit = setup({ keep: [choice(EMAIL), choice(PHONE)] });
  // First press: hide the phone number. While that copy is drawn, the second press: hide the address.
  kit.choose([choice(EMAIL)]);
  const fake = deps((n) => { if (n === 1) kit.choose([]); });
  await redraw(kit, fake);
  assert.deepEqual(fake.drawn, [['p2'], ['p1', 'p2']]);
  assert.deepEqual(kit.sc().keep, [], 'his last choice stands');
  assert.deepEqual(kit.sc().privacy.items.map((it) => it.keep), [false, false]);
  assert.equal(kit.sc().clean.blurred, 2);
});

test('with no new choice the copy is drawn once', async () => {
  const kit = setup({ keep: [choice(PHONE)] });
  const fake = deps();
  await redraw(kit, fake);
  assert.deepEqual(fake.drawn, [['p1']]);
});

test('a choice made while the recording is being looked through is kept and drawn', async () => {
  const kit = setup();
  const fake = {
    ...deps(),
    probe: async () => ({ streams: [{ codec_type: 'video', width: 1280, height: 720, r_frame_rate: '30/1' }], format: { duration: '9' } }),
    cameraScore: async () => ({ score: 0, camera: false }),
    activityOf: async () => ({ fps: 4, samples: [] }),
    activitySegments: () => [[0, 9, 'active']],
    ocrAvailable: async () => true,
    ocrFrames: async () => [],
    scanPages: async () => { kit.choose([choice(EMAIL)]); return { samples: [], read: 3 }; },
    privacyTracks: () => [EMAIL, PHONE],
  };
  await runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: kit.settings, deps: fake, force: true }));
  assert.deepEqual(kit.sc().keep, [choice(EMAIL)]);
  assert.deepEqual(kit.sc().privacy.items.map((it) => it.keep), [true, false]);
  assert.deepEqual(fake.drawn.at(-1), ['p2']);
});

function video(db, id, state) {
  runInJob(() => {
    db.run("INSERT INTO content_items (id, title, language, state, created_at, updated_at) VALUES (?, 'A made-up video', 'en', ?, ?, ?)", id, state, nowIso(), nowIso());
    db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'h', 'test', ?)", `${id}_v1`, id, nowIso());
  });
}

test('what a new copy draws again: the recording\'s own video, never an approved, scheduled or posted one', () => {
  const kit = setup({ contentId: 'cnt_redraw' });
  video(kit.db, 'cnt_redraw', 'draft');
  assert.deepEqual(screen.screenRerenderTarget(kit.db, kit.id), { video: { id: 'cnt_redraw', title: 'A made-up video' }, again: true, versionId: 'cnt_redraw_v1' });
  for (const state of ['approved', 'scheduled', 'uploading', 'published']) {
    runInJob(() => kit.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, 'cnt_redraw'));
    assert.equal(screen.screenRerenderTarget(kit.db, kit.id).again, false, state);
  }
  const free = setup();
  assert.deepEqual(screen.screenRerenderTarget(free.db, free.id), { video: null, again: false, versionId: null });
});

async function get(kit) {
  const router = createRouter();
  registerScreen(router, { db: kit.db, getSettings: () => settingsFor(kit.db), log: null });
  const match = router.match('GET', `/api/assets/${kit.id}/screen`);
  let body;
  await match.handler({}, { writeHead() {}, end(value) { body = JSON.parse(value); } }, match.params);
  return body.data;
}

test('the read says when the last scan was made with other settings, and what is drawn again', async () => {
  const kit = setup({ contentId: 'cnt_stale' });
  video(kit.db, 'cnt_stale', 'approved');
  const before = await get(kit);
  assert.equal(before.stale, false);
  assert.deepEqual(before.redraw, { video: { id: 'cnt_stale', title: 'A made-up video' }, again: false });
  settingsFor(kit.db, { production: { screenTutorial: { alwaysBlur: ['Zebra Depot'] } } });
  const after = await get(kit);
  assert.equal(after.stale, true, 'a word added since was never searched for');
  assert.ok(!JSON.stringify(after).includes('Zebra'), 'his words never leave the server');
  const none = setup({ meta: false });
  assert.equal((await get(none)).stale, false, 'no scan at all is "not looked through", not "out of date"');
});
