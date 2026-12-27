// "Change the slides" with the real editor, history, drafts and save queue behind it, on a fake clock and a fake app: another order is one more step of the same
// history and one save, words typed before go out first, nothing kept in the browser can come back on another slide, and an approved post is asked about.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditor } from '../public/v5/features/pictures/picture.editor.js';
import { createPictureDrafts } from '../public/v5/features/pictures/picture.drafts.js';
import { createArrange } from '../public/v5/features/pictures/arrange.flow.js';
import { createDrafts } from '../public/v5/core/drafts.js';
import { createDraftWriter } from '../public/v5/core/draft-writer.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';
import { clock } from './v5-pictures-fakes.mjs';

const A = MAKE.slides;
const slides = () => [
  { type: 'cover', hook: 'Hello', sub: 'There', badge: 'NEW' },
  { id: 'sl_1', type: 'point', heading: 'One', body: 'Line one' },
  { id: 'sl_2', type: 'steps', heading: 'Two', steps: ['First', 'Then'] },
  { id: 'sl_3', type: 'stat', value: '3', label: 'Three' },
  { type: 'cta', headline: 'Follow', sub: 'Now' },
];
const rawOf = (over = {}) => ({ id: 'ip_e1', state: 'review', specHash: 'h0', importStatus: null, job: null, spec: { slides: slides(), caption: 'Caption', hashtags: ['#AI'] }, ...over });

