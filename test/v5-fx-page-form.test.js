// "The page at your words" in the effects panel, with a stand-in screen and a made-up page. Nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FX } from '../public/v5/strings/en.effects.js';
import { at, screen, settle } from './v5-fx-screen-helpers.js';

const LINK = 'https://example.org/seeds';
const SHEET = 'A seed coat keeps the water out until spring comes round again'.split(' ');
const words = SHEET.map((w, i) => [w, 40 + (i % 6) * 130, 200 + Math.floor(i / 6) * 50, 110, 30, 0]);
/** A picture that "loads" one tick after it is given its address. */
class Picture {
  addEventListener(type, fn) { if (type === 'load') this.loaded = fn; }
  set src(_url) { Object.assign(this, { naturalWidth: 900, naturalHeight: 1600 }); setImmediate(() => this.loaded()); }
}
const taken = { id: 'ast_old', original_name: 'example.org (2026-01-02).png' };

/** The app's own routes for pages. `capture`: what the capture does (an Error is thrown), `hold`: it waits to be let go. */
function pageServer({ capture = null, hold = false } = {}) {
  const captured = [];
  let release = () => {};
  const server = (method, path, data) => {
    if (method === 'POST' && path.endsWith('/pages/capture')) {
      captured.push(data);
      const answer = () => { if (capture instanceof Error) throw capture; return { asset: { id: 'ast_new' }, page: {} }; };
      return hold ? new Promise((done) => { release = () => done(); }).then(answer) : Promise.resolve().then(answer);
    }
    const sheet = /^\/api\/assets\/(\w+)\/page$/.exec(path);
    if (sheet) return { asset: { url: `/files/uploads/pages/${sheet[1]}.png`, original_name: 'example.org (2026-01-02).png' }, words, css: { w: 900 }, fields: [], blurred: {} };
    if (path.endsWith('/presenter')) return Promise.resolve({ sources: [{ id: 'src1', publisher: 'Example Garden', title: 'Seeds', url: LINK }], files: { pages: [taken] } });
    return undefined;
  };
  return { server, captured, release: () => release() };
}

const turn = async () => { for (let k = 0; k < 8; k += 1) await settle(); };
const shown = (p) => p.html().replace(/\s+/g, ' ');

/** The panel with the two fields open, for the words of the second sentence. */
async function asking(options = {}, effect = 'page') {
  const served = pageServer(options);
  const p = screen({ effects: options.effects ?? [], server: served.server, image: Picture });
  await p.outside({ fxline: '1' });
  await turn();
  await p.press({ fxLib: effect, fxAsks: '' });
  await turn();
  return { p, ...served };
}
const give = async (p, link, on) => {
  await p.type({ fxPage: 'url' }, link);
  await p.type({ fxPage: 'words' }, on);
  await p.press({ fxDo: 'getpage' });
  await turn();
};

test('Page close-up on words without a web page asks for the link and the words', async () => {
  const served = pageServer();
  const p = screen({ effects: [], server: served.server, image: Picture });
  await p.outside({ fxline: '1' });
  await turn();
  assert.match(shown(p), /data-fx-lib="page" data-fx-asks/);
  assert.doesNotMatch(shown(p), /data-fx-lib="page"[^>]*aria-disabled/);
  assert.match(shown(p), new RegExp(FX.web.askPage));
  await p.press({ fxLib: 'page', fxAsks: '' });
  await turn();
  for (const text of [FX.web.link, FX.web.words, FX.web.get, 'Example Garden: Seeds', 'example.org (2026-01-02)']) assert.ok(shown(p).includes(text), text);
  assert.equal(p.sent.length, 0, 'nothing is added yet');
});

test('Get the page takes the page and adds the effect with it in one step', async () => {
  const { p, captured } = await asking();
  await give(p, ` ${LINK} `, ' the water out ');
  assert.deepEqual(captured, [{ url: LINK, top: 'the water out' }]);
  assert.equal(p.sent.length, 1, 'one command, so one Undo');
  assert.deepEqual([p.sent[0].type, p.sent[0].effect, p.sent[0].params.from], ['effect.set', 'page', { assetId: 'ast_new', text: 'the water out' }]);
  assert.equal(p.sent[0].firstWord, at('Water'));
});

