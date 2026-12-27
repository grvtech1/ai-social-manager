// App v5 P1D D5 round 2: the AI clip on the Make screen. A clip line that has no shot written with the script (needsShot) shows a
// text box "What the clip shows" above the Make button, and the Make button sends its text. A made clip can be watched (its own
// route) and is never used as a picture. AI clip can go into the video (Next: Check). Views are pure: escaped, no style attribute.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake, mediaPath } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { headView, orView } from '../public/v5/features/make/make.view.js';
import { nextState, APPLY_LOOKS } from '../public/v5/features/make/next.model.js';
import { optionTiles } from '../public/v5/features/make/shot.model.js';
import { heavyNotMade, shotCards } from '../public/v5/features/make/board.model.js';
import { shotCardView } from '../public/v5/features/make/board.view.js';
import { makeApi } from '../public/v5/features/make/make.api.js';
import { createActions } from '../public/v5/features/make/make.actions.js';
import { focusKey } from '../public/v5/features/make/make.draw.js';
import { STRINGS } from '../public/v5/strings/en.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const EVIL = '<img src=x onerror="alert(1)"> & \'quoted\'';
const CLIP_URL = '/api/content/cnt_makefixture01/clips/ast_clip1';
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const shot = (lineId, over = {}) => ({ lineId, look: 'clip', state: 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, needsShot: true, ...over });

/** The second line is an AI clip line; `over` changes its shot. */
const withClip = (over = {}) => make((m) => {
  m.lines[1].look = 'clip';
  m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  m.shots = [...m.shots.filter((s) => s.lineId !== m.lines[1].lineId), shot(m.lines[1].lineId, over)];
  return m;
});
const lineOf = (state) => state.lines[1];
const L2 = () => lineOf(make()).lineId;
const view = (state, ui = {}) => String(detailView(state, lineOf(state), ui));

test('the make answer: needsShot comes through for a clip shot; without it a shot does not need one', () => {
  const state = withClip();
  assert.equal(state.shots.find((s) => s.lineId === L2()).needsShot, true);
  assert.equal(withClip({ needsShot: false }).shots.find((s) => s.lineId === L2()).needsShot, false);
  assert.equal(withClip({ needsShot: 'yes' }).shots.find((s) => s.lineId === L2()).needsShot, false, 'only a real true counts');
  assert.ok(state.shots.filter((s) => s.look !== 'clip').every((s) => s.needsShot === false));
});

test('the clip route is a media address of this app; any other address of that shape is not', () => {
  assert.equal(mediaPath(CLIP_URL), CLIP_URL);
  for (const bad of ['/api/content/x/clips/../secret', '/api/content/x/clips/', '/api/content/x/clips/a b', '/api/content/x/clips/ast_1?x=1', '//evil.example/api/content/x/clips/a', '/api/content/x/other/ast_1']) {
    assert.equal(mediaPath(bad), null, bad);
  }
  assert.equal(withClip({ state: 'ready', previewUrl: CLIP_URL, needsShot: false }).shots.find((s) => s.lineId === L2()).previewUrl, CLIP_URL);
});

test('the text box: labelled "What the clip shows", with its hint, above the Make button, the saved text escaped', () => {
  const markup = view(withClip(), { shotTexts: { [lineOf(withClip()).lineId]: EVIL } });
  assert.ok(textOf(markup).includes('What the clip shows'));
  assert.ok(textOf(markup).includes('Who or what, doing what, where. No names or web addresses.'));
  assert.match(markup, /<label[^>]*for="mk-shot-text"[^>]*>\s*What the clip shows/);
  assert.match(markup, /<textarea[^>]*id="mk-shot-text"[^>]*data-shottext="[^"]+"/);
  assert.match(markup, /aria-describedby="mk-shot-hint"/);
  assert.ok(markup.indexOf('mk-shot-text') < markup.indexOf('data-act="remake"'), 'the box is above the Make button');
  assert.ok(!markup.includes('<img src=x'), 'escaped');
  assert.match(markup, /&lt;img src=x/);
  assert.doesNotMatch(markup, /\sstyle=/i);
  assert.doesNotMatch(markup, /[\u{1F300}-\u{1FAFF}☀-➿]/u, 'no emoji');
});