function storage() {
  const map = new Map();
  return { map, get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

/** The editor and the slides of one post on a fake app: `app.raw` = what the app holds, `app.puts` = every save, `app.verdicts` = answers to give (an Error = refused). */
function rig({ raw = rawOf(), store = storage(), c = clock(), app = { raw, puts: [], verdicts: [] } } = {}) {
  const drafts = createDrafts({ storage: store, now: () => c.now() + 1_000_000 });
  const writer = createDraftWriter({ drafts, timers: c.timers });
  const keeper = createPictureDrafts({ id: 'ip_e1', drafts, writer });
  let draws = 0;
  const put = async ({ doc, expectedHash, takeBackApproval }) => {
    app.puts.push({ order: doc.slides.map((s) => s.type), ids: doc.slides.map((s) => s.id ?? null), doc, expectedHash, takeBackApproval });
    const verdict = app.verdicts.shift();
    if (verdict instanceof Error) throw verdict;
    if (expectedHash !== app.raw.specHash) throw Object.assign(new Error('This post changed since you opened it'), { status: 409, code: 'conflict' });
    app.raw = { ...app.raw, specHash: `h${app.puts.length}`, state: 'generating', job: { type: 'imagepost.make', status: 'running' }, spec: { slides: doc.slides, caption: doc.caption, hashtags: doc.hashtags } };
    return { specHash: app.raw.specHash, drawing: true };
  };
  const editor = createEditor({
    id: 'ip_e1', raw: app.raw, put, check: async () => ({ doc: app.raw.spec, hash: app.raw.specHash }), timers: c.timers, keeper,
    onChange: (kind) => { if (kind === 'full') draws += 1; }, onSaved: () => editor.sync(app.raw),
  });
  const arrange = createArrange({ editor, look: () => 'classic', onChange: () => { draws += 1; } });
  const kinds = () => editor.doc().slides.map((s) => s.type);
  return { editor, arrange, app, c, store, kinds, draws: () => draws, kept: () => [...store.map.keys()].filter((k) => /slide-\d/.test(k)), again: () => { editor.destroy(); return rig({ store, c, app }); } };
}
const quiet = (r, ms = 1300) => r.c.advance(ms);
const opened = (over) => { const r = rig(over); r.editor.openSlides(); assert.equal(r.editor.view().arranging, true); return r; };

test('another order is one save after a quiet moment, against the version he saw, also after three quick presses', async () => {
  const r = opened();
  r.arrange.pick(3);
  assert.equal(r.arrange.earlier(), true);
  assert.equal(r.arrange.earlier(), true);
  assert.deepEqual(r.kinds(), ['cover', 'stat', 'point', 'steps', 'cta']);
  assert.deepEqual([r.arrange.state().at, r.arrange.state().say], [1, 'Slide 3 is now slide 2.']);
  assert.equal(r.app.puts.length, 0, 'nothing is sent while he is still pressing');
  await quiet(r);
  assert.equal(r.app.puts.length, 1);
  assert.deepEqual(r.app.puts[0].ids, [null, 'sl_3', 'sl_1', 'sl_2', null], 'the slides keep their ids');
  assert.equal(r.app.puts[0].expectedHash, 'h0');
  assert.equal(r.app.puts[0].takeBackApproval, false);
});

test('while the post is drawn he goes on: the next change goes out with the version the last answer gave', async () => {
  const r = opened();
  r.arrange.move(1, 2);
  await quiet(r);
  assert.equal(r.app.raw.state, 'generating');
  assert.equal(r.editor.view().arranging, true, 'the drawing does not close the slides');
  r.arrange.move(1, 3);
  await quiet(r);
  assert.deepEqual(r.app.puts.map((p) => p.expectedHash), ['h0', 'h1']);
  assert.deepEqual(r.app.puts[1].order, ['cover', 'point', 'stat', 'steps', 'cta']);
});

test('a copy goes without an id and is picked; a slide is taken out; Undo brings the order back, Redo makes it again', async () => {
  const r = opened();
  r.arrange.pick(1);
  assert.equal(r.arrange.copy(), true);
  assert.deepEqual([r.arrange.state().at, r.arrange.state().say], [2, 'Slide 2 is copied. The copy is slide 3.']);
  await quiet(r);
  assert.deepEqual(r.app.puts[0].ids, [null, 'sl_1', null, 'sl_2', 'sl_3', null]);
  assert.equal(r.arrange.out(), true);
  assert.equal(r.arrange.state().say, 'Slide 3 is out. Undo puts it back.');
  await quiet(r);
  assert.equal(r.app.puts[1].order.length, 5);
  r.editor.undo();
  await quiet(r, 0);
  assert.equal(r.app.puts[2].order.length, 6, 'an undo is saved at once');
  r.editor.redo();
  await quiet(r, 0);
  assert.equal(r.app.puts[3].order.length, 5);
  r.editor.undo(); r.editor.undo();
  await quiet(r);
  assert.deepEqual(r.kinds(), slides().map((s) => s.type));
  assert.ok(r.arrange.state().at < r.kinds().length, 'the slide in his hand is always one that is there');
});

test('what the app does not allow is said in one line and nothing is sent', async () => {
  const r = opened();
  r.arrange.pick(1);
  assert.equal(r.arrange.earlier(), false);
  assert.deepEqual([r.arrange.state().say, r.arrange.state().bad], [A.firstStays, true]);
  r.arrange.pick(0);
  assert.equal(r.arrange.state().say, '', 'the sentence was about the other slide');
  r.arrange.earlier();
  assert.equal(r.arrange.state().say, A.firstStays);
  r.arrange.later();
  assert.equal(r.arrange.state().say, A.firstStays);
  r.arrange.copy();
  assert.equal(r.arrange.state().say, A.endsCopy);
  r.arrange.out();
  assert.equal(r.arrange.state().say, A.endsOut);
  r.arrange.pick(4);
  r.arrange.later();
  assert.equal(r.arrange.state().say, A.lastStays);
  await quiet(r);
  assert.equal(r.app.puts.length, 0);
});

test('words typed before go out first, and only then the slides open', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.field(1, 'heading', 'New words');
  r.editor.openSlides();
  assert.deepEqual([r.editor.view().open, r.editor.view().arranging, r.editor.view().waiting], [false, false, true]);
  assert.equal(r.arrange.move(1, 2), false, 'no slide moves before the words are saved');
  await quiet(r, 0);
  assert.equal(r.app.puts.length, 1);
  assert.equal(r.app.puts[0].doc.slides[1].heading, 'New words');
  assert.deepEqual([r.editor.view().arranging, r.editor.view().waiting], [true, false]);
  r.arrange.move(1, 2);
  await quiet(r);
  assert.equal(r.app.puts[1].doc.slides[2].heading, 'New words', 'the words went with their slide');
});

test('words that could not be saved keep the slides shut, and the reason stands in the status', async () => {
  const r = rig();
  r.app.verdicts.push(Object.assign(new Error('A heading is too long'), { status: 422, code: 'invalid' }));
  r.editor.open();
  r.editor.type.field(1, 'heading', 'New words');
  r.editor.openSlides();
  await quiet(r, 0);
  assert.deepEqual([r.editor.view().arranging, r.editor.view().waiting], [false, false]);
  assert.match(r.editor.status().text, /Not saved/);
  assert.equal(r.editor.doc().slides[1].heading, 'New words');
});

test('nothing kept in the browser can come back on another slide', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.field(1, 'heading', 'Kept words');
  await quiet(r, 600);
  assert.equal(r.kept().length, 1, 'typed words are kept until they are saved');
  await quiet(r);
  r.editor.openSlides();
  r.app.verdicts.push(Object.assign(new Error('offline'), { status: 500 }));
  r.arrange.move(1, 3);
  await quiet(r);
  assert.deepEqual(r.kept(), [], 'the order is not saved yet, and no words are kept by number');
  r.editor.open();
  r.editor.type.field(1, 'heading', 'Typed in the new order');
  await r.c.advance(600);
  assert.deepEqual(r.kept(), [], 'the app still has the old order: these words would come back on another slide');
  const later = r.again();
  assert.deepEqual(later.editor.doc().slides.map((s) => s.heading ?? s.value ?? s.hook ?? s.headline), ['Hello', 'Kept words', 'Two', '3', 'Follow']);
});

