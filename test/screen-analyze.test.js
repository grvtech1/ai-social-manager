// Tests for src/media/screen-analyze.js
// TDD: write failing tests first, then implement.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { withJobContext } from '../src/core/job-context.js';

// ---- helpers ---------------------------------------------------------------

/** Run fn inside a real job context so db.run / db.audit are allowed. */
function runInJob(fn) {
  const ctrl = new AbortController();
  let released = false;
  const scope = { signal: ctrl.signal, active: true, ownsLease: () => !released };
  const out = withJobContext(scope, fn);
  if (out && typeof out.then === 'function') return out.finally(() => { released = true; });
  released = true;
  return out;
}

function makeAsset(db, { kind = 'screen_recording', sha = 'abc123', metaScreen = null } = {}) {
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, ?, ?, ?, 'user_upload', 'owned', 'rec.mp4', ?)",
    id, kind, file, sha, nowIso()
  );
  if (metaScreen) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ screen: metaScreen }), id);
  return db.get('SELECT * FROM assets WHERE id = ?', id);
}

function makeSettings(db, overrides = {}) {
  return settingsFor(db, { production: { screenTutorial: overrides } });
}

// Lazy import — dynamic so the test file loads even if the module is absent.
// All tests assert the module is importable; they fail with a clear message if it is not.
let _m;
async function mod() {
  if (!_m) _m = await import('../src/media/screen-analyze.js');
  return _m;
}

// ---- validity rules --------------------------------------------------------

test('screenMeta: null when version does not match SCREEN_ANALYSIS_VERSION', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db);
  const asset = makeAsset(db, {
    sha: 'sha1',
    metaScreen: { v: 99, sha: 'sha1', opts: m.optsHash(settings), at: nowIso() },
  });
  assert.equal(runInJob(() => m.screenMeta(asset, settings)), null);
});

test('screenMeta: null when sha does not match asset.sha256', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db);
  const asset = makeAsset(db, {
    sha: 'sha1',
    metaScreen: { v: m.SCREEN_ANALYSIS_VERSION, sha: 'wrong', opts: m.optsHash(settings), at: nowIso() },
  });
  assert.equal(runInJob(() => m.screenMeta(asset, settings)), null);
});

test('screenMeta: null when opts hash does not match (settings changed)', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true });
  const asset = makeAsset(db, {
    sha: 'sha1',
    metaScreen: { v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts: 'stale_hash', at: nowIso() },
  });
  assert.equal(runInJob(() => m.screenMeta(asset, settings)), null);
});

test('screenMeta: null when clean.file listed but missing from disk', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db);
  const asset = makeAsset(db, {
    sha: 'sha1',
    metaScreen: {
      v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts: m.optsHash(settings), at: nowIso(),
      clean: { file: '/non/existent/file.mp4', sha: 'cs', blurred: 1, stabilized: false },
    },
  });
  assert.equal(runInJob(() => m.screenMeta(asset, settings)), null);
});

test('screenMeta: valid when clean is null', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db);
  const asset = makeAsset(db, {
    sha: 'sha1',
    metaScreen: { v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts: m.optsHash(settings), at: nowIso(), clean: null },
  });
  assert.ok(runInJob(() => m.screenMeta(asset, settings)) !== null);
});

test('screenMeta: valid when clean.shipped is true (cloud copy)', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db);
  const asset = makeAsset(db, {
    sha: 'sha1',
    metaScreen: {
      v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha1', opts: m.optsHash(settings), at: nowIso(),
      clean: { shipped: true, sha: 'cs', blurred: 1, stabilized: false },
    },
  });
  assert.ok(runInJob(() => m.screenMeta(asset, settings)) !== null);
});

// ---- merge keeps other meta keys -------------------------------------------

test('analyzeScreenRecording preserves existing markers and cursor keys', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: false });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_merge', 'user_upload', 'owned', 'rec.mp4', ?)",
    id, file, nowIso()
  );
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?',
    JSON.stringify({ markers: [{ t: 1.5, label: 'step1' }], cursor: { clicks: [[1.0, 0.5, 0.5]] } }), id);
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  const fakeDeps = minimalDeps({ ocrAvailable: false });
  await runInJob(() => m.analyzeScreenRecording({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: fakeDeps }));

  const meta = JSON.parse(db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json);
  assert.deepEqual(meta.markers, [{ t: 1.5, label: 'step1' }], 'markers must survive the merge');
  assert.ok(meta.cursor, 'cursor must survive the merge');
  assert.ok(meta.screen, 'screen key written');
  assert.equal(meta.screen.v, m.SCREEN_ANALYSIS_VERSION);
});

