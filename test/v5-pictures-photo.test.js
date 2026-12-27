// A real photo or his own picture on a slide: nothing is sent without a press; his words are saved and the post is read again before the slides change; a
// screen picture needs his tick, a photo its credit; a double press sends once; a lost reply is never sent again; every word is escaped. Fake app only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhoto } from '../public/v5/features/pictures/photo.flow.js';
import { FILE_MAX, afterChoices, afterOf, isSearchKey, ownProblem, photoBody, photoRows, shotBody, uploadQuery } from '../public/v5/features/pictures/photo.model.js';
import { photoRow, photoSheet } from '../public/v5/features/pictures/photo.view.js';
import { moreApi } from '../public/v5/features/pictures/more.api.js';
import { MORE } from '../public/v5/strings/en.pictures-more.js';

const P = MORE.photo;
const PNG = Object.freeze({ name: 'screen.png', type: 'image/png', size: 2000 });
const slides = () => [{ type: 'cover', hook: 'Made up hook' }, { type: 'point', heading: 'One' }, { type: 'point', heading: 'Two' }, { type: 'cta', headline: 'Save it' }];
const lost = () => Object.assign(new Error('no reply'), { status: 0, code: 'offline' });

/** A page on a fake app. `answers[name]` = an Error to throw once; `arrives` = the slide is stored although the reply is lost. */
function rig({ saved = true, job = null, open = true, arrives = true, search = null, hold = () => null } = {}) {
  const app = { slides: slides(), sent: [], answers: {}, job, open, words: {} };
  const send = (name, value, answer, change) => async () => {
    app.sent.push([name, value]);
    await hold(name);
    const bad = app.answers[name];
    if (bad) { delete app.answers[name]; if (bad.code === 'offline' && arrives) change?.(); throw bad; }
    change?.();
    return answer;
  };
  const calls = {
    searchPhotos: (q) => send('search', q, search ?? { results: [{ title: 'File:Made up bridge.jpg', credit: 'Photo: A Person, CC BY 4.0', license: 'CC BY 4.0', thumb: '/media/a/t.jpg', page: 'https://commons.wikimedia.org/wiki/File:X' }] })(),
    addPhoto: (body) => send('addPhoto', body, {}, () => { app.slides = [app.slides[0], { type: 'shot', assetId: 'ast_photo1' }, ...app.slides.slice(1)]; })(),
    upload: (file, params) => send('upload', params, { id: 'ast_mine01' })(),
    privacyChecked: (id) => send('privacy', id, {})(),
    addShot: (body) => send('shot', body, {}, () => { app.slides = [...app.slides.slice(0, 1), { type: 'shot', assetId: body.assetId }, ...app.slides.slice(1)]; })(),
  };
  const editor = { saveNow: async () => { app.sent.push(['save']); return saved; }, doc: () => ({ slides: app.slides }), view: () => ({ arranging: app.open }) };
  const kept = { read: (k) => app.words[k] ?? '', keep: (k, v) => { app.words[k] = v; } };
  const flow = createPhoto({ calls, editor, kept, reload: async () => { app.sent.push(['read']); }, raw: () => ({ job: app.job, template: 'classic', kind: 'news', title: 'A made up story', spec: {} }) });
  return { app, flow, names: () => app.sent.map(([n]) => n) };
}

test('opening sends nothing; the search box starts with the story; typing sends nothing; Search sends the words once', async () => {
  const { app, flow } = rig();
  flow.open('real');
  assert.equal(flow.state().q, 'A made up story');
  flow.typed('q', 'bridge');
  assert.deepEqual(app.sent, []);
  await Promise.all([flow.search(), flow.search()]);
  assert.deepEqual(app.sent, [['search', 'bridge']]);
  assert.equal(flow.state().rows.length, 1);
  assert.equal(app.words.q, 'bridge', 'the words stay in the browser');
  flow.typed('q', 'a');
  await flow.search();
  assert.equal(flow.state().error, P.short);
  assert.equal(app.sent.length, 1);
});

test('a photo: saved and read first, one request for a double press, then the sheet closes and says it', async () => {
  const { app, flow, names } = rig();
  flow.open('real');
  await flow.search();
  app.sent.length = 0;
  await Promise.all([flow.use(0, 'slide'), flow.use(0, 'slide')]);
  assert.deepEqual(names(), ['save', 'read', 'addPhoto', 'read']);
  assert.deepEqual(app.sent[2][1], { title: 'File:Made up bridge.jpg', use: 'slide', after: 0, heading: null, caption: null });
  assert.equal(flow.state().open, false);
  assert.equal(flow.state().say, P.addedPhoto);
});

test('a photo on the cover empties nothing he typed for a slide, nor the picture he picked', async () => {
  const { flow, app } = rig();
  flow.open('real');
  await flow.search();
  flow.typed('heading', 'Kept words');
  flow.file(PNG);
  await flow.use(0, 'cover');
  assert.equal(flow.state().heading, 'Kept words');
  assert.equal(app.words.heading, 'Kept words');
  assert.equal(flow.state().file, PNG);
});

