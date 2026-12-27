// A hidden copy that is not what he chose is never played, and the original is never put in its place: a redraw that
// failed, a copy that is gone, a press on a list that was made again. Made-up details only; no FFmpeg, no OCR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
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
const AT = '2026-12-01T10:00:00.000Z';

let count = 0;
/** A recording with a stored look through. `shown` = the ids the drawn copy leaves visible; `copy`: false none, 'gone' named but not on disk. */
function setup({ keep = [], shown = [], copy = true, blurs, packed = false } = {}) {
  count += 1;
  const db = freshDb('drawn');
  const settings = settingsFor(db, { production: { screenTutorial: { privacyBlur: true } } });
  const id = `ast_drawn${count}`;
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'the original');
  const hidden = 2 - shown.length;
  const copyFile = path.join(paths.uploads, `${id}.clean-0000abcd.mp4`);
  if (copy === true) fs.writeFileSync(copyFile, 'the hidden copy');
  const items = [EMAIL, PHONE].map((it) => ({ ...it, keep: shown.includes(it.id) }));
  const stored = {
    v: screen.SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts: screen.optsHash(settings), at: AT,
    video: { w: 1280, h: 720, duration: 9, fps: 30 },
    privacy: { status: 'ok', frames: 4, items, blurs: blurs ?? items.filter((it) => !it.keep).map((it) => ({ item: it.id })) },
    clean: copy && hidden ? { file: copyFile, sha: 'c1', blurred: hidden, stabilized: false, ...(packed ? { shipped: true } : {}) } : null,
    ...(packed ? { packed: true } : { keep }),
  };
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at, meta_json) VALUES (?, 'screen_recording', ?, 'sha1', 'user_upload', 'owned', 'rec.mp4', ?, ?)",
    id, file, nowIso(), JSON.stringify({ screen: stored }),
  );
  const read = () => db.get('SELECT * FROM assets WHERE id = ?', id);
  const sc = () => parseJson(read().meta_json, {}).screen;
  const choose = (list) => runInJob(() => db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ screen: { ...sc(), keep: list } }), id));
  return { db, settings, id, file, copyFile, read, sc, choose };
}

const source = (kit) => screen.screenSourcePath(kit.read(), kit.settings);
const NOT_READY = /hidden copy/;

const blurWindows = (items, { keep }) => items.filter((it) => !screen.isKept(keep, it)).map((it) => ({ item: it.id }));

function deps(onEncode) {
  const drawn = [];
  return {
    blurWindows,
    blurGraph: (windows) => { drawn.push(windows.map((w) => w.item)); return ''; },
    ffmpeg: async (args) => {
      await onEncode?.(drawn.length);
      fs.writeFileSync(args.at(-1), `drawn ${drawn.length}`);
    },
  };
}

const looking = (kit, fake) => ({
  ...fake,
  probe: async () => ({ streams: [{ codec_type: 'video', width: 1280, height: 720, r_frame_rate: '30/1' }], format: { duration: '9' } }),
  cameraScore: async () => ({ score: 0, camera: false }),
  activityOf: async () => ({ fps: 4, samples: [] }),
  activitySegments: () => [[0, 9, 'active']],
  ocrAvailable: async () => true,
  ocrFrames: async () => [],
  privacyTracks: () => [EMAIL, PHONE],
});

async function press(kit, itemId, body) {
  const router = createRouter();
  registerScreen(router, { db: kit.db, getSettings: () => kit.settings, log: null });
  const match = router.match('POST', `/api/assets/${kit.id}/screen/items/${itemId}`);
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headers = {};
  let reply;
  try {
    await runInJob(() => match.handler(req, { writeHead() {}, end(value) { reply = JSON.parse(value); } }, match.params));
  } catch (err) {
    return { status: err.status, message: err.message };
  }
  return { status: 200, data: reply.data };
}
const jobs = (kit) => kit.db.all("SELECT * FROM jobs WHERE type = 'screen.analyze'");

test('"hide it again" whose copy was never drawn: the old copy that shows it is not played, nor the original', () => {
  const kit = setup({ keep: [], shown: ['p1'] });
  assert.equal(screen.screenMeta(kit.read(), kit.settings), null);
  assert.throws(() => source(kit), NOT_READY);
});

test('"not private" that is not drawn yet hides more than asked: the copy stands until the next look', () => {
  const kit = setup({ keep: [choice(EMAIL)], shown: [] });
  assert.equal(screen.screenMeta(kit.read(), kit.settings), null);
  assert.equal(source(kit), kit.copyFile);
});

test('a copy drawn as he chose plays; a cloud bundle carries no choices and its copy is not refused', () => {
  const drawn = setup({ keep: [choice(EMAIL)], shown: ['p1'] });
  assert.ok(screen.screenMeta(drawn.read(), drawn.settings));
  assert.equal(source(drawn), drawn.copyFile);
  const cloud = setup({ shown: ['p1'], copy: 'gone', packed: true });
  assert.equal(source(cloud), cloud.file, 'in the cloud the packed copy is the file itself');
});

test('a second "hide it again" after a failed redraw is taken and drawn, not answered "unchanged"', async () => {
  const kit = setup({ keep: [], shown: ['p1'] });
  const res = await press(kit, 'p1', { keep: false, at: AT });
  assert.deepEqual([res.status, res.data.unchanged, res.data.queued], [200, undefined, true]);
  assert.equal(jobs(kit).length, 1);
  const same = await press(setup({ keep: [], shown: [] }), 'p1', { keep: false, at: AT });
  assert.equal(same.data.unchanged, true, 'drawn and chosen alike: nothing to do');
});