// ---- item found → blurs + clean file, old one deleted ----------------------

test('analyzeScreenRecording with a blur item sets items array, old clean file deleted', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  const oldClean = path.join(paths.uploads, `${id}.clean-aaaaaaaa.mp4`);
  fs.writeFileSync(oldClean, 'old clean');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_items', 'user_upload', 'owned', 'rec.mp4', ?)",
    id, file, nowIso()
  );
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  const fakeItems = [{ id: 'p1', kind: 'email', label: 'a•••@b.com', t0: 0.5, t1: 2.0, keys: [] }];
  let cleanWritten = false;
  const fakeDeps = {
    ...minimalDeps({ ocrAvailable: true }),
    privacyTracks: () => fakeItems,
    blurWindows: () => [{ x: 10, y: 10, w: 100, h: 20, t0: 0.5, t1: 2.0, item: 'p1' }],
    blurGraph: () => '[0:v]null[v]',
    ffmpeg: async (args, opts) => {
      // Simulate writing the clean file at the output path
      const outArg = args[args.indexOf('-y') + 1] ?? args.at(-1);
      if (outArg && outArg.endsWith('.mp4') && outArg.includes('clean')) {
        fs.writeFileSync(outArg, 'clean fake video');
        cleanWritten = true;
      }
    },
  };

  let savedMeta;
  await runInJob(async () => {
    savedMeta = await m.analyzeScreenRecording({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: fakeDeps });
  });

  assert.ok(savedMeta.privacy.items.length > 0, 'items populated');
  assert.equal(savedMeta.privacy.items[0].id, 'p1');
  assert.ok(!fs.existsSync(oldClean), 'old clean file deleted after new one written');
});

// ---- keep → reblur without OCR ---------------------------------------------

test('analyzeScreenRecording with reblur:true does not call ocrAvailable or ocrFrames', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');

  const opts = m.optsHash(settings);
  const prior = {
    v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha_reblur', opts, at: nowIso(),
    video: { w: 1920, h: 1080, duration: 5, fps: 30 },
    privacy: {
      status: 'ok', frames: 2,
      items: [{ id: 'p1', kind: 'email', label: 'a•••@b.com', t0: 0.5, t1: 2.0, keep: false, keys: [{ t: 1.0, box: { x: 10, y: 10, w: 100, h: 20 } }] }],
      blurs: [],
    },
    activity: [[0, 5, 'active']], camera: { score: 0.01, stabilized: false }, keep: [], clean: null,
  };
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at, meta_json) VALUES (?, 'screen_recording', ?, 'sha_reblur', 'user_upload', 'owned', 'rec.mp4', ?, ?)",
    id, file, nowIso(), JSON.stringify({ screen: prior })
  );
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  let ocrAvailableCalled = false;
  let ocrFramesCalled = false;
  const fakeDeps = {
    ...minimalDeps({ ocrAvailable: false }),
    ocrAvailable: async () => { ocrAvailableCalled = true; return false; },
    ocrFrames: async () => { ocrFramesCalled = true; return []; },
    blurWindows: (items) => items.map((it) => it),
    blurGraph: () => '',
    privacyTracks: () => prior.privacy.items,
  };

  await runInJob(() => m.analyzeScreenRecording({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: fakeDeps, reblur: true }));

  assert.ok(!ocrAvailableCalled, 'ocrAvailable must not be called on reblur');
  assert.ok(!ocrFramesCalled, 'ocrFrames must not be called on reblur');
});

// ---- privacyBlur off → status 'off', items listed, no blur -----------------

test('analyzeScreenRecording with privacyBlur off: status off, items listed, clean null', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: false });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_off', 'user_upload', 'owned', 'rec.mp4', ?)",
    id, file, nowIso()
  );
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  const fakeDeps = {
    ...minimalDeps({ ocrAvailable: true }),
    privacyTracks: () => [{ id: 'p1', kind: 'email', label: 'a•••@b.com', t0: 0.5, t1: 2.0, keys: [] }],
  };

  let result;
  await runInJob(async () => {
    result = await m.analyzeScreenRecording({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: fakeDeps });
  });
  assert.equal(result.privacy.status, 'off');
  assert.ok(result.privacy.items.length > 0);
  assert.equal(result.clean, null);
});