test('nothing is added while his words are not saved, while the app draws, or when the post can no longer be changed', async () => {
  for (const [options, why] of [[{ saved: false }, P.notSaved], [{ job: { type: 'imagepost.make' } }, P.wait], [{ open: false }, P.moved]]) {
    const { app, flow, names } = rig(options);
    flow.open('own');
    flow.file(PNG);
    flow.typed('tick', true);
    await flow.addOwn();
    assert.equal(flow.state().error, why);
    assert.equal(names().includes('upload'), false);
    assert.equal(app.slides.length, 4);
  }
});

test('a screen picture: without the tick nothing is sent; with it upload, the tick, then the slide after the one in his hand', async () => {
  const { app, flow, names } = rig();
  flow.open('own');
  flow.file(PNG);
  await flow.addOwn();
  assert.equal(flow.state().error, P.needTick);
  assert.deepEqual(app.sent, []);
  flow.typed('tick', true);
  flow.typed('heading', ' My screen ');
  flow.choose('picked', '2');
  await flow.addOwn();
  assert.deepEqual(names(), ['save', 'read', 'upload', 'privacy', 'shot', 'read']);
  assert.deepEqual(app.sent[2][1], { kind: 'screenshot', usage_rights: 'owned', filename: 'screen.png' });
  assert.deepEqual(app.sent[4][1], { assetId: 'ast_mine01', heading: 'My screen', caption: null, after: 2 });
  assert.equal(app.words.heading, '', 'the words of a picture that is in are forgotten');
});

test('a new file asks for the tick again', () => {
  const { flow } = rig();
  flow.open('own');
  flow.file(PNG);
  flow.typed('tick', true);
  flow.file({ ...PNG, name: 'other.png' });
  assert.equal(flow.state().tick, false);
});

test('a photo of his own goes with its credit and no privacy call', async () => {
  const { app, flow, names } = rig();
  flow.open('own');
  flow.file(PNG);
  flow.choose('kind', 'photo');
  await flow.addOwn();
  assert.equal(flow.state().error, P.needCredit);
  flow.typed('credit', 'Photo: me');
  await flow.addOwn();
  assert.equal(flow.state().error, P.needRights);
  flow.typed('rights', true);
  await flow.addOwn();
  assert.equal(names().includes('privacy'), false);
  assert.equal(app.sent.find(([n]) => n === 'shot')[1].credit, 'Photo: me');
});

test('a refused slide keeps everything he filled in, and the file is not stored twice', async () => {
  const { app, flow, names } = rig();
  flow.open('own');
  flow.file(PNG);
  flow.typed('tick', true);
  flow.typed('line', 'What it shows');
  app.answers.shot = Object.assign(new Error('Not now'), { status: 409 });
  await flow.addOwn();
  assert.match(flow.state().error, /Not now/);
  assert.equal(flow.state().line, 'What it shows');
  await flow.addOwn();
  assert.equal(names().filter((n) => n === 'upload').length, 1);
});

test('a lost reply is never sent again: the app is asked whether the picture arrived', async () => {
  for (const arrives of [true, false]) {
    const { app, flow, names } = rig({ arrives });
    flow.open('own');
    flow.file(PNG);
    flow.typed('tick', true);
    app.answers.shot = lost();
    await flow.addOwn();
    assert.equal(names().filter((n) => n === 'shot').length, 1);
    assert.equal(flow.state().open, !arrives);
    assert.equal(arrives ? flow.state().say : flow.state().error, arrives ? P.addedOwn : P.unsure);
  }
});

test('the model: what a file must be, the query, the bodies, the places', () => {
  assert.equal(ownProblem({ file: null }), P.needFile);
  assert.equal(ownProblem({ file: { ...PNG, type: 'image/gif' }, kind: 'screenshot', tick: true }), P.badType);
  assert.equal(ownProblem({ file: { ...PNG, size: FILE_MAX + 1 }, kind: 'screenshot', tick: true }), P.tooBig);
  assert.equal(ownProblem({ file: PNG, kind: 'screenshot', tick: true }), '');
  assert.deepEqual(uploadQuery({ file: { name: '', type: 'image/jpeg' }, kind: 'screenshot' }), { kind: 'screenshot', usage_rights: 'owned', filename: 'screen.jpg' });
  assert.equal(uploadQuery({ file: PNG, kind: 'photo', credit: 'x'.repeat(200), usage: 'odd' }).attribution.length, 90);
  assert.equal('credit' in shotBody({ assetId: 'ast_1', kind: 'screenshot', credit: 'x', after: 0 }, 120), false);
  assert.deepEqual(photoBody({ title: 'File:A.jpg', use: 'cover', heading: 'h', after: 2 }, 120), { title: 'File:A.jpg', use: 'cover' });
  assert.deepEqual(afterChoices({ slides: slides() }).map((c) => c.value), [0, 1, 2]);
  assert.equal(afterOf({ slides: slides() }, null, 3), 2, 'never after the call to action');
  assert.deepEqual(photoRows({ results: [{ title: 'File:A.jpg', thumb: 'https://elsewhere.example/t.jpg', page: 'javascript:alert(1)' }, { title: 'nope' }] }).map((r) => [r.thumb, r.page]), [[null, null]]);
});

