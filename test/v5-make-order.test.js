// Release 11, Make: what stands first. With something made the shots come right after the head and "Make the whole video
// another way" waits under them, folded. With nothing made "Or go shot by shot" is one line that says what is inside, and a
// press (or an address that names a line) opens it. The real route on a stand-in page with a stand-in server, made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const ID = 'cnt_makefixture01';
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => { setTimeout(resolve, 0); }); };

globalThis.document = { querySelector: () => null, addEventListener() {} };
globalThis.window = { addEventListener() {}, location: { hash: '' } };
globalThis.CSS ??= { escape: (s) => String(s) };
const { mount } = await import('../public/v5/features/make/make.route.js');
const { voiceView } = await import('../public/v5/features/make/voice.view.js');
const { fromMake } = await import('../public/v5/features/make/make.data.js');

const NO_VOICE = Object.freeze({ assetId: null, matches: null, measured: false, audioUrl: null });
const nothingMade = (m) => ({ ...m, shots: [], voice: NO_VOICE, lines: m.lines.map((l) => ({ ...l, look: null })) });
const SHOTS_AREA = Object.freeze(['#mk-looks', '#mk-board', '#mk-looks-under', '#mk-sel']);

async function open(t, { change = (m) => m, params = {}, words = null } = {}) {
  const answer = change(structuredClone(FIX.make));
  const api = async (method, path) => {
    if (words && path.startsWith('/api/voice-words/pending')) return structuredClone(words);
    if (path.endsWith('/make')) return structuredClone(answer);
    if (path.endsWith('/looks/estimates')) return structuredClone(FIX.estimates);
    if (path === '/api/preflight') return structuredClone(FIX.preflight);
    return structuredClone(FIX.waveform);
  };
  const slots = new Map();
  const slot = (sel) => { if (!slots.has(sel)) slots.set(sel, { innerHTML: '', contains: () => false, querySelector: () => null }); return slots.get(sel); };
  let shell = '';
  let onClick = null;
  const view = {
    get innerHTML() { return shell; },
    set innerHTML(v) { shell = String(v); },
    removeAttribute() {}, setAttribute() {},
    addEventListener(type, fn) { if (type === 'click') onClick = fn; },
    querySelector(sel) { if (!shell.includes('make-page')) return null; if (sel === '.make-page') return {}; return /^#mk-/.test(sel) ? slot(sel) : null; },
  };
  const cleanup = await mount(view, { name: 'make', rest: [ID], params }, { api });
  t.after(() => cleanup());
  await settle();
  return {
    shell: () => shell,
    html: (sel) => slot(sel).innerHTML,
    click: async (dataset) => { onClick({ target: { dataset, closest() { return this; } } }); await settle(); },
  };
}
const order = (shell, ids) => { const at = ids.map((id) => shell.indexOf(`id="${id}"`)); assert.ok(at.every((n) => n >= 0), `${ids} are all in the page`); return at.every((n, i) => i === 0 || n > at[i - 1]); };

test('something made: the shots come after the head, then the looks; the other ways wait under the shot, folded', async (t) => {
  const page = await open(t);
  assert.ok(order(page.shell(), ['mk-head', 'mk-bands', 'mk-board', 'mk-looks-under', 'mk-sel', 'mk-start']), page.shell());
  assert.match(page.html('#mk-board'), /class="mk-shot/);
  assert.match(page.html('#mk-looks-under'), /class="mk-looks"/);
  assert.equal(page.html('#mk-looks'), '', 'nothing stands between the head and the shots');
  assert.equal(page.html('#mk-choose'), '');
  assert.match(page.html('#mk-start'), /<details class="mk-startbox">\s*<summary/, 'one folded line');
  assert.match(page.html('#mk-start'), /Make the whole video another way/);
  for (const way of ['data-start="voice"', 'data-start="animated"', '#/record/']) assert.ok(page.html('#mk-start').includes(way), way);
});

test('a way that was opened stays unfolded', async (t) => {
  const page = await open(t);
  await page.click({ start: 'voice' });
  assert.match(page.html('#mk-start'), /<details class="mk-startbox" open>/);
});

test('nothing made: "Or go shot by shot" is one line that says what is inside; the shot board waits', async (t) => {
  const page = await open(t, { change: nothingMade });
  const n = FIX.make.lines.length;
  assert.match(page.html('#mk-choose'), /class="mk-choose"/, 'the three ways stand first');
  assert.equal(page.html('#mk-start'), '');
  assert.match(page.html('#mk-or'), /<button type="button" class="mk-fold" data-act="shots" aria-expanded="false"/);
  assert.match(page.html('#mk-or'), new RegExp(`${n} lines, no look yet`));
  assert.doesNotMatch(page.html('#mk-or'), /#\/captions\//, 'what is inside comes with the press');
  for (const sel of SHOTS_AREA) assert.equal(page.html(sel), '', sel);

  await page.click({ act: 'shots' });
  assert.match(page.html('#mk-or'), /aria-expanded="true"/);
  assert.match(page.html('#mk-or'), /#\/captions\//);
  assert.match(page.html('#mk-looks'), /class="mk-looks"/, 'the looks, with their Plan button, stand above the shots here');
  assert.match(page.html('#mk-board'), /class="mk-shot/);
  assert.match(page.html('#mk-sel'), /mk-sel/);

  await page.click({ act: 'shots' });
  assert.match(page.html('#mk-or'), /aria-expanded="false"/);
  for (const sel of SHOTS_AREA) assert.equal(page.html(sel), '', sel);
});

test('an address that names a line opens the shots; a line that is not there does not', async (t) => {
  const named = await open(t, { change: nothingMade, params: { shot: FIX.make.lines[1].lineId } });
  assert.match(named.html('#mk-or'), /aria-expanded="true"/);
  assert.match(named.html('#mk-board'), /class="mk-shot/);
  const other = await open(t, { change: nothingMade, params: { shot: 'no-such-line' } });
  assert.match(other.html('#mk-or'), /aria-expanded="false"/);
});

test('a voice stopped on words: its list has the one black button', async (t) => {
  const black = (markup) => [...markup.matchAll(/class="btn[^"]*\b(?:k|y)\b[^"]*"/g)].length;
  const words = { stopped: true, words: [{ key: 'kubectl', word: 'kubectl', times: 1 }], twoReadings: [] };
  for (const change of [(m) => m, nothingMade]) {
    const page = await open(t, { change, words });
    assert.equal(black(page.html('#mk-words')), 1, 'Save and make the voice');
    for (const sel of ['#mk-head', '#mk-choose', '#mk-start']) assert.equal(black(page.html(sel)), 0, sel);
  }
});

test('a face video with no recording yet:the voice comes with it, no AI voice to make', async () => {
  const state = fromMake(nothingMade({ ...structuredClone(FIX.make), presenter: 'camera' }), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
  const row = String(voiceView(state));
  assert.match(row, /Your own voice/);
  assert.match(row, /href="#\/record\/cnt_makefixture01"/);
  assert.doesNotMatch(row, /Voice not made yet|data-start="aivoice"/);
  assert.doesNotMatch(String(voiceView({ ...state, canWrite: false })), /href="#\/record\//, 'a phone only reads');
  const avatar = String(voiceView({ ...state, presenter: 'avatar' }));
  assert.match(avatar, /avatar clip/);
  assert.doesNotMatch(avatar, /data-start="aivoice"/);
});

test('a face video that is already made says the sound is from the recording, and asks for no recording', async () => {
  const state = fromMake(nothingMade({ ...structuredClone(FIX.make), presenter: 'camera' }), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
  const row = String(voiceView({ ...state, itemState: 'review_required' }));
  assert.match(row, /Your own voice, from your recording/);
  assert.doesNotMatch(row, /#\/record\/|data-start="aivoice"|Voice not made/);
});