// ---- no OCR + prior meta → returned untouched ------------------------------

test('ensureScreenAnalysis returns prior meta untouched when OCR unavailable and meta is valid', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db);
  const opts = m.optsHash(settings);
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  const prior = {
    v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha_prior', opts, at: nowIso(),
    video: { w: 1920, h: 1080, duration: 5, fps: 30 },
    privacy: { status: 'ok', frames: 2, items: [], blurs: [] },
    activity: [[0, 5, 'active']], camera: { score: 0.01, stabilized: false }, keep: [], clean: null,
  };
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at, meta_json) VALUES (?, 'screen_recording', ?, 'sha_prior', 'user_upload', 'owned', 'rec.mp4', ?, ?)",
    id, file, nowIso(), JSON.stringify({ screen: prior })
  );
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  let result;
  await runInJob(async () => {
    result = await m.ensureScreenAnalysis({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: { ocrAvailable: async () => false, ...minimalDeps({ ocrAvailable: false }) } });
  });

  assert.equal(result.privacy.status, 'ok');
  assert.equal(result.v, m.SCREEN_ANALYSIS_VERSION);
});

test('ensureScreenAnalysis with no prior meta and no OCR: status no_ocr, clean null', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db);
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_noopcr', 'user_upload', 'owned', 'rec.mp4', ?)",
    id, file, nowIso()
  );
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  let result;
  await runInJob(async () => {
    result = await m.ensureScreenAnalysis({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: minimalDeps({ ocrAvailable: false }) });
  });
  assert.equal(result.privacy.status, 'no_ocr');
  assert.equal(result.clean, null);
});

// ---- stored meta never contains raw OCR text or always-blur words ----------

test('stored meta never contains raw OCR text or always-blur words', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true, alwaysBlur: ['mysecretword'] });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_ocr_text', 'user_upload', 'owned', 'rec.mp4', ?)",
    id, file, nowIso()
  );
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  // The real detector reads the page, so the raw text really passes through it (and must not come out).
  const { privacyTracks: _fake, ...fakeDeps } = {
    ...minimalDeps({ ocrAvailable: true }),
    // OCR returns "raw text" — must never end up in the db
    ocrFrames: async () => [{ file: 'f.png', w: 1920, h: 1080, lines: [{ text: 'mysecretword raw text here', words: [{ t: 'mysecretword', x: 10, y: 10, w: 100, h: 20 }] }] }],
  };

  await runInJob(() => m.analyzeScreenRecording({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: fakeDeps }));

  const stored = db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json ?? '{}';
  assert.ok(!stored.includes('mysecretword'), 'always-blur word must not be stored');
  assert.ok(!stored.includes('raw text here'), 'raw OCR text must not be stored');
});

test('the scan really reads frames: an email on screen is found, masked and blurred (real detector and blur boxes)', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run("INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_reads', 'user_upload', 'owned', 'rec.mp4', ?)", id, file, nowIso());
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);
  let encoded = null;
  // Only the reader and the encoder are fakes: privacyTracks, blurWindows and blurGraph are the real ones.
  const { privacyTracks: _p, blurWindows: _b, blurGraph: _g, ...deps } = {
    ...minimalDeps({ ocrAvailable: true }),
    ocrFrames: async (files) => files.map(() => ({ lines: [{ text: 'Signed in as asha.test@gmail.com', words: [{ t: 'Signed', x: 40, y: 600, w: 90, h: 30 }, { t: 'in', x: 140, y: 600, w: 30, h: 30 }, { t: 'as', x: 180, y: 600, w: 30, h: 30 }, { t: 'asha.test@gmail.com', x: 220, y: 600, w: 330, h: 30 }] }] })),
    ffmpeg: async (args) => { encoded = args; fs.writeFileSync(args.at(-1), 'clean video'); },
  };
  const screen = await runInJob(() => m.analyzeScreenRecording({ db, asset, settings, log: () => {}, heartbeat: async () => {}, signal: new AbortController().signal, deps }));
  assert.ok(screen.privacy.frames > 0, 'frames were read');
  assert.equal(screen.privacy.status, 'ok');
  const email = screen.privacy.items.find((x) => x.kind === 'email');
  assert.ok(email, 'the email is found');
  assert.ok(!email.label.includes('asha.test'), `masked: ${email.label}`);
  assert.ok(screen.privacy.blurs.length >= 1, 'and blurred');
  assert.match(encoded.join(' '), /alphamerge/, 'the clean copy draws the blur');
  assert.ok(screen.clean?.file && fs.existsSync(screen.clean.file));
  assert.ok(!db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json.includes('asha.test'), 'the raw email is never stored');
});