test('a choice made during a full look whose redraw then fails leaves a copy that is not played', async () => {
  const kit = setup({ keep: [choice(EMAIL)], shown: ['p1'] });
  const fake = looking(kit, deps((n) => { if (n === 2) throw new Error('made-up encode failure'); }));
  fake.scanPages = async () => { kit.choose([]); return { samples: [], read: 3 }; };
  await assert.rejects(runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: kit.settings, deps: fake, force: true })), /made-up encode failure/);
  assert.deepEqual(kit.sc().keep, []);
  assert.ok(fs.existsSync(kit.sc().clean.file), 'the copy the record names is there');
  assert.throws(() => source(kit), NOT_READY);
});

test('round two of a redraw fails: the record names the copy of round one, which is still there', async () => {
  const kit = setup({ keep: [choice(EMAIL), choice(PHONE)], shown: ['p1', 'p2'], copy: false });
  kit.choose([choice(EMAIL)]);
  const fake = deps((n) => {
    if (n === 1) kit.choose([]);
    if (n === 2) throw new Error('made-up encode failure');
  });
  await assert.rejects(runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: kit.settings, deps: fake, reblur: true })), /made-up encode failure/);
  const record = kit.sc();
  assert.deepEqual(record.keep, [], 'his last choice is not lost');
  assert.deepEqual(record.privacy.items.map((it) => it.keep), [true, false], 'the items say what the copy shows');
  assert.equal(fs.readFileSync(record.clean.file, 'utf8'), 'drawn 1');
  assert.throws(() => source(kit), NOT_READY);
});

test('a new copy takes the old one away only after the record names the new one', async () => {
  const kit = setup({ keep: [choice(PHONE)], shown: [] });
  await runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: kit.settings, deps: deps(), reblur: true }));
  const copies = fs.readdirSync(paths.uploads).filter((f) => f.startsWith(`${kit.id}.clean-`));
  assert.deepEqual(copies, [path.basename(kit.sc().clean.file)]);
});

test('something was hidden and the copy is gone or was never written: refused, never the original', () => {
  const gone = setup({ copy: 'gone' });
  assert.throws(() => source(gone), NOT_READY);
  const none = setup({ copy: false });
  assert.equal(screen.screenMeta(none.read(), none.settings), null, 'so that the next render looks again');
  assert.throws(() => source(none), NOT_READY);
  const older = setup({ copy: 'gone' });
  runInJob(() => older.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ screen: { ...older.sc(), v: 0 } }), older.id));
  assert.throws(() => source(older), NOT_READY, 'a record of an older version still says something was hidden');
  const nothing = setup({ shown: ['p1', 'p2'], keep: [choice(EMAIL), choice(PHONE)] });
  assert.equal(source(nothing), nothing.file, 'nothing to hide: the recording itself');
});

test('a press names the look it was made on: another one answers 409 and changes nothing', async () => {
  for (const body of [{ keep: true, at: '2026-11-01T00:00:00.000Z' }, { keep: true }]) {
    const kit = setup();
    const res = await press(kit, 'p1', body);
    assert.equal(res.status, 409, JSON.stringify(body));
    assert.match(res.message, /looked through again/);
    assert.deepEqual(kit.sc().keep, []);
    assert.equal(jobs(kit).length, 0);
  }
  const ok = setup();
  assert.equal((await press(ok, 'p1', { keep: true, at: AT })).data.queued, true);
});

test('drawing the copy again keeps the time of the look, so the next press on the same list is taken', async () => {
  const kit = setup({ keep: [choice(PHONE)], shown: [] });
  await runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: kit.settings, deps: deps(), reblur: true }));
  assert.equal(kit.sc().at, AT);
});

test('both screens send the time of the look with a press', () => {
  const read = (file) => fs.readFileSync(path.join(paths.root, 'public', file), 'utf8');
  assert.match(read('js/views/screen-panel.js'), /screen\/items\/\$\{itemId\}`, \{ keep, at: screen\.at \}/);
  assert.match(read('v5/features/files/private.route.js'), /calls\.keep\(mine, one\.id, keep, at\)/);
});

test('a new look that reads nothing does not take the hidden copy away', async () => {
  for (const reader of [{ ocrAvailable: async () => false }, { scanPages: async () => ({ samples: [], read: 0 }) }]) {
    const kit = setup();
    const fake = { ...looking(kit, deps()), scanPages: async () => ({ samples: [], read: 3 }), ...reader };
    fake.privacyTracks = () => [];
    await assert.rejects(runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: kit.settings, deps: fake, force: true })), /could not be read/);
    assert.equal(kit.sc().clean.file, kit.copyFile);
    assert.ok(fs.existsSync(kit.copyFile));
    assert.equal(source(kit), kit.copyFile);
  }
});

test('a redraw while hiding is switched off still draws what the look was made to hide', async () => {
  const kit = setup();
  const off = settingsFor(kit.db, { production: { screenTutorial: { privacyBlur: false } } });
  const fake = deps();
  await runInJob(() => screen.analyzeScreenRecording({ db: kit.db, asset: kit.read(), settings: off, deps: fake, reblur: true }));
  assert.equal(kit.sc().clean.blurred, 2);
});
