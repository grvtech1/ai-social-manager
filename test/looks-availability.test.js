// P1D D1: which looks can be made now, and if not, why and what to do. Pure: plain objects in, plain objects out.
// `checks` are the GET /api/preflight answers ({ id, ok, level, message, fix }); `signals` are gathered later by the read model.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-availability.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_KEYS } from '../src/looks/catalog.js';
import { looksAvailability } from '../src/looks/availability.js';
import { deepFreeze } from './looks-rules-helpers.js';

const check = (id, level, message = id, fix = level === 'ok' ? '' : 'Fix it.') => ({ id, ok: level === 'ok', level, message, fix });
const OK_CHECKS = [check('disk', 'ok', 'Disk: 9.0 GB free (a render needs 3.0 GB)'), check('drive-d', 'ok', 'D: is connected'), check('ffmpeg', 'ok'), check('kaggle', 'ok', 'Kaggle: 2.0 of 30 GPU hours used this week (busiest account)')];
const SETTINGS = { engineReels: { enabled: true }, risoReels: { enabled: true } };
const SIGNALS = { madeAs: 'presenter', hasFace: true, engineMissing: [], risoPack: 'paper-v2', clipsToken: true, kaggleOver: false, hasSource: true, hasBrowser: true, shotAdapters: [...LOOK_KEYS] };
const RENDERING = ['screen', '3d', 'riso', 'clip']; // the looks that make a file on this PC or in the cloud
const run = (over = {}) => looksAvailability(deepFreeze({ checks: OK_CHECKS, settings: SETTINGS, signals: SIGNALS, ...over }));
const swap = (id, replacement) => OK_CHECKS.map((c) => (c.id === id ? replacement : c));

test('availability: every look of the catalog is answered, and all can be made when nothing is wrong', () => {
  const out = run();
  assert.deepEqual(Object.keys(out), LOOK_KEYS);
  for (const key of LOOK_KEYS) {
    assert.equal(out[key].available, true, key);
    assert.equal(out[key].waits, 'none', key);
    assert.equal(out[key].fix, '', key);
  }
});

test('availability: a blocked disk stops every look that renders, with the C: words; face, text, a small page capture and a 3D preview are not blocked', () => {
  const out = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full (1.4 GB free)', 'Free some space. Renders are blocked until then.')) });
  assert.equal(out.screen.available, true, 'Real screen is a page capture: 1.4 GB is enough');
  assert.equal(out['3d'].available, true, 'a 3D shot is a small preview: 1.4 GB is enough');
  for (const key of RENDERING.filter((k) => k !== 'screen' && k !== '3d')) {
    assert.equal(out[key].available, false, key);
    assert.equal(out[key].waits, 'disk', key);
    assert.match(out[key].reason, /^The main drive is low \(about 1\.4 GB free, a video needs 3 GB\)\.$/, key);
    assert.ok(out[key].fix.length > 10, key);
  }
  assert.equal(out.face.available, true);
  assert.equal(out.text.available, true);
});

test('availability: a blocked disk with no number in its message still says C: is low', () => {
  const out = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full')) });
  assert.equal(out.clip.reason, 'The main drive is low (a video needs 3 GB).');
});

test('availability: a disk that could not be read or checked is "not checked", never ready', () => {
  for (const bad of [check('disk', 'warn', 'Free disk space could not be read'), check('disk', 'warn', 'Disk could not be checked')]) {
    const out = run({ checks: swap('disk', bad) });
    for (const key of RENDERING) {
      assert.equal(out[key].available, null, key);
      assert.match(out[key].reason, /not checked/, key);
      assert.ok(out[key].fix.length > 5, key);
    }
    assert.equal(out.face.available, true);
    assert.equal(out.text.available, true);
  }
});

test('availability: D: not connected stops 3D and Paper drawing only, with a Plug in fix', () => {
  const out = run({ checks: swap('drive-d', check('drive-d', 'warn', 'D: is not connected', 'Plug in the D: drive.')) });
  for (const key of ['3d', 'riso']) {
    assert.equal(out[key].available, false, key);
    assert.equal(out[key].waits, 'drive', key);
    assert.equal(out[key].reason, 'The second drive is not connected.', key);
    assert.match(out[key].fix, /Plug in the second drive/, key);
  }
  for (const key of ['face', 'text', 'screen', 'clip']) assert.equal(out[key].available, true, key);
});

test('availability: no D: in the tool list means no drive check, and that is fine', () => {
  const out = run({ checks: OK_CHECKS.filter((c) => c.id !== 'drive-d') });
  assert.equal(out['3d'].available, true);
  assert.equal(out.riso.available, true);
});