// ---- removeScreenDerivatives -----------------------------------------------

test('removeScreenDerivatives deletes all <id>.clean-*.mp4 files, keeps original', async () => {
  const m = await mod();
  const db = freshDb();
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_del', 'user_upload', 'owned', 'rec.mp4', ?)",
    id, file, nowIso()
  );
  const clean1 = path.join(paths.uploads, `${id}.clean-aabb1122.mp4`);
  const clean2 = path.join(paths.uploads, `${id}.clean-ccdd3344.mp4`);
  fs.writeFileSync(clean1, 'clean 1');
  fs.writeFileSync(clean2, 'clean 2');
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);

  m.removeScreenDerivatives(asset);

  assert.ok(!fs.existsSync(clean1), 'first clean file deleted');
  assert.ok(!fs.existsSync(clean2), 'second clean file deleted');
  assert.ok(fs.existsSync(file), 'original kept');
});

// ---- optsHash is stable and never contains the words -----------------------

test('optsHash: hex sha256, order-independent, sensitive to changes', async () => {
  const m = await mod();
  const db = freshDb();
  const s1 = makeSettings(db, { privacyBlur: true, alwaysBlur: ['secret', 'mypass'], stabilize: 'auto' });
  const hash1 = m.optsHash(s1);
  assert.match(hash1, /^[0-9a-f]{64}$/);
  assert.ok(!hash1.includes('secret'));
  assert.ok(!hash1.includes('mypass'));

  // Order-independent
  const s2 = makeSettings(db, { privacyBlur: true, alwaysBlur: ['mypass', 'secret'], stabilize: 'auto' });
  assert.equal(m.optsHash(s2), hash1);

  // Different privacyBlur → different hash
  const s3 = makeSettings(db, { privacyBlur: false, alwaysBlur: ['secret', 'mypass'], stabilize: 'auto' });
  assert.notEqual(m.optsHash(s3), hash1);
});

// ---- activity stored as full-file segments ---------------------------------

test('activity segments are stored as-is from activitySegments()', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: false });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  fs.writeFileSync(file, 'fake video');
  db.run(
    "INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, original_name, created_at) VALUES (?, 'screen_recording', ?, 'sha_act', 'user_upload', 'owned', 'rec.mp4', ?)",
    id, file, nowIso()
  );
  const asset = db.get('SELECT * FROM assets WHERE id = ?', id);
  const segs = [[0, 2, 'active'], [2, 4, 'idle'], [4, 5, 'active']];

  const fakeDeps = { ...minimalDeps({ ocrAvailable: false }), activitySegments: () => segs };
  let result;
  await runInJob(async () => {
    result = await m.analyzeScreenRecording({ db, asset, settings, log: null, heartbeat: async () => {}, signal: new AbortController().signal, deps: fakeDeps });
  });
  assert.deepEqual(result.activity, segs);
});

// ---- helper: minimal deps --------------------------------------------------

function minimalDeps({ ocrAvailable = false } = {}) {
  return {
    probe: async () => ({ streams: [{ codec_type: 'video', width: 1920, height: 1080, r_frame_rate: '30/1' }], format: { duration: '5' } }),
    cameraScore: async () => ({ score: 0.01, camera: false }),
    activityOf: async () => ({ fps: 4, samples: [] }),
    activitySegments: () => [[0, 5, 'active']],
    ocrAvailable: async () => ocrAvailable,
    ocrFrames: async () => [],
    // The frames step without FFmpeg: every page the (fake) reader returns, one per 0.5 s.
    scanPages: async (file, { ocr }) => {
      const pages = await ocr(['frame.jpg']);
      return { samples: pages.map((page, k) => ({ t: k * 0.5, page })), read: pages.length };
    },
    privacyTracks: () => [],
    blurWindows: () => [],
    blurGraph: () => '',
    ffmpeg: async () => {},
  };
}

// ---- security review (24 Oct) ------------------------------------------------------------------------------