test('no text box when the look is not AI clip, or while the clip is being made', () => {
  const no = (state) => assert.doesNotMatch(view(state), /mk-shot-text/);
  assert.match(view(withClip({ needsShot: false })), /mk-shot-text/, 'a shot the script wrote can be changed too');
  no(withClip({ state: 'queued' }));
  no(withClip({ state: 'making' }));
  no(make((m) => { m.lines[1].look = 'face'; return m; }));
  assert.match(view(withClip({ state: 'failed', error: { message: 'It stopped.', fix: 'Try again later or choose another look.' } })), /mk-shot-text/, 'a failed one may be tried again with other words');
});

test('on the phone the box is shown off (disabled) like the Make button', () => {
  const markup = view(make((m) => { m.canWrite = false; m.lines[1].look = 'clip'; m.shots.push(shot(m.lines[1].lineId)); return m; }));
  assert.match(markup, /<textarea[^>]*\sdisabled/);
});

test('a made clip can be watched: a plain link to its route, in a new tab; it is never used as a picture', () => {
  const state = withClip({ state: 'ready', previewUrl: CLIP_URL, seconds: 5, needsShot: false });
  const markup = view(state);
  assert.match(markup, new RegExp(`<a[^>]*href="${CLIP_URL}"[^>]*target="_blank"[^>]*rel="noopener"[^>]*>[^<]*Watch the clip`));
  assert.doesNotMatch(markup, new RegExp(`<img[^>]*${CLIP_URL}`));
  const tile = optionTiles(state, lineOf(state)).find((t) => t.key === 'clip');
  assert.notEqual(tile.img, CLIP_URL, 'a video address is not a picture');
  const card = shotCards(state).find((c) => c.look === 'clip');
  assert.notEqual(card.img, CLIP_URL);
  assert.doesNotMatch(view(withClip({ needsShot: false })), /Watch the clip/);
});

test('AI clip can go into the video: Next: Check takes it when its shot is made, and says "AI clip" among the choices', () => {
  assert.deepEqual([...APPLY_LOOKS], ['face', 'text', 'screen', 'clip']);
  assert.match(STRINGS.make.cannotOne, /Choose Your face, Text card, Real screen or AI clip for it\.$/);
  assert.match(STRINGS.make.cannotMany, /Choose Your face, Text card, Real screen or AI clip for them\.$/);
  const allReady = (m) => {
    const looks = ['face', 'clip', 'text', 'screen', 'face', 'text', 'face', 'text'];
    m.lines.forEach((l, i) => { l.look = looks[i]; l.source = 'owner'; });
    m.shots = m.lines.map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: 5, error: null }));
    return m;
  };
  assert.equal(nextState(make(allReady)).can, true);
  const notMade = nextState(make((m) => { allReady(m); m.shots[1].state = 'making'; return m; }));
  assert.deepEqual([notMade.can, notMade.why], [false, 'Shot 2 is not made yet.']);
});

test('a clip already in the video after Next: Check counts as made (the shot of the older script is not needed)', () => {
  const allReady = (m) => {
    m.lines.forEach((l, i) => { l.look = i === 1 ? 'clip' : 'face'; l.source = 'owner'; });
    m.shots = m.lines.map((l) => ({ lineId: l.lineId, look: l.look, state: l.look === 'clip' ? 'none' : 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null }));
    return m;
  };
  assert.equal(nextState(make((m) => { allReady(m); m.lines[1].inVideo = true; return m; })).can, true);
  assert.equal(nextState(make(allReady)).can, false);
});

test('the remake call sends the shot text only when there is one', async () => {
  const sent = [];
  const c = makeApi(async (method, path, body) => { sent.push([method, path, body]); return {}; });
  await c.remake('cnt_1', 'l2');
  await c.remake('cnt_1', 'l2', '3d');
  await c.remake('cnt_1', 'l2', null, 'Two hands move paper cards on a desk');
  await c.remake('cnt_1', 'l2', 'clip', '  ');
  assert.deepEqual(sent.map((s) => s[2]), [{}, { look: '3d' }, { shot: 'Two hands move paper cards on a desk' }, { look: 'clip' }]);
});

