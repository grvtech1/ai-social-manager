// Free space in the page, on small stand-in elements (no browser, no network, no file): opening only reads, nothing is ticked, a press
// asks first with "Keep them" in focus, "Delete them" sends one request with the ticked ids, and what is said comes from the app's answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountOperations } from '../public/v5/features/settings/ops.page.js';
import { standIn, freshState, refusal } from './v5-ops-fixtures.mjs';
import { opsDom } from './v5-ops-dom-rig.mjs';
import { filmsAnswer, FILMS_NOW } from './free-space-screen-seed.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 16; i += 1) await tick(); };
const DONE = { videos: 1, files: 2, bytes: 500_000_000, held: 0, stayed: 0 };

async function open({ phone = false, rules = {} } = {}) {
  const state = freshState({ films: filmsAnswer() });
  const deleted = (body, s) => {
    s.films = { ...s.films, rows: s.films.rows.filter((r) => !(body.what === 'films' && body.ids.includes(r.id))) };
    return DONE;
  };
  const app = standIn({ state, rules: { 'POST /api/films/delete': { answer: deleted }, ...rules } });
  const body = { name: 'body' };
  const doc = { body, activeElement: body, defaultView: null };
  const dom = opsDom(doc);
  const handlers = new Map();
  const view = { querySelector: (sel) => (sel === '[data-slot="operations"]' ? dom.box : null) };
  const page = mountOperations({
    view, doc, request: app.request, listen: (type, fn) => handlers.set(type, fn), isAlive: () => true, phone: () => phone, onPhone: () => {}, timeZone: 'UTC', now: () => FILMS_NOW,
  });
  page.show();
  await flush();
  const press = (filter) => { const [node] = dom.buttons(filter); assert.ok(node, `a button ${JSON.stringify(filter)} is on the page`); handlers.get('click')({ target: node }); };
  const box = (id) => dom.all().find((n) => n.dataset.opsPick === 'film' && n.dataset.key === id);
  const tickBox = (id, checked = true) => { const node = box(id); node.checked = checked; doc.activeElement = node; handlers.get('change')({ target: node }); };
  const card = () => dom.box.region('cleanup').html;
  const said = () => card().replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  const escape = () => handlers.get('keydown')({ key: 'Escape', preventDefault: () => {} });
  return { app, doc, dom, page, press, tickBox, box, card, said, escape, sent: () => app.posts(), active: () => doc.activeElement };
}

test('opening only reads; the line is under the clean-up and the list opens with nothing ticked', { timeout: 10000 }, async () => {
  const m = await open();
  assert.deepEqual(m.sent(), []);
  assert.match(m.said(), /Videos you already posted take 1\.50 GB on this computer\./);
  assert.equal(m.box('cnt_old'), undefined);
  m.press({ ops: 'films-open' });
  assert.ok(m.box('cnt_old') && m.box('cnt_new'));
  assert.match(m.said(), /Nothing is ticked/);
  assert.deepEqual(m.sent(), []);
});

test('a tick counts in the foot and keeps the focus; the press asks first with "Keep them" in focus', { timeout: 10000 }, async () => {
  const m = await open();
  m.press({ ops: 'films-open' });
  m.tickBox('cnt_old');
  assert.match(m.said(), /1 video, 500\.0 MB/);
  assert.equal(m.active().dataset.fid, 'film:cnt_old');
  m.press({ ops: 'act', kind: 'films-delete', key: 'films' });
  assert.match(m.said(), /Delete 2 video files \(500\.0 MB\) from this computer\?/);
  assert.equal(m.active().dataset.ops, 'cancel');
  assert.deepEqual(m.sent(), []);
  m.press({ ops: 'cancel' });
  assert.equal(m.active().dataset.fid, 'films-delete');
  assert.match(m.said(), /1 video, 500\.0 MB/, 'the ticks stay');
  assert.deepEqual(m.sent(), []);
});

