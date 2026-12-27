// A new picture post, the pure part: what GET /api/image-posts/options gives becomes the page, what he picks becomes ONE body the server takes. The body is
// checked against the server's own rules (createBody, chooseTemplate), so the page can never offer something the app would refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aiLine, bodyOf, lookFor, looksFor, newModel, pickOf, START } from '../public/v5/features/pictures/new.model.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';
import { TEMPLATE_INFO } from '../src/imageposts/templates/index.js';
import { THEMES, chooseTemplate } from '../src/imageposts/generate.js';
import { freshDb } from './helpers.js';

const OPTIONS = {
  news: [
    { topicId: 'tp_one1', title: 'Example AI reads long files', trending: true, score: 0.6, publisher: 'Example Blog', publishedAt: '2026-12-26T08:00:00Z' },
    { topicId: 'tp_two2', title: 'A second story', trending: false, score: 0.9, publisher: null, publishedAt: null },
    { topicId: '../bad', title: 'No usable id' }, { topicId: 'tp_no', title: '  ' }, null,
  ],
  themes: { daily: { next: THEMES.daily[3], all: THEMES.daily }, work: { next: THEMES.work[0], all: THEMES.work } },
  daily: { perDay: 0, ai: 'free', maxWaiting: 3, aiNote: true },
  creator: { set: false, onCover: true, photo: null },
  template: 'newsroom',
  templates: TEMPLATE_INFO.map((t) => ({ ...t, preview: `/api/image-posts/templates/${t.id}/preview` })),
};
const model = newModel(OPTIONS);

test('the stories keep the server\u2019s order (best first); a row without a usable id or title is left out', () => {
  assert.deepEqual(model.news.map((s) => s.topicId), ['tp_one1', 'tp_two2']);
  assert.deepEqual([model.news[0].trending, model.news[0].publisher, model.news[1].publisher, model.news[1].at], [true, 'Example Blog', '', null]);
});

test('the themes start with the next one in turn, each theme once', () => {
  assert.equal(model.daily[0].theme, THEMES.daily[3]);
  assert.deepEqual(model.daily.map((t) => t.theme).sort(), [...THEMES.daily].sort());
  assert.equal(new Set([...model.daily, ...model.work].map((t) => t.key)).size, THEMES.daily.length + THEMES.work.length);
});

test('nothing picked: no body, and the reason says what to do', () => {
  assert.deepEqual(bodyOf(model, START), { body: null, why: MAKE.new.bar.pick });
});

test('a story, a trick and an office job each become the one body the server takes; the look is always named', () => {
  assert.deepEqual(bodyOf(model, { ...START, about: 'news:tp_one1' }).body, { kind: 'news', topicId: 'tp_one1', template: 'newsroom' });
  assert.deepEqual(bodyOf(model, { ...START, about: 'daily:0' }).body, { kind: 'daily', theme: THEMES.daily[3], template: 'auto' }, 'his usual look is for news only: the app chooses');
  assert.deepEqual(bodyOf(model, { ...START, about: 'work:0', look: 'quiz', note: '  For students  ' }).body, { kind: 'work', theme: THEMES.work[0], template: 'quiz', instructions: 'For students' });
});

test('his own words: 3 to 80 characters, for a trick or for work, never for news', () => {
  const own = (words, extra = {}) => bodyOf(model, { ...START, about: 'own', own: words, ...extra });
  assert.equal(own(' ab ').body, null);
  assert.match(own(' ab ').why, /at least 3 characters/);
  assert.equal(own('x'.repeat(81)).body, null);
  assert.match(own('x'.repeat(81)).why, /80 characters\. It has 81 now/);
  assert.deepEqual(own('  packing list for a trip ', { ownKind: 'work', look: 'auto' }).body, { kind: 'work', theme: 'packing list for a trip', template: 'auto' });
});

test('the note for the AI is cut at what the server takes', () => {
  assert.equal(bodyOf(model, { ...START, about: 'work:1', note: 'y'.repeat(700) }).body.instructions.length, 500);
});

test('only the looks that suit the kind are offered, and every one offered is one the server takes', () => {
  const db = freshDb('v5-pictures-new-model');
  for (const kind of ['news', 'daily', 'work']) {
    const ids = looksFor(model, kind).map((l) => l.id);
    assert.deepEqual(ids, TEMPLATE_INFO.filter((t) => t.kinds.includes(kind)).map((t) => t.id));
    for (const id of ids) assert.equal(chooseTemplate(db, kind, id), id);
  }
  assert.equal(looksFor(model, null).length, TEMPLATE_INFO.length, 'before he picks, all of them');
});

test('a look that does not suit the new kind gives way to the app\u2019s choice, and the page can say so', () => {
  assert.deepEqual(lookFor(model, 'breaking', 'work'), { id: 'auto', name: MAKE.look.auto, dropped: 'Breaking news' });
  assert.deepEqual(lookFor(model, 'chat', 'work'), { id: 'chat', name: 'Chat screenshot', dropped: null });
  assert.equal(lookFor(model, null, 'news').id, 'newsroom', 'his usual look, until he picks another');
  assert.equal(lookFor(newModel({ ...OPTIONS, template: 'gone' }), null, 'news').id, 'auto');
});

test('every look has a name and a short line of its own; an unknown one shows the server\u2019s words', () => {
  for (const l of model.looks) assert.deepEqual([l.name, l.help], [MAKE.look.name[l.id], MAKE.look.help[l.id]], l.id);
  const poster = newModel({ templates: [{ id: 'poster', name: 'Poster', help: 'One big word.', kinds: ['news'] }] }).looks[0];
  assert.deepEqual([poster.name, poster.help], ['Poster', 'One big word.']);
});

test('the line about the AI is true: free, the main one that can cost, or no claim at all', () => {
  assert.equal(aiLine(model), MAKE.new.bar.free);
  assert.equal(aiLine(newModel({ daily: { ai: 'main' } })), MAKE.new.bar.main);
  assert.equal(aiLine(newModel({ daily: { ai: 'local' } })), MAKE.new.bar.other);
});

test('an empty or broken answer is an empty page model, never a crash; pickOf ignores a key that is gone', () => {
  for (const bad of [null, undefined, 'x', {}, { news: 'no', themes: null, templates: [null, { id: '<b>' }] }]) {
    const m = newModel(bad);
    assert.deepEqual([m.news.length, m.daily.length, m.work.length, m.looks.length, m.look], [0, 0, 0, 0, 'auto']);
  }
  assert.equal(pickOf(model, { ...START, about: 'news:tp_gone' }).kind, null);
});

test('the kind of post is offered only when the server takes it; a short guide is asked for by name, in no chosen look', () => {
  const theme = { themes: { daily: { next: 'a made up trick', all: [] } }, templates: [{ id: 'classic', kinds: ['daily'] }] };
  const off = newModel(theme);
  assert.equal(off.shapes, false);
  assert.equal('shape' in bodyOf(off, { ...START, about: 'daily:0', shape: 'guide' }).body, false, 'never sent with the design tools off');
  const on = newModel({ ...theme, designTools: true });
  assert.equal(on.shapes, true);
  assert.equal(START.shape, 'carousel', 'the first stays chosen');
  assert.deepEqual(bodyOf(on, { ...START, about: 'daily:0' }).body, { kind: 'daily', theme: 'a made up trick', template: 'auto' });
  assert.deepEqual(bodyOf(on, { ...START, about: 'daily:0', shape: 'guide', look: 'classic', note: 'short' }).body, { kind: 'daily', theme: 'a made up trick', shape: 'guide', instructions: 'short' });
});