test('availability: a drive check that could not run makes 3D and Paper drawing "not checked"', () => {
  const out = run({ checks: [...OK_CHECKS.filter((c) => c.id !== 'drive-d'), check('drive', 'warn', 'Drive could not be checked', 'See the app log for the reason.')] });
  assert.equal(out['3d'].available, null);
  assert.equal(out.riso.available, null);
  assert.equal(out.clip.available, true);
});

test('availability: Kaggle hours used up stops AI clips only; the text says the week is used up and nothing about other accounts', () => {
  for (const over of [{ checks: swap('kaggle', check('kaggle', 'warn', 'Kaggle GPU week nearly used up (29.0 of 30 GPU hours)', 'New GPU work runs on this PC until the Kaggle week resets, or add another Kaggle account.')) }, { signals: { ...SIGNALS, kaggleOver: true } }]) {
    const out = run(over);
    assert.equal(out.clip.available, false);
    assert.equal(out.clip.waits, 'kaggle');
    assert.match(out.clip.reason, /Kaggle hours for this week are used up/);
    assert.ok(out.clip.fix.length > 10);
    for (const key of ['face', 'text', 'screen', '3d', 'riso']) assert.equal(out[key].available, true, key);
  }
});

test('availability: no Kaggle sign-in means no AI clips (a set-up problem, not a wait)', () => {
  const out = run({ signals: { ...SIGNALS, clipsToken: false } });
  assert.equal(out.clip.available, false);
  assert.equal(out.clip.waits, 'setup');
  assert.match(out.clip.fix, /Settings/);
});

test('availability: a Kaggle check that could not run is "not checked" for AI clips', () => {
  const out = run({ checks: swap('kaggle', check('kaggle', 'warn', 'Kaggle could not be checked', 'See the app log for the reason.')), signals: { ...SIGNALS, kaggleOver: undefined } });
  assert.equal(out.clip.available, null);
});

test('availability: 3D needs to be switched on, set up, and its tools found', () => {
  const off = run({ settings: { ...SETTINGS, engineReels: { enabled: false } } });
  assert.equal(off['3d'].available, false);
  assert.equal(off['3d'].waits, 'setup');
  assert.match(off['3d'].fix, /Settings/);
  const missing = run({ signals: { ...SIGNALS, engineMissing: ['chrome', 'python'] } });
  assert.equal(missing['3d'].available, false);
  assert.equal(missing['3d'].waits, 'setup');
  assert.match(missing['3d'].reason, /Chrome/);
  assert.match(missing['3d'].reason, /the script tool/);
  assert.doesNotMatch(missing['3d'].reason, /rhubarb/i);
  const unknown = run({ signals: { ...SIGNALS, engineMissing: null } });
  assert.equal(unknown['3d'].available, null);
  assert.match(unknown['3d'].reason, /not checked/);
});

test('availability: Paper drawing needs to be switched on and have an active pack', () => {
  const off = run({ settings: { ...SETTINGS, risoReels: { enabled: false } } });
  assert.equal(off.riso.available, false);
  assert.equal(off.riso.waits, 'setup');
  const noPack = run({ signals: { ...SIGNALS, risoPack: null } });
  assert.equal(noPack.riso.available, false);
  assert.match(noPack.riso.reason, /pack/i);
  assert.match(noPack.riso.fix, /Settings/);
});

test('availability: Your face needs a face video: a video made fully by AI has none', () => {
  const ai = run({ signals: { ...SIGNALS, madeAs: 'ai', hasFace: false } });
  assert.equal(ai.face.available, false);
  assert.equal(ai.face.waits, 'setup');
  assert.ok(ai.face.reason.length > 10 && ai.face.fix.length > 10);
  const none = run({ signals: { ...SIGNALS, hasFace: false } });
  assert.equal(none.face.reason, 'This video has no face video yet.');
  const aiOnly = run({ signals: { ...SIGNALS, madeAs: 'ai', hasFace: undefined } });
  assert.equal(aiOnly.face.available, false);
});

test('availability: Real screen needs a browser on this PC (Chrome or Edge, what the page capture uses) and a page to show', () => {
  const noBrowser = run({ signals: { ...SIGNALS, hasBrowser: false } });
  assert.equal(noBrowser.screen.available, false);
  assert.match(noBrowser.screen.reason, /Chrome or Edge/);
  const engineChromeMissing = run({ signals: { ...SIGNALS, engineMissing: ['chrome'] } });
  assert.equal(engineChromeMissing.screen.available, true, "the 3D engine's own Chrome is not what the page capture uses");
  assert.equal(engineChromeMissing['3d'].available, false, 'it stops 3D');
  assert.equal(run({ signals: { ...SIGNALS, hasBrowser: undefined } }).screen.available, null, 'not checked, never a guess');
  const noSource = run({ signals: { ...SIGNALS, hasSource: false } });
  assert.equal(noSource.screen.available, false);
  assert.match(noSource.screen.reason, /page/);
  const rhubarbOnly = run({ signals: { ...SIGNALS, engineMissing: ['rhubarb'] } });
  assert.equal(rhubarbOnly.screen.available, true, 'a missing 3D tool that Real screen does not use is no problem for it');
  assert.equal(run({ signals: { ...SIGNALS, engineMissing: null } }).screen.available, true, 'the 3D set-up not being readable does not stop a page capture');
});