function screen(state) {
  const box = { ui: { selected: lineOf(state).lineId, busy: false, error: null, confirm: null, recapture: [], session: { changes: [], mixPickId: null } } };
  const sent = [];
  const ctx = {
    id: 'cnt_makefixture01',
    get state() { return state; },
    get ui() { return box.ui; },
    set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    draw: () => {},
    $: () => null,
    go: () => {},
    calls: { remake: async (...args) => { sent.push(args); return {}; } },
    refresher: { wrote() {} },
    poller: { resume() {}, kick() {} },
    refreshAfterChange: async () => {},
  };
  return { box, sent, actions: createActions(ctx) };
}

test('Make this shot sends what he typed for a clip line that needs a shot; typing draws nothing and the text is kept per line', async () => {
  const state = withClip();
  const id = lineOf(state).lineId;
  const s = screen(state);
  s.actions.typeShot(id, 'Two hands move paper cards on a desk');
  s.actions.typeShot('other_line', 'Another');
  assert.deepEqual(s.box.ui.shotTexts, { [id]: 'Two hands move paper cards on a desk', other_line: 'Another' });
  await s.actions.remake(id);
  assert.deepEqual(s.sent, [['cnt_makefixture01', id, null, 'Two hands move paper cards on a desk', 'ver_makefixture01']], 'with the script version the screen shows');
});

test('a clip line with nothing typed sends no text (the server then says what is missing); other looks never send text', async () => {
  const s = screen(withClip());
  await s.actions.remake(lineOf(withClip()).lineId);
  assert.deepEqual(s.sent[0].slice(2), [null, null, 'ver_makefixture01']);
  const written = screen(withClip({ needsShot: false }));
  written.actions.typeShot(lineOf(withClip()).lineId, 'Other words for a clip that has its shot');
  await written.actions.remake(lineOf(withClip()).lineId);
  assert.deepEqual(written.sent[0].slice(2), [null, 'Other words for a clip that has its shot', 'ver_makefixture01'], 'his words win over the words of the script');
  const face = screen(make((m) => { m.lines[1].look = 'face'; return m; }));
  face.actions.typeShot(lineOf(withClip()).lineId, 'words typed before the look changed');
  await face.actions.remake(lineOf(withClip()).lineId);
  assert.equal(face.sent[0][3], null, 'another look never sends text');
});

test('Make the rest leaves out a clip line that still needs its shot written', () => {
  const state = withClip();
  assert.ok(!heavyNotMade(state).some((c) => c.look === 'clip'));
  assert.ok(heavyNotMade(withClip({ needsShot: false })).some((c) => c.look === 'clip'), 'a clip line whose shot is written is made with the rest');
});

test('the box keeps its focus across a redraw (focusKey finds it again)', () => {
  const el = { classList: { contains: () => false }, dataset: { shottext: 'l2' } };
  const old = globalThis.CSS;
  globalThis.CSS = { escape: (v) => v };
  try {
    assert.equal(focusKey(el), '[data-shottext="l2"]');
  } finally {
    globalThis.CSS = old;
  }
});

// ---- Make the rest (round 3) ----

/** Only these lines have a look: { index: look }; every shot is not made yet and every look can be made. */
const onlyLooks = (looks, shotOver = {}) => make((m) => {
  m.lines.forEach((l, i) => { l.look = looks[i] ?? null; l.source = looks[i] ? 'owner' : null; });
  for (const k of ['clip', 'screen', 'face', 'text', '3d']) m.availability[k] = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  m.shots = m.lines.filter((l) => l.look).map((l) => shot(l.lineId, { look: l.look, needsShot: false, ...(shotOver[l.lineId] ?? {}) }));
  return m;
});
const idsOf = (state, ...at) => at.map((i) => state.lines[i].lineId);

test('Make the rest starts at most one AI clip, the first; the other looks go on as before', () => {
  const state = onlyLooks({ 1: 'clip', 2: 'clip', 3: 'screen', 4: 'clip' });
  assert.deepEqual(heavyNotMade(state).map((c) => c.lineId), idsOf(state, 1, 3));
});

test('Make the rest starts no AI clip while one is queued or making (one run at a time), and still starts the others', () => {
  for (const active of ['queued', 'making']) {
    const state = onlyLooks({ 1: 'clip', 2: 'clip', 3: 'screen' }, { [onlyLooks({}).lines[1].lineId]: { state: active } });
    assert.deepEqual(heavyNotMade(state).map((c) => c.lineId), idsOf(state, 3), active);
  }
});