test('the calls: the routes and bodies the server has', () => {
  const sent = [];
  const calls = moreApi((...a) => { sent.push(a); return Promise.resolve({}); }, 'ip_abc');
  calls.searchPhotos('bridge');
  calls.addShot({ assetId: 'ast_1', after: 0 });
  calls.privacyChecked('ast_1');
  calls.upload(PNG, { kind: 'screenshot' });
  assert.deepEqual(sent.map(([m, p]) => `${m} ${p}`), ['POST /api/image-posts/ip_abc/photos/search', 'POST /api/image-posts/ip_abc/shots', 'POST /api/assets/ast_1/privacy-checked', 'POST /api/assets?kind=screenshot']);
  assert.equal(sent[3][3].raw, true);
});

test('the sheet: says where the words go before the first search, escapes what came from outside, no cover button on a look without a photo', () => {
  const doc = { slides: slides() };
  const base = { way: 'real', q: '"><script>', rows: null, heading: '', line: '', busy: '', error: '', picked: null };
  const before = String(photoSheet(base, { doc, raw: {}, at: 0 }));
  assert.ok(before.includes(P.warn));
  assert.ok(!before.includes('<script>'));
  const rows = photoRows({ results: [{ title: 'File:<b>.jpg', credit: '<img onerror=1>' }] });
  const after = String(photoSheet({ ...base, rows }, { doc, raw: { coverPhoto: false }, at: 0 }));
  assert.ok(!after.includes('<img onerror'));
  assert.ok(!after.includes('data-photo-use="cover"'));
  assert.ok(String(photoSheet({ ...base, rows }, { doc, raw: { coverPhoto: true }, at: 0 })).includes('data-photo-use="cover"'));
  const full = { slides: Array.from({ length: 9 }, () => ({ type: 'point' })) };
  assert.match(String(photoRow({ open: false, busy: '', say: '', error: '' }, full)), /disabled/);
});

/** rig() with one call held until release(); `fail` = the reply is then lost, although the slide arrived. */
function rigHeld(name, fail = null) {
  let release, reach;
  const gate = new Promise((r) => { release = r; });
  const reached = new Promise((r) => { reach = r; });
  const made = rig({ hold: (n) => (n === name ? (reach(), gate) : null) });
  if (fail) made.app.answers[name] = fail;
  return { ...made, release, reached };
}

test('words typed while a found photo goes in are not erased, nor their kept copy; only what was sent is emptied', async () => {
  const { app, flow, release, reached } = rigHeld('addPhoto');
  flow.open('real');
  await flow.search();
  flow.typed('heading', 'Sent heading');
  flow.typed('line', 'Sent line');
  const going = flow.use(0, 'slide');
  await reached;
  flow.typed('heading', 'Typed while it was added');
  release();
  await going;
  assert.equal(app.sent.find(([n]) => n === 'addPhoto')[1].heading, 'Sent heading');
  assert.equal(flow.state().heading, 'Typed while it was added');
  assert.equal(app.words.heading, 'Typed while it was added');
  assert.equal(flow.state().line, '', 'the line that went is emptied');
  assert.equal(app.words.line, '');
});

test('words typed while his own picture goes in are kept too, also when the reply is lost but the slide arrived', async () => {
  for (const fail of [null, lost()]) {
    const { app, flow, release, reached } = rigHeld('shot', fail);
    flow.open('own');
    flow.file(PNG);
    flow.typed('tick', true);
    flow.typed('heading', 'Sent heading');
    const going = flow.addOwn();
    await reached;
    flow.typed('line', 'Typed while it was added');
    release();
    await going;
    assert.equal(flow.state().line, 'Typed while it was added');
    assert.equal(app.words.line, 'Typed while it was added');
    assert.equal(flow.state().heading, '');
    assert.equal(flow.state().say, P.addedOwn);
  }
});

test('Enter in the search box searches; held down, or while words are being composed, it does not', () => {
  const box = { id: 'pic-ph-q' };
  assert.equal(isSearchKey({ key: 'Enter', target: box }), true);
  assert.equal(isSearchKey({ key: 'Enter', target: box, repeat: true }), false);
  assert.equal(isSearchKey({ key: 'Enter', target: box, isComposing: true }), false);
  assert.equal(isSearchKey({ key: 'Enter', target: { id: 'pic-ph-heading' } }), false);
  assert.equal(isSearchKey({ key: 'a', target: box }), false);
});