test('an approved post is asked about first; yes opens the slides, not the text, and the save takes the approval back', async () => {
  const r = rig({ raw: rawOf({ state: 'approved' }) });
  r.editor.openSlides();
  assert.equal(r.editor.view().arranging, false, 'locked');
  r.editor.askUnlock('slides');
  assert.equal(r.editor.view().ask, 'unlock');
  assert.equal(r.editor.view().wants, 'slides', 'the question is about the slides');
  r.editor.answerUnlock(false);
  assert.deepEqual([r.editor.view().ask, r.editor.view().locked], [null, true]);
  r.editor.askUnlock('slides');
  r.editor.answerUnlock(true);
  assert.deepEqual([r.editor.view().open, r.editor.view().arranging], [false, true]);
  r.arrange.move(1, 2);
  await quiet(r);
  assert.deepEqual(r.app.puts.map((p) => p.takeBackApproval), [true]);
});

test('another tab changed the post: both versions are kept and he chooses; the slides are still open', async () => {
  const r = opened();
  r.app.raw = { ...r.app.raw, specHash: 'other', spec: { ...r.app.raw.spec, caption: 'Another tab' } };
  r.arrange.move(1, 2);
  await quiet(r);
  assert.ok(r.editor.view().conflict);
  assert.equal(r.editor.view().arranging, true);
  r.editor.useTheirs();
  assert.deepEqual(r.kinds(), slides().map((s) => s.type));
  assert.equal(r.editor.doc().caption, 'Another tab');
});

test('Done closes the slides and saves at once; a post that is being posted meanwhile closes them too', async () => {
  const r = opened();
  r.arrange.move(1, 2);
  r.editor.close();
  await quiet(r, 0);
  assert.equal(r.app.puts.length, 1);
  assert.equal(r.editor.view().arranging, false);
  const s = opened();
  s.editor.sync(rawOf({ state: 'publishing', job: { type: 'imagepost.publish', status: 'running' } }));
  assert.equal(s.editor.view().arranging, false);
  assert.equal(s.arrange.move(1, 2), false);
  assert.equal(s.arrange.state().say, A.notNow);
  const f = opened();
  f.editor.sync(rawOf({ state: 'failed' }));
  assert.equal(f.editor.view().arranging, false);
  f.editor.sync(rawOf({ state: 'generating', job: { type: 'imagepost.make', status: 'running' } })); // he pressed "Draw it again" on the post
  assert.equal(f.editor.view().arranging, false, 'the slides open when he asks, not by themselves');
});
