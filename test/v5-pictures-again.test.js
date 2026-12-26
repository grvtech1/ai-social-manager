// "Write it again" and "Draw it again" on a picture post, with stubs only. Writing again sets this post aside for good and makes a NEW one, so the question comes
// first and one request goes out; the page then opens the new post. A post whose words are there is only drawn again: no AI, no words lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlow } from '../public/v5/features/pictures/picture.flow.js';
import { wireDecide } from '../public/v5/features/pictures/picture.decide.wire.js';
import { decide } from '../public/v5/features/pictures/picture.decide.model.js';
import { askView, barView, nextView, rewriteRow } from '../public/v5/features/pictures/picture.decide.view.js';
import { againMoreView } from '../public/v5/features/pictures/again.view.js';
import { SET_ASIDE } from '../public/v5/features/pictures/again.model.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { pictureView } from '../public/v5/features/pictures/picture.view.js';
import { drawAgain, writeAgain } from '../public/v5/features/pictures/pictures.api.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';
import { PIC } from '../public/v5/strings/en.pictures.js';

const files = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, jpg: `/files/p/ip_f/${i + 1}.jpg` }));
const base = (over = {}) => ({
  id: 'ip_f', title: 'Post', kind: 'news', template: 'classic', state: 'review', spec: { slides: [{}, {}, {}] }, slideFiles: files(3), slideText: [], caption: 'c', renderIssues: [], job: null,
  igUrl: null, fbUrl: null, ytUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null, facebookSendAgain: null, importStatus: null, lastError: null, generation: { method: 'ai' },
  instagram: { ready: true, missing: [] }, facebook: { ready: true, missing: [] }, publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {}, ...over,
});
const OPTIONS = { daily: { ai: 'main' }, templates: [['newsroom', ['news']], ['chat', ['daily', 'work']], ['classic', ['news', 'daily', 'work']], ['quiz', ['news', 'daily', 'work']]].map(([id, kinds]) => ({ id, name: id, help: id, kinds })) };
const refused = (status, message, code = 'conflict') => Object.assign(new Error(message), { status, code, hint: '' });
const NO_WORDS = { state: 'failed', spec: null, slideFiles: [], caption: null, lastError: 'The AI did not answer in time' };

function rig(start = {}, { write = async () => 'ip_new1', options = async () => OPTIONS, block = () => '', read = () => {} } = {}) {
  const server = { detail: base(start), log: [], went: [], parts: [], reads: 0 };
  let shown = server.detail;
  const flow = createFlow({
    calls: {
      writeAgain: async (words) => { server.log.push(['writeAgain', words]); return write(words); },
      drawAgain: async () => { server.log.push(['drawAgain']); server.detail = { ...server.detail, state: 'generating', slideFiles: [], job: { type: 'imagepost.make', status: 'queued' } }; },
      options,
    },
    detail: () => shown, reload: async () => { server.reads += 1; read(); shown = server.detail; }, onChange: (_, part) => server.parts.push(part ?? 'page'), go: (id) => server.went.push(id), block,
  });
  const say = () => String(barView(flow.choices(), flow.state()));
  const ask = () => String(askView(flow.choices(), flow.state()));
  return { server, flow, say, ask, reread: () => { shown = server.detail; flow.refresh(); } };
}

test('where it stands: the main button when there are no words, beside Draw it again when there are, quietly under a post he can still change', () => {
  const of = (over) => { const d = base(over); const c = decide(d, pictureModel(d)); return [c.main?.key ?? null, c.rewrite]; };
  assert.deepEqual(of(NO_WORDS), ['rewrite', null]);
  assert.deepEqual(of({ state: 'generating', spec: null, slideFiles: [] }), ['rewrite', null], 'stopped while the AI was writing');
  assert.deepEqual(of({ state: 'generating', slideFiles: [] }), ['redraw', 'bar'], 'stopped while the app was drawing his words');
  assert.deepEqual(of({ state: 'failed' }), ['redraw', 'bar']);
  assert.deepEqual(of({ state: 'review' }), ['approve', 'slides']);
  assert.deepEqual(of({ state: 'approved' }), ['post', 'slides']);
  assert.deepEqual(of({ state: 'rejected', lastError: 'Too wordy' }), [null, 'bar']);
  for (const over of [{ state: 'published', igPostedAt: 'x' }, { state: 'publishing' }, { state: 'generating', job: { type: 'imagepost.make', status: 'running' } }]) assert.equal(of(over)[1], null, over.state);
});