test('Make the rest says before the press that an AI clip goes to Kaggle and uses his free hours; without a clip it says nothing', () => {
  const said = /Shot 2 is an AI clip: it is made on Kaggle and uses your free hours there\./;
  const made = (looks) => { const s = onlyLooks(looks, { [onlyLooks({}).lines[0].lineId]: { state: 'ready' } }); return String(headView(s)); };
  assert.match(made({ 0: 'screen', 1: 'clip', 3: 'screen' }), /data-act="rest"/);
  assert.match(textOf(made({ 0: 'screen', 1: 'clip', 3: 'screen' })), said);
  assert.doesNotMatch(made({ 0: 'screen', 1: 'screen', 3: 'screen' }), /Kaggle/);
  const none = make((m) => { m.lines.forEach((l, i) => { l.look = i === 1 ? 'clip' : null; }); m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' }; m.shots = []; return m; });
  if (String(orView(none))) assert.match(textOf(orView(none)), said, 'the small button while nothing is made says it too');
});

function restScreen(state, remake) {
  const box = { ui: { selected: null, busy: false, error: null, confirm: null, recapture: [], session: { changes: [], mixPickId: null } } };
  const ctx = {
    id: 'cnt_makefixture01',
    get state() { return state; },
    get ui() { return box.ui; },
    set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    draw: () => {},
    $: () => null,
    go: () => {},
    calls: { remake },
    refresher: { wrote() {} },
    poller: { resume() {}, kick() {} },
    refreshAfterChange: async () => {},
  };
  return { box, actions: createActions(ctx) };
}

test('Make the rest carries on after the one-run refusal of a clip: the later shots still start, and no error is shown', async () => {
  const state = onlyLooks({ 1: 'clip', 3: 'screen', 4: 'face' });
  const asked = [];
  const remake = async (id, lineId) => {
    asked.push(lineId);
    if (lineId === state.lines[1].lineId) throw Object.assign(new Error('One AI clip is made at a time for this video. It starts when the one being made is done.'), { code: 'clip_run_active' });
    return {};
  };
  const s = restScreen(state, remake);
  await s.actions.makeRest();
  assert.deepEqual(asked, idsOf(state, 1, 3), 'the screen shot after the clip was still asked for');
  assert.equal(s.box.ui.error, null);
});

test('Make the rest carries on after any other refusal too, then shows the first one with its Fix', async () => {
  const state = onlyLooks({ 1: 'screen', 2: 'screen', 3: 'screen' });
  const asked = [];
  const remake = async (id, lineId) => {
    asked.push(lineId);
    if (lineId !== state.lines[3].lineId) throw Object.assign(new Error(`Refused ${lineId}`), { code: 'shot_queue_full', hint: 'Wait for one to finish.' });
    return {};
  };
  const s = restScreen(state, remake);
  await s.actions.makeRest();
  assert.deepEqual(asked, idsOf(state, 1, 2, 3));
  assert.deepEqual([s.box.ui.error?.message, s.box.ui.error?.fix], [`Refused ${state.lines[1].lineId}`, 'Wait for one to finish.']);
});

test('a Paper drawing he chose is its own picture; only when its file is gone is the picture a sample, and it says so', () => {
  const chosen = (over) => make((m) => {
    m.lines[1].look = 'riso';
    m.lines[1].frame = { kind: 'sample', url: '/v5/looks/riso.jpg', text: null, real: false };
    m.shots = [...m.shots.filter((s) => s.lineId !== m.lines[1].lineId), shot(m.lines[1].lineId, { look: 'riso', needsShot: false, pick: { route: 'riso-still', url: CLIP_URL }, ...over })];
    return m;
  });
  assert.equal(shotCards(chosen({}))[1].sample, false);
  assert.equal(shotCards(chosen({}))[1].video, CLIP_URL);
  const card = shotCards(chosen({ saved: { verdict: 'gone', reason: 'file_missing' } }))[1];
  assert.equal(card.sample, true);
  assert.match(textOf(shotCardView(card)), /Sample of this style/);
  assert.equal(shotCards(make())[1].sample, false, 'only a picked drawing');
});