test('"Delete them" sends the ticked ids once, however often it is pressed; then the list is read again and the answer is said', { timeout: 10000 }, async () => {
  const m = await open();
  m.press({ ops: 'films-open' });
  m.tickBox('cnt_old');
  m.press({ ops: 'act', kind: 'films-delete', key: 'films' });
  const [yes] = m.dom.buttons({ ops: 'confirm' });
  m.press({ ops: 'confirm' });
  assert.equal(m.dom.buttons({ ops: 'confirm' }).includes(yes), false);
  await flush();
  assert.deepEqual(m.sent(), [['POST', '/api/films/delete', { ids: ['cnt_old'], what: 'films', files: 2 }]]);
  assert.equal(m.app.calls.filter(([, p]) => p === '/api/films').length, 2);
  assert.match(m.said(), /Freed 500\.0 MB\. 2 video files deleted\./);
  assert.match(m.said(), /Nothing is ticked/);
  assert.equal(m.box('cnt_old'), undefined);
});

test('the copies button sends every video that has a copy, without a tick', { timeout: 10000 }, async () => {
  const m = await open();
  m.press({ ops: 'films-open' });
  m.press({ ops: 'act', kind: 'films-delete', key: 'copies' });
  assert.deepEqual(m.sent(), []);
  m.press({ ops: 'confirm' });
  await flush();
  assert.deepEqual(m.sent(), [['POST', '/api/films/delete', { ids: ['cnt_old'], what: 'copies', files: 1 }]]);
});

test('a change of the ticks closes an open question, so it never names other videos than those ticked', { timeout: 10000 }, async () => {
  const m = await open();
  m.press({ ops: 'films-open' });
  m.tickBox('cnt_old');
  m.press({ ops: 'act', kind: 'films-delete', key: 'films' });
  m.tickBox('cnt_new');
  assert.doesNotMatch(m.said(), /from this computer\?/);
  assert.match(m.said(), /2 videos, 1\.40 GB/);
  assert.deepEqual(m.sent(), []);
});

test('"more than 30 days" ticks the old ones only; Escape keeps them; sorting keeps the ticks', { timeout: 10000 }, async () => {
  const m = await open();
  m.press({ ops: 'films-open' });
  m.press({ ops: 'films-old' });
  assert.match(m.said(), /1 video, 500\.0 MB/);
  m.press({ ops: 'films-sort', key: 'big' });
  assert.ok(m.card().indexOf('cnt_new') < m.card().indexOf('cnt_old'));
  assert.match(m.said(), /1 video, 500\.0 MB/);
  m.press({ ops: 'act', kind: 'films-delete', key: 'films' });
  m.escape();
  assert.doesNotMatch(m.said(), /from this computer\?/);
  assert.deepEqual(m.sent(), []);
});

test('a paired phone may delete; the other changes of the page stay with the laptop', { timeout: 10000 }, async () => {
  const m = await open({ phone: true });
  assert.equal(m.dom.buttons({ kind: 'prune' }).length, 0);
  m.press({ ops: 'films-open' });
  m.tickBox('cnt_old');
  m.press({ ops: 'act', kind: 'films-delete', key: 'films' });
  m.press({ ops: 'confirm' });
  await flush();
  assert.equal(m.sent().length, 1);
});

test('a refused delete is said as an error and the list stays as the app reports it', { timeout: 10000 }, async () => {
  const m = await open({ rules: { 'POST /api/films/delete': { throw: refusal('invalid', 422) } } });
  m.press({ ops: 'films-open' });
  m.tickBox('cnt_old');
  m.press({ ops: 'act', kind: 'films-delete', key: 'films' });
  m.press({ ops: 'confirm' });
  await flush();
  assert.match(m.card(), /role="alert"/);
  assert.ok(m.box('cnt_old'));
});

test('a list that could not be read is said, and Try again reads it again', { timeout: 10000 }, async () => {
  const films = { throw: refusal('boom', 500) };
  const m = await open({ rules: { 'GET /api/films': films } });
  assert.match(m.said(), /The list of posted videos could not be read\./);
  delete films.throw;
  m.press({ ops: 'retry', fid: 'retry:films' });
  await flush();
  assert.match(m.said(), /take 1\.50 GB on this computer/);
});