test('never for a post the server refuses to write again: his imported design, a single picture, one that was set aside already', () => {
  const of = (over) => { const d = base(over); return decide(d, pictureModel(d)); };
  assert.equal(of({ importStatus: 'verified' }).rewrite, null);
  assert.equal(of({ spec: { format: 'single', slides: [{}] } }).rewrite, null);
  const aside = of({ state: 'rejected', lastError: SET_ASIDE });
  assert.deepEqual([aside.rewrite, aside.sentence], [null, MAKE.again.setAside]);
  assert.equal(pictureModel(base({ state: 'rejected', lastError: SET_ASIDE })).why, null, 'the server\u2019s note is not shown as his own');
  const lost = of({ ...NO_WORDS, importStatus: 'verified' });
  assert.deepEqual([lost.main, lost.rewrite], [null, null]);
});

test('the question comes first, says there is no Undo, and nothing is sent by opening it, typing, choosing a look or closing it', async () => {
  const r = rig({ state: 'approved' });
  await r.flow.press('rewrite');
  const html = r.ask();
  assert.match(html, /set aside for good\. There is no Undo\./);
  assert.match(html, /needs your approval again/);
  assert.match(html, /role="alertdialog"/);
  r.flow.typed('shorter'); r.flow.looks(); r.flow.look('quiz');
  r.flow.cancel();
  assert.equal(r.flow.state().ask, null);
  assert.deepEqual(r.server.log, []);
  await r.flow.press('rewrite');
  assert.match(r.ask(), />shorter<\/textarea>/, 'what he typed is still there');
});

test('one yes is one request with his words and the look, then the new post opens; nothing more can be pressed here', async () => {
  const r = rig();
  await r.flow.press('rewrite');
  r.flow.typed('  Use shorter words '); r.flow.look('quiz');
  await Promise.all([r.flow.confirm(), r.flow.confirm()]);
  assert.deepEqual(r.server.log, [['writeAgain', { instructions: 'Use shorter words', template: 'quiz' }]]);
  assert.deepEqual(r.server.went, ['ip_new1']);
  await r.flow.press('approve'); await r.flow.press('rewrite');
  assert.equal(r.server.log.length, 1);
});

test('without a pick the look stays: no look is sent, so the server takes the one the post has', async () => {
  const r = rig(NO_WORDS);
  await r.flow.press('rewrite');
  assert.doesNotMatch(r.ask(), /no Undo/i, 'a post without words has nothing to lose');
  assert.match(r.ask(), />Not now</);
  await r.flow.confirm();
  assert.deepEqual(r.server.log, [['writeAgain', { instructions: '', template: null }]]);
});