test('availability: Text card can always be made', () => {
  const worst = run({ checks: null, settings: {}, signals: { madeAs: 'ai', engineMissing: null } });
  assert.equal(worst.text.available, true);
  assert.equal(worst.text.waits, 'none');
});

test('availability: a preflight that did not load gives "not checked" (null), never ready', () => {
  for (const checks of [null, undefined, 'oops', {}]) {
    const out = run({ checks });
    for (const key of RENDERING) {
      assert.equal(out[key].available, null, `${key} with ${String(checks)}`);
      assert.match(out[key].reason, /not checked/);
      assert.ok(out[key].fix.length > 5);
    }
    assert.equal(out.face.available, true);
    assert.equal(out.text.available, true);
  }
});

test('availability: a check list with no disk check is "not checked" for the looks that render', () => {
  const out = run({ checks: OK_CHECKS.filter((c) => c.id !== 'disk') });
  for (const key of RENDERING) assert.equal(out[key].available, null, key);
});

test('availability: a real problem is shown before "not checked"', () => {
  const out = run({ checks: null, signals: { ...SIGNALS, hasSource: false, clipsToken: false } });
  assert.equal(out.screen.available, false);
  assert.equal(out.clip.available, false);
  assert.equal(out['3d'].available, null);
});

test('availability: no text anywhere suggests another account or switching', () => {
  const problems = [
    { checks: swap('disk', check('disk', 'block', 'The disk is nearly full (1.0 GB free)')) },
    { checks: swap('drive-d', check('drive-d', 'warn')) },
    { checks: swap('kaggle', check('kaggle', 'warn', 'Kaggle GPU week nearly used up', 'Or add another Kaggle account.')) },
    { checks: null },
    { signals: { ...SIGNALS, madeAs: 'ai', hasFace: false, engineMissing: ['chrome', 'python', 'rhubarb', 'puppeteer', 'rig'], risoPack: null, clipsToken: false, hasSource: false, hasBrowser: false, kaggleOver: true } },
    { settings: { engineReels: { enabled: false }, risoReels: { enabled: false } } },
  ];
  for (const over of problems) {
    const text = JSON.stringify(run(over));
    assert.doesNotMatch(text, /account/i, text);
    assert.doesNotMatch(text, /switch (to|between)/i, text);
    assert.doesNotMatch(text, /another/i, text);
  }
});

test('availability: every look that cannot be made or was not checked has a reason and a visible Fix sentence', () => {
  const out = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full (1.0 GB free)')), signals: { ...SIGNALS, madeAs: 'ai', hasFace: false } });
  for (const key of LOOK_KEYS) {
    if (out[key].available === true) continue;
    assert.match(out[key].reason, /\.$/, key);
    assert.match(out[key].fix, /^[A-Z].*\.$/, key);
  }
});

test('availability: a missing signal is "not checked", never ready (face video, source page, how the video was made)', () => {
  const { hasFace, ...noHasFace } = SIGNALS;
  const { hasSource, ...noHasSource } = SIGNALS;
  const { madeAs, ...noMadeAs } = SIGNALS;
  for (const signals of [noHasFace, noMadeAs, { ...SIGNALS, hasFace: 'yes' }, { ...SIGNALS, madeAs: null }]) {
    const out = run({ signals });
    assert.equal(out.face.available, null, JSON.stringify(signals));
    assert.match(out.face.reason, /not checked/);
    assert.equal(out.text.available, true);
  }
  for (const signals of [noHasSource, { ...SIGNALS, hasSource: 1 }, { ...SIGNALS, hasSource: null }]) {
    const out = run({ signals });
    assert.equal(out.screen.available, null, JSON.stringify(signals));
    assert.match(out.screen.reason, /not checked/);
    assert.equal(out.face.available, true);
  }
  assert.equal(run({ signals: { ...SIGNALS, hasFace: undefined, madeAs: 'ai' } }).face.available, false, 'a real problem still comes first');
  assert.equal(run({ signals: { ...SIGNALS, hasSource: undefined, hasBrowser: false } }).screen.available, false);
});