test('a scan made with other settings still plays its last clean copy, never the unblurred original', async () => {
  const m = await mod();
  const db = freshDb();
  const before = makeSettings(db, { privacyBlur: true, alwaysBlur: [] });
  const clean = path.join(paths.uploads, `stale-${Date.now()}.clean-11111111.mp4`);
  fs.writeFileSync(clean, 'blurred');
  const asset = makeAsset(db, { sha: 'sha_stale', metaScreen: { v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha_stale', opts: m.optsHash(before), clean: { file: clean, sha: 'c1', blurred: 1 } } });
  const after = makeSettings(db, { privacyBlur: true, alwaysBlur: ['New Word'] });
  assert.equal(m.screenMeta(asset, after), null, 'the scan is out of date for the new settings');
  assert.equal(m.screenSourcePath(asset, after), clean, 'but its blurred copy plays');
});

test('without OCR: on the laptop a scan with other settings comes back marked stale; a cloud-packed one stands', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true, alwaysBlur: ['Some Word'] });
  const noOcr = { ocrAvailable: async () => false };
  const laptop = makeAsset(db, { sha: 's1', metaScreen: { v: m.SCREEN_ANALYSIS_VERSION, sha: 's1', opts: 'older', privacy: { status: 'ok', items: [] }, clean: null } });
  assert.equal((await m.ensureScreenAnalysis({ db, asset: laptop, settings, deps: noOcr })).stale, true);
  const cloud = makeAsset(db, { sha: 's2', metaScreen: { v: m.SCREEN_ANALYSIS_VERSION, sha: 's2', packed: true, privacy: { status: 'ok', items: [] }, clean: null } });
  assert.equal((await m.ensureScreenAnalysis({ db, asset: cloud, settings, deps: noOcr })).stale, undefined);
});

test('a scan keeps the laptop recorder\'s mouse data, and turns a sideways phone recording upright', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true });
  const cursor = { w: 1920, h: 1080, path: [[0.5, 0.2, 0.3]], clicks: [[1, 0.4, 0.5]] };
  const asset = makeAsset(db, { sha: 'sha_cur', metaScreen: { v: 0, cursor } });
  const deps = {
    ...minimalDeps({ ocrAvailable: false }),
    probe: async () => ({ streams: [{ codec_type: 'video', width: 1920, height: 1080, r_frame_rate: '30/1', side_data_list: [{ rotation: -90 }] }], format: { duration: '5' } }),
  };
  const screen = await runInJob(() => m.analyzeScreenRecording({ db, asset, settings, log: () => {}, heartbeat: async () => {}, signal: new AbortController().signal, deps }));
  assert.deepEqual(screen.cursor, cursor, 'the zoom can still follow his clicks');
  assert.deepEqual([screen.video.w, screen.video.h], [1080, 1920], 'upright, as FFmpeg decodes it');
});

test('a reblur keeps the settings hash its items were found with (a word added since gets a full scan)', async () => {
  const m = await mod();
  const db = freshDb();
  const settings = makeSettings(db, { privacyBlur: true, alwaysBlur: ['New Word'] });
  const prior = { v: m.SCREEN_ANALYSIS_VERSION, sha: 'sha_rb', opts: 'found-with-old-settings', video: { w: 1080, h: 1920 }, privacy: { status: 'ok', items: [] }, keep: [], clean: null };
  const asset = makeAsset(db, { sha: 'sha_rb', metaScreen: prior });
  const screen = await runInJob(() => m.analyzeScreenRecording({ db, asset, settings, log: () => {}, heartbeat: async () => {}, signal: new AbortController().signal, deps: minimalDeps(), reblur: true }));
  assert.equal(screen.opts, 'found-with-old-settings');
  assert.equal(m.screenMeta(db.get('SELECT * FROM assets WHERE id = ?', asset.id), settings), null, 'so the next render scans again');
});

test('removeScreenDerivatives deletes nothing outside the app\'s uploads', async () => {
  const m = await mod();
  const outside = fs.mkdtempSync(path.join(paths.data, 'elsewhere-'));
  const stray = path.join(outside, 'ast_x.clean-12345678.mp4');
  fs.writeFileSync(stray, 'not ours');
  m.removeScreenDerivatives({ id: 'ast_x', path: path.join(outside, 'ast_x.mp4') });
  assert.ok(fs.existsSync(stray));
});