test('the looks are read when the question opens: the one it has, the app\u2019s choice, and the others that suit; who writes it and what it costs is said', async () => {
  const r = rig();
  await r.flow.press('rewrite');
  assert.equal(r.server.parts.at(-1), 'again', 'only the looks are drawn: the box he types in is not touched');
  assert.match(r.ask(), new RegExp(MAKE.new.bar.main.slice(0, 40)));
  assert.doesNotMatch(r.ask(), /\/preview"/, 'no cover until he asks');
  r.flow.looks();
  const { ask, again } = r.flow.state();
  const html = String(againMoreView(ask, again));
  assert.deepEqual([...html.matchAll(/value="([^"]+)"/g)].map((m) => m[1]), ['same', 'auto', 'newsroom', 'quiz']);
  assert.match(html, /value="same" checked><span class="pic-lk-print" aria-hidden="true"><img src="[^"]*\/classic\/preview"/, 'the look it has shows its own cover');
  assert.equal((html.match(/\/classic\/preview"/g) ?? []).length, 1);
});

test('the looks could not be read: the question still works, with the look it has', async () => {
  const r = rig({}, { options: async () => { throw refused(500, 'x'); } });
  await r.flow.press('rewrite');
  await r.flow.confirm();
  assert.equal(r.server.log.length, 1);
});

test('the post changed while the question stood open (approved in another tab, other words): nothing is sent, he is told to look again', async () => {
  for (const change of [{ state: 'approved' }, { specHash: 'h2' }]) {
    const unseen = rig({ specHash: 'h1' });
    await unseen.flow.press('rewrite');
    unseen.server.detail = { ...unseen.server.detail, ...change };
    await unseen.flow.confirm();
    assert.deepEqual([unseen.server.log, unseen.server.went], [[], []]);
    assert.ok(unseen.say().includes(PIC.error.changed), JSON.stringify(change));
    await unseen.flow.press('rewrite');
    assert.equal(unseen.flow.state().ask.approved, change.state === 'approved', 'the question he opens now is about the post as it is');

    const seen = rig({ specHash: 'h1' });
    await seen.flow.press('rewrite');
    seen.server.detail = { ...seen.server.detail, ...change };
    seen.reread();
    assert.equal(seen.flow.state().ask, null, 'read by the page meanwhile: the question closes');
    assert.ok(seen.say().includes(PIC.error.changed));
  }
});

test('the post cannot be read right before: nothing is sent, the reason is said, and he can press again', async () => {
  let down = true;
  const r = rig({}, { read: () => { if (down) throw Object.assign(new Error('offline'), { status: 0, code: 'offline' }); } });
  await r.flow.press('rewrite'); await r.flow.confirm();
  assert.deepEqual(r.server.log, []);
  assert.equal(r.flow.state().hold, '');
  assert.ok(r.flow.state().error);
  down = false;
  await r.flow.press('rewrite'); await r.flow.confirm();
  assert.equal(r.server.log.length, 1);
});

test('no clear answer: held, with the way to the list; it is never sent twice', async () => {
  const r = rig({}, { write: async () => { throw Object.assign(new Error('offline'), { status: 0, code: 'offline' }); } });
  await r.flow.press('rewrite'); await r.flow.confirm();
  assert.equal(r.server.reads, 2, 'read before the press goes out, and again after: it may be set aside already');
  assert.match(r.say(), /No clear reply\.[^<]*<a class="link" href="#\/pictures">/);
  await r.flow.press('rewrite'); await r.flow.confirm();
  assert.equal(r.server.log.length, 1);
});

test('its news story is gone: said in plain words, this post stays, and a new one is one press away', async () => {
  const r = rig({}, { write: async () => { throw refused(409, 'This news topic cannot be used for an image post'); } });
  await r.flow.press('rewrite'); await r.flow.confirm();
  assert.match(r.say(), /This post stays as it is\.\s*<a class="link" href="#\/pictures\/new">Start a new post<\/a>/);
  assert.equal(r.flow.choices().main.key, 'approve', 'and it can still be approved');
});

test('words that are not saved yet are waited for: the question does not open, the reason is said', async () => {
  const r = rig({}, { block: () => 'Your last change is not saved yet.' });
  await r.flow.press('rewrite');
  assert.equal(r.flow.state().ask, null);
  assert.match(r.say(), /Your last change is not saved yet\./);
});

test('Draw it again is one request without a question; done is said only when the reading shows it', async () => {
  const r = rig({ state: 'failed', lastError: 'Chrome closed' });
  assert.match(r.say(), /Your words are saved/);
  await Promise.all([r.flow.press('redraw'), r.flow.press('redraw')]);
  assert.deepEqual(r.server.log, [['drawAgain']]);
  assert.equal(r.flow.state().done, MAKE.draw.done);
});

test('the page of a post the AI is still writing says so, and a post without an AI names the key it needs', () => {
  const writing = pictureModel(base({ state: 'generating', spec: null, caption: null, slideFiles: [], job: { type: 'imagepost.make', status: 'running' } }));
  const html = String(pictureView(writing));
  assert.match(html, /Writing your post/);
  assert.match(html, /The caption comes together with the pictures/);
  assert.match(html, />Being written</, 'not "Being drawn": there is nothing to draw yet');
  assert.match(String(pictureView(pictureModel(base({ state: 'generating', job: { type: 'imagepost.make', status: 'running' } })))), />Being drawn</);
  assert.equal(decide(base({ state: 'generating', spec: null, job: { type: 'imagepost.make', status: 'running' } }), writing).sentence, MAKE.writing.line);
  const noKey = String(pictureView(pictureModel(base({ ...NO_WORDS, lastError: 'No AI is set up to write this post: add your free Gemini key' }))));
  assert.match(noKey, /add your free Gemini key <a class="link" href="#\/settings\/accounts\?field=gemini_api_key">/);
  const form = String(pictureView(pictureModel(base({ generation: { method: 'template' } }))));
  assert.match(form, /fixed form[^<]*<a class="link" href="#\/settings\/accounts\?field=gemini_api_key">/);
  assert.doesNotMatch(String(pictureView(pictureModel(base()))), /fixed form/);
});

test('the buttons: failed without words has one main button and no second one; a post he can use keeps it with the slides, out of the bar and the side', () => {
  const of = (over) => { const d = base(over); const c = decide(d, pictureModel(d)); const st = { ask: null, busy: '', error: '', done: '', hold: '', reason: '', off: [], focus: '', way: '' }; return [String(barView(c, st)), String(nextView(c, st)), String(rewriteRow(c))]; };
  const [failed, , row] = of(NO_WORDS);
  assert.equal(row, '');
  assert.equal((failed.match(/data-pic="rewrite"/g) ?? []).length, 1);
  assert.match(failed, /class="btn k pic-main" data-pic="rewrite"/);
  const [bar, side, slides] = of({});
  assert.doesNotMatch(bar + side, /rewrite/);
  assert.match(slides, /data-pic="rewrite"/);
});

test('the wires: the words, the look and the covers reach the flow; a double press of the yes reaches it once', () => {
  const on = [];
  const view = { addEventListener: (type, fn) => on.push([type, fn]), querySelector: () => null };
  const fire = (type, ev) => { for (const [t, fn] of on) if (t === type) fn(ev); };
  const press = (pic) => fire('click', { target: { closest: (sel) => (sel === '[data-pic]' ? { dataset: { pic } } : null) } });
  const log = [];
  const flow = Object.fromEntries(['press', 'toggle', 'cancel', 'confirm', 'mark', 'typed', 'look', 'looks'].map((n) => [n, (...a) => log.push([n, ...a])]));
  wireDecide({ view, flow, ui: {}, signal: undefined });
  press('rewrite'); press('looks');
  fire('input', { target: { id: 'pic-again', value: 'shorter' } });
  fire('change', { target: { name: 'pic-again-look', value: 'quiz' } });
  press('confirm'); press('confirm');
  assert.deepEqual(log, [['press', 'rewrite'], ['looks'], ['typed', 'shorter'], ['look', 'quiz'], ['confirm']]);
});

test('the calls: only what he filled in is sent, the new id comes back; drawing again reads the newest words first', async () => {
  const seen = [];
  const api = async (method, path, body) => { seen.push([method, path, body]); return method === 'GET' ? { spec: { slides: [{ type: 'cover', hook: 'Newest' }] } } : { post: { id: 'ip_b2' }, job: {} }; };
  assert.equal(await writeAgain(api, 'ip_a1', { instructions: '', template: null }), 'ip_b2');
  await writeAgain(api, 'ip_a1', { instructions: 'Shorter', template: 'quiz' });
  await drawAgain(api, 'ip_a1');
  assert.deepEqual(seen, [
    ['POST', '/api/image-posts/ip_a1/rewrite', {}], ['POST', '/api/image-posts/ip_a1/rewrite', { instructions: 'Shorter', template: 'quiz' }],
    ['GET', '/api/image-posts/ip_a1', undefined], ['PUT', '/api/image-posts/ip_a1/slides', { slides: [{ type: 'cover', hook: 'Newest' }] }],
  ]);
});