test('a link or words left out, and words that are not on the page: a plain line, and nothing is added', async () => {
  const { p, captured } = await asking();
  await give(p, 'example', 'the water out');
  assert.ok(shown(p).includes(FX.web.needLink));
  await give(p, LINK, '  ');
  assert.ok(shown(p).includes(FX.web.needWords));
  assert.equal(captured.length, 0, 'no page is taken for an incomplete form');
  await give(p, LINK, 'the fire in');
  assert.ok(shown(p).includes(FX.wordsNotThere));
  assert.equal(p.say.textContent, FX.wordsNotThere, 'read out as well');
  assert.equal(p.sent.length, 0);
  await give(p, LINK, 'the water out');
  assert.equal(captured.length, 1, 'the page just taken holds the words: it is not taken again');
  assert.equal(p.sent[0].params.from.assetId, 'ast_new');
});

test('a page chosen from the list is not taken again', async () => {
  const { p, captured } = await asking();
  p.change({ fxPage: 'pick' }, 'pic:ast_old');
  await p.type({ fxPage: 'words' }, 'until spring');
  await p.press({ fxDo: 'getpage' });
  await turn();
  assert.equal(captured.length, 0);
  assert.deepEqual(p.sent[0].params.from, { assetId: 'ast_old', text: 'until spring' });
});

test('a source chosen from the list fills the link', async () => {
  const { p, captured } = await asking();
  p.change({ fxPage: 'pick' }, 'src:src1');
  assert.ok(shown(p).includes(`value="${LINK}"`));
  assert.ok(shown(p).includes('value="src:src1" selected'), 'the list shows what he chose');
  await p.type({ fxPage: 'words' }, 'until spring');
  await p.press({ fxDo: 'getpage' });
  await turn();
  assert.deepEqual(captured, [{ url: LINK, top: 'until spring' }]);
});

test('two presses take one page, and a panel closed meanwhile adds nothing, also when opened again on the same words', async () => {
  const { p, captured, release } = await asking({ hold: true });
  await give(p, LINK, 'the water out');
  assert.ok(shown(p).includes(FX.web.getting));
  await p.press({ fxDo: 'getpage' });
  assert.equal(captured.length, 1);
  await p.press({ fxDo: 'close' });
  await p.outside({ fxline: '1' });
  await turn();
  await p.press({ fxLib: 'page', fxAsks: '' });
  release();
  await turn();
  assert.equal(p.sent.length, 0);
});

test('while a page is being taken, leaving Edit has something to lose; a panel he closed has not', async () => {
  const { p, release } = await asking({ hold: true });
  assert.equal(p.fx.unsaved(), 0);
  await give(p, LINK, 'the water out');
  assert.equal(p.fx.unsaved(), 1, 'the page would not go in');
  release();
  await turn();
  assert.deepEqual([p.sent.length, p.fx.unsaved()], [1, 0], 'it is in');
  const other = await asking({ hold: true });
  await give(other.p, LINK, 'the water out');
  await other.p.press({ fxDo: 'close' });
  assert.equal(other.p.fx.unsaved(), 0, 'he let it go himself');
  other.release();
});

test('a page the app could not take says what to do', async () => {
  const { p } = await asking({ capture: Object.assign(new Error('busy'), { code: 'busy' }) });
  await give(p, LINK, 'the water out');
  assert.ok(shown(p).includes(FX.web.busy));
  assert.ok(shown(p).includes(FX.web.get) && !shown(p).includes(FX.web.getting), 'he can press again');
});

const anchored = (word) => ({ takeId: 'take1', sceneId: 's2', firstWord: at(word), lastWord: at(word), lead: 0, lag: 0 });
const withPage = { id: 'fx1', effect: 'page', v: 1, anchor: anchored('Water'), params: { tilt: 0.2, from: { assetId: 'ast_old', text: 'until spring' } } };

test('the settings of an effect with its own page: what it shows, taking it off, and "Reset all" keeps it', async () => {
  const served = pageServer();
  const p = screen({ effects: [withPage], server: served.server, image: Picture });
  await p.open();
  await turn();
  assert.ok(shown(p).includes('Its page: example.org (2026-01-02). Words: &quot;until spring&quot;'), shown(p));
  await p.press({ fxReset: '*' });
  assert.deepEqual(p.sent.at(-1).reset, ['tilt']);
  await p.press({ fxReset: 'from' });
  assert.deepEqual(p.sent.at(-1).reset, ['from']);
});