test('availability: every look has a shot maker by default; a look left out of the maker list cannot be made on this screen', () => {
  const { shotAdapters, ...noList } = SIGNALS;
  for (const signals of [noList, { ...SIGNALS, shotAdapters: undefined }, { ...SIGNALS, shotAdapters: 'all' }]) {
    const out = run({ signals });
    for (const key of ['face', 'text', 'screen', 'clip', 'riso', '3d']) assert.equal(out[key].available, true, key);
  }
  const three = run({ signals: { ...SIGNALS, shotAdapters: ['face', 'text', 'screen'] } });
  for (const key of ['3d', 'riso', 'clip']) {
    assert.equal(three[key].available, false, key);
    assert.equal(three[key].waits, 'setup', key);
    assert.equal(three[key].reason, 'This look cannot be made on this screen yet.', key);
    assert.equal(three[key].fix, 'Choose Your face, Text card or Real screen for now.', key);
  }
});

test('availability: the "cannot be made yet" fix names only looks this video can use (a full AI video is never told to choose Your face)', () => {
  const { shotAdapters, ...noList } = SIGNALS;
  const ai = run({ signals: { ...noList, madeAs: 'ai', shotAdapters: ['face', 'text', 'screen', 'clip'] } });
  for (const key of ['3d', 'riso']) assert.equal(ai[key].fix, 'Choose Text card, Real screen or AI clip for now.', key);
  const twoMakers = run({ signals: { ...SIGNALS, shotAdapters: ['face', 'text'] } });
  assert.equal(twoMakers.screen.fix, 'Choose Your face or Text card for now.');
});

test('availability: the shot makers named in the signal decide, and a look that has one is judged by the usual checks', () => {
  const some = run({ signals: { ...SIGNALS, shotAdapters: ['face', 'text', 'screen', '3d'] } });
  assert.equal(some['3d'].available, true);
  assert.equal(some.clip.available, false);
  assert.equal(some.riso.available, false);
  const noScreen = run({ signals: { ...SIGNALS, shotAdapters: ['face', 'text'] } });
  assert.equal(noScreen.screen.available, false);
  assert.equal(noScreen.screen.reason, 'This look cannot be made on this screen yet.');
  const blocked = run({ signals: { ...SIGNALS, shotAdapters: ['face', 'text', 'screen', '3d'] }, checks: swap('drive-d', check('drive-d', 'warn')) });
  assert.equal(blocked['3d'].waits, 'drive');
  assert.equal(blocked.clip.waits, 'setup', 'the missing shot maker is told before anything else');
});

test('availability: the `looks` list limits the answer; inputs are not changed; the answer is frozen', () => {
  const only = run({ looks: ['text', 'face'] });
  assert.deepEqual(Object.keys(only), ['text', 'face']);
  const withEntries = run({ looks: [{ key: 'riso' }] });
  assert.deepEqual(Object.keys(withEntries), ['riso']);
  const out = run();
  assert.ok(Object.isFrozen(out) && Object.isFrozen(out.face));
  assert.deepEqual(run(), run());
});

test('availability: a name that is not a look is "not available", never ready', () => {
  const out = run({ looks: ['banana'] });
  assert.equal(out.banana.available, false);
});

test('availability: Real screen is a small page capture, so it needs 1.2 GB free on C:, not the 3 GB of a render', () => {
  const low = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full (1.5 GB free)')) });
  assert.equal(low.screen.available, true, 'a capture fits in 1.5 GB');
  assert.equal(low.riso.available, false, 'a render does not');
  assert.equal(low.clip.available, false, 'a render does not');
  const tiny = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full (0.9 GB free)')) });
  assert.equal(tiny.screen.available, false);
  assert.equal(tiny.screen.waits, 'disk');
  assert.match(tiny.screen.reason, /page capture needs 1\.2 GB/);
  const unreadable = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full')) });
  assert.equal(unreadable.screen.available, false, 'a blocked disk with no number stays blocked');
});

test('availability: a 3D shot is one small preview (about 60 MB on top of the engine floor of 600 MB), so it needs 1 GB free on C:, not 3 GB', () => {
  const low = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full (1.5 GB free)')) });
  assert.equal(low['3d'].available, true, 'a preview fits in 1.5 GB');
  const tiny = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full (0.9 GB free)')) });
  assert.equal(tiny['3d'].available, false);
  assert.equal(tiny['3d'].waits, 'disk');
  assert.match(tiny['3d'].reason, /3D preview needs 1 GB/);
  assert.match(tiny['3d'].reason, /about 0\.9 GB free/);
  const unreadable = run({ checks: swap('disk', check('disk', 'block', 'The disk is nearly full')) });
  assert.equal(unreadable['3d'].available, false, 'a blocked disk with no number stays blocked');
  assert.equal(run({ checks: swap('disk', check('disk', 'ok', 'Disk: 40.0 GB free (a render needs 3.0 GB)')) })['3d'].available, true);
});