test('a marker line on words with a close-up is offered that page and asks only for the words', async () => {
  const { p, captured } = await asking({ effects: [{ ...withPage, anchor: { ...anchored('Water'), lastWord: at('slowly.') } }] }, 'marker');
  assert.ok(shown(p).includes(FX.web.wordsMark));
  assert.ok(shown(p).includes('value="pic:ast_old" selected'));
  await p.type({ fxPage: 'words' }, 'seed coat');
  await p.press({ fxDo: 'getpage' });
  await turn();
  assert.equal(captured.length, 0);
  assert.deepEqual([p.sent[0].effect, p.sent[0].params.from], ['marker', { assetId: 'ast_old', text: 'seed coat' }]);
});

for (const effect of ['marker', 'circle']) {
  test(`a ${effect} on words without a web page: the panel asks which page, and the page brings its close-up along in one step`, async () => {
    const { p, captured } = await asking({}, effect);
    assert.ok(shown(p).includes('It draws on a web page. Which page?'), 'said where he pressed');
    assert.ok(shown(p).includes('data-fx-page="url"'), 'with the link field right there');
    assert.doesNotMatch(shown(p), /\bMake\b/);
    await give(p, LINK, 'the water out');
    assert.equal(captured.length, 1);
    assert.equal(p.sent.length, 1, 'one step, so one Undo');
    const from = { assetId: 'ast_new', text: 'the water out' };
    assert.deepEqual(p.sent[0].map((c) => [c.type, c.effect, c.params.from, c.firstWord, c.lastWord]), ['page', effect].map((name) => ['effect.set', name, from, at('Water'), at('slowly.')]));
  });
}

test('a line whose close-up cannot stand there: the reason is in the panel, his link and his words stay, and nothing is added', async () => {
  const other = { ...withPage, params: { from: { assetId: 'ast_old', text: 'until spring' } } };
  const { p } = await asking({ effects: [other] }, 'marker');
  await give(p, LINK, 'the water out'); // another page than the one that is up on these words
  assert.equal(p.sent.length, 0);
  assert.ok(shown(p).includes(FX.web.otherUp));
  assert.ok(shown(p).includes(`value="${LINK}"`) && shown(p).includes('value="the water out"'));
});

test('a line that lost its page: the page he gives in its settings brings the close-up along, in one step', async () => {
  const served = pageServer();
  const bare = { id: 'fx1', effect: 'marker', v: 1, anchor: { ...anchored('Water'), lastWord: at('slowly.') }, params: {} };
  const p = screen({ effects: [bare], server: served.server, image: Picture });
  await p.open();
  await turn();
  assert.ok(shown(p).includes('data-fx-page="url"'), 'the link field is open');
  await give(p, LINK, 'the water out');
  const from = { assetId: 'ast_new', text: 'the water out' };
  assert.equal(p.sent.length, 1);
  assert.deepEqual(p.sent[0].map((c) => [c.id ?? c.effect, c.params]), [['fx1', { from }], ['page', { from }]]);
});

test('a saved look of a line, on words without a web page, asks for the page too and keeps the look', async () => {
  const served = pageServer();
  const p = screen({ effects: [], looks: [{ id: 'lk1', name: 'Red line', effect: 'marker', params: { colour: 'red' } }], server: served.server, image: Picture });
  await p.outside({ fxline: '1' });
  await turn();
  await p.press({ fxLook: 'lk1' });
  await turn();
  assert.equal(p.sent.length, 0);
  assert.ok(shown(p).includes('It draws on a web page. Which page?'));
  await give(p, LINK, 'the water out');
  assert.deepEqual(p.sent[0].map((c) => [c.effect, c.params.colour, c.params.from.assetId]), [['page', undefined, 'ast_new'], ['marker', 'red', 'ast_new']]);
});

test('no connection, and a page behind a login: it says so, and he can press again', async () => {
  const said = async (error) => {
    const { p } = await asking({ capture: Object.assign(new Error(error.message), error) });
    await give(p, LINK, 'the water out');
    assert.equal(p.sent.length, 0);
    assert.ok(shown(p).includes(FX.web.get) && !shown(p).includes(FX.web.getting));
    return p.say.textContent;
  };
  const away = 'The page did not open. Check the link and your internet connection, then press "Get the page" again.';
  assert.equal(await said({ code: 'fetch_failed', message: 'Could not resolve example.org' }), away);
  assert.equal(await said({ code: 'capture_failed', message: 'The page did not load (net::ERR_INTERNET_DISCONNECTED)' }), away);
  assert.equal(await said({ code: 'capture_login', message: 'This page asks for a login' }), 'This page opens only after a login, so the app cannot take it. Paste the link of a page that opens without one.');
});
