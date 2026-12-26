// UI3 step 9 (S4): the editor of one picture post: typing, autosave, undo and redo that survive a reload, the approved lock, and the leave question.
// A fake clock and a fake app; the draft store is the app's own (core/drafts.js) over a fake storage. Nothing here can reach the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditor } from '../public/v5/features/pictures/picture.editor.js';
import { createPictureDrafts } from '../public/v5/features/pictures/picture.drafts.js';
import { createDrafts } from '../public/v5/core/drafts.js';
import { createDraftWriter } from '../public/v5/core/draft-writer.js';
import { clock } from './v5-pictures-fakes.mjs';

const slides = () => [
  { type: 'cover', hook: 'Hello', sub: 'There', badge: 'NEW' },
  { type: 'point', heading: 'Tool one', body: 'Line one' },
  { type: 'point', heading: 'Tool two', body: 'Line two' },
  { type: 'cta', heading: 'Follow', body: 'Now' },
];
const rawOf = (over = {}, spec = {}) => ({ id: 'ip_e1', state: 'review', specHash: 'h0', importStatus: null, job: null, spec: { slides: slides(), caption: 'Caption', hashtags: ['#AI'], ...spec }, ...over });

/** What the real server does to a saved document (src/imageposts/spec.js): every line and the caption trimmed, a slide without an id given one. */
const trimmed = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.map(trimmed) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimmed(x)])) : v);
const serverDoc = (doc) => ({ slides: doc.slides.map((s, i) => ({ id: `s${i + 1}`, ...trimmed(s) })), caption: doc.caption.trim(), hashtags: doc.hashtags });

function storage() {
  const map = new Map();
  return { map, get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

/** An editor on a fake app. `world` holds what the app holds; `again(raw)` makes a second editor after a "reload" with the same browser storage. */
function rig({ raw = rawOf(), store = storage(), c = clock(), world = null } = {}) {
  const app = world ?? { raw, puts: [], verdicts: [] };
  const drafts = createDrafts({ storage: store, now: () => c.now() + 1_000_000 });
  const writer = createDraftWriter({ drafts, timers: c.timers });
  const keeper = createPictureDrafts({ id: 'ip_e1', drafts, writer });
  const events = [];
  const put = async ({ doc, expectedHash, takeBackApproval }) => {
    app.puts.push({ doc, expectedHash, takeBackApproval });
    const verdict = app.verdicts.shift();
    if (verdict instanceof Error) throw verdict;
    if (expectedHash !== app.raw.specHash) throw Object.assign(new Error('This post changed since you opened it'), { status: 409, code: 'conflict' });
    const specHash = `h${app.puts.length}`;
    app.raw = { ...app.raw, specHash, state: app.raw.state === 'approved' ? 'generating' : app.raw.state, job: { type: 'imagepost.make', status: 'running' }, spec: { ...app.raw.spec, ...serverDoc(doc) } };
    return { specHash, drawing: true };
  };
  const check = async () => ({ doc: { slides: app.raw.spec.slides, caption: app.raw.spec.caption, hashtags: app.raw.spec.hashtags }, hash: app.raw.specHash });
  const editor = createEditor({ id: 'ip_e1', raw: app.raw, put, check, timers: c.timers, keeper, onChange: (kind) => events.push(kind) });
  return { editor, app, c, store, events, keeper, again: (over = {}) => { editor.destroy(); return rig({ store, c, world: app, ...over }); } };
}
const settle = async (c, ms = 1300) => { await c.advance(ms); };
const finishDraw = (r) => { r.app.raw = { ...r.app.raw, job: null, state: r.app.raw.state === 'generating' ? 'review' : r.app.raw.state }; r.editor.sync(r.app.raw); };

test('opening reads and sends nothing; the quiet view is closed and has nothing to say', async () => {
  const r = rig();
  const v = r.editor.view();
  assert.equal(v.open, false);
  assert.equal(v.can, true);
  assert.equal(v.locked, false);
  assert.deepEqual(r.app.puts, []);
  assert.equal(r.editor.status().text, '');
  assert.equal(r.editor.unsaved(), false);
  assert.equal(v.canUndo, false);
  assert.equal(v.canRedo, false);
});

test('"Change the text" opens the fields of the slide he is on; Done closes them and saves what waits', async () => {
  const r = rig();
  r.editor.open();
  assert.equal(r.editor.view().open, true);
  r.editor.type.field(1, 'heading', 'Naya heading');
  r.events.length = 0;
  r.editor.close();
  assert.equal(r.events[0], 'full', 'the page he comes back to is drawn first: a bar changed before that takes the focus away');
  await r.c.advance(0);
  assert.equal(r.editor.view().open, false);
  assert.equal(r.app.puts.length, 1, 'Done is leaving the field: it saves at once');
});

test('the slide he had in his hand among the slides is the one the text panel opens on; nothing is said or sent for it', () => {
  const r = rig();
  r.events.length = 0;
  r.editor.stand(2);
  assert.deepEqual(r.events, []);
  r.editor.open();
  assert.equal(r.editor.view().slide.index, 2);
  assert.equal(r.editor.view().slide.fields[0].value, 'Tool two');
  r.editor.stand(99);
  assert.equal(r.editor.slideOn(), 3);
  assert.deepEqual(r.app.puts, []);
});

test('typing saves by itself after a pause: one put with the newest text and the version he saw; a caption-only change redraws nothing on the page', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.caption('Caption ek');
  r.editor.type.caption('Caption ek do ');
  r.events.length = 0;
  r.editor.type.caption('Caption ek do teen ');
  assert.ok(r.events.length > 0 && r.events.every((k) => k === 'light'), 'a key changes the status line only: ' + r.events.join());
  assert.equal(r.editor.view().caption.text, 'Caption ek do teen ', 'the field keeps exactly what he typed, spaces and all');
  await settle(r.c);
  assert.equal(r.app.puts.length, 1);
  assert.equal(r.app.puts[0].doc.caption, 'Caption ek do teen ');
  assert.equal(r.app.puts[0].expectedHash, 'h0');
  assert.equal(r.app.puts[0].takeBackApproval, false);
  assert.equal(r.events.filter((k) => k !== 'light').length, 0, 'no redraw of the page for a caption save: only the status line changes');
});

test('a slide field is cleaned the older screen\u2019s way in what is sent, while the field shows what he typed', async () => {
  const r = rig();
  r.editor.open();
  r.editor.show(1);
  r.editor.type.field(1, 'heading', '  Naya heading  ');
  assert.equal(r.editor.view().slide.fields.find((f) => f.key === 'heading').value, '  Naya heading  ');
  await settle(r.c);
  assert.equal(r.app.puts[0].doc.slides[1].heading, 'Naya heading');
  assert.equal(r.app.puts[0].doc.slides[0].hook, 'Hello', 'the other slides are as they were');
});

test('a Hinglish line in Devanagari and Latin is sent exactly as typed', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.field(1, 'heading', 'AI se kaam \u0906\u0938\u093e\u0928');
  await settle(r.c);
  assert.equal(r.app.puts[0].doc.slides[1].heading, 'AI se kaam \u0906\u0938\u093e\u0928');
});

test('a draft is kept in the browser while text is not in the app, and dropped once it is', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.field(1, 'heading', 'Naya heading');
  await r.c.advance(600);
  assert.ok(r.store.map.has('asm.v5.draft.ip_e1.slide-1-heading'), 'kept after a short quiet');
  await settle(r.c);
  assert.equal(r.store.map.has('asm.v5.draft.ip_e1.slide-1-heading'), false, 'the app has it now');
});

test('after a reload the text he typed is back and goes out by itself', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.field(1, 'heading', 'Typed before reload');
  await r.c.advance(700);
  const back = r.again();
  assert.equal(back.editor.view().notice, 'Your unsaved text from earlier was brought back.');
  assert.equal(back.editor.view().open, true, 'the fields are open, so what he typed is on screen');
  assert.equal(back.editor.view().slide.fields.find((f) => f.key === 'heading')?.value, 'Typed before reload', 'and it is in its box');
  assert.equal(back.editor.unsaved(), true);
  await settle(back.c);
  assert.equal(back.app.puts.length, 1);
  assert.equal(back.app.puts[0].doc.slides[1].heading, 'Typed before reload');
});

test('after a reload, if the app\u2019s text moved on meanwhile, it is a conflict and nothing is sent', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.field(1, 'heading', 'Mine');
  await r.c.advance(700);
  const moved = rawOf({ specHash: 'h-new' });
  moved.spec.slides[1] = { ...moved.spec.slides[1], heading: 'Someone else wrote this' };
  const after = r.again({ world: { raw: moved, puts: [], verdicts: [] } });
  assert.equal(after.editor.state().phase, 'conflict');
  await settle(after.c, 5000);
  assert.equal(after.app.puts.length, 0);
  assert.deepEqual(after.editor.view().conflict.changes.map((x) => x.where), ['Slide 2: Headline']);
  assert.equal(after.editor.view().conflict.changes[0].mine, 'Mine');
});

test('undo twice and redo once: each is one normal save; the text on the app follows', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.caption('Caption A');
  await settle(r.c);
  finishDraw(r);
  r.editor.type.caption('Caption B');
  await settle(r.c);
  finishDraw(r);
  assert.equal(r.app.puts.length, 2);
  assert.equal(r.editor.view().canUndo, true);
  r.editor.undo();
  await r.c.advance(0);
  assert.equal(r.app.puts.length, 3);
  assert.equal(r.app.puts[2].doc.caption, 'Caption A');
  finishDraw(r);
  r.editor.undo();
  await r.c.advance(0);
  assert.equal(r.app.puts[3].doc.caption, 'Caption');
  finishDraw(r);
  assert.equal(r.editor.view().canUndo, false);
  r.editor.redo();
  await r.c.advance(0);
  assert.equal(r.app.puts[4].doc.caption, 'Caption A');
  assert.equal(r.app.raw.spec.caption, 'Caption A');
  assert.equal(r.editor.view().canRedo, true);
});

test('undo and redo survive a reload: type, pause, reload, undo twice, redo once', async () => {
  const r = rig();
  r.editor.open();
  for (const t of ['One', 'Two', 'Three']) { r.editor.type.caption(t); await settle(r.c); finishDraw(r); }
  await r.c.advance(700);
  const back = r.again();
  back.editor.sync(back.app.raw);
  assert.equal(back.editor.view().canUndo, true, 'the history came back with the page');
  back.editor.undo(); await back.c.advance(0); finishDraw(back);
  back.editor.undo(); await back.c.advance(0); finishDraw(back);
  assert.equal(back.app.raw.spec.caption, 'One');
  back.editor.redo(); await back.c.advance(0);
  assert.equal(back.app.raw.spec.caption, 'Two');
});

test('a kept history that does not end at what the app holds is not used', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.caption('One'); await settle(r.c); finishDraw(r);
  await r.c.advance(700);
  const moved = { ...r.app.raw, specHash: 'h-else', spec: { ...r.app.raw.spec, caption: 'Written elsewhere' } };
  const back = r.again({ world: { raw: moved, puts: [], verdicts: [] } });
  assert.equal(back.editor.view().canUndo, false);
});

test('an approved post is locked: typing sends nothing; "Change it" asks first; only his yes unlocks and the first save takes approval back', async () => {
  const r = rig({ raw: rawOf({ state: 'approved' }) });
  assert.equal(r.editor.view().locked, true);
  r.editor.open();
  assert.equal(r.editor.view().open, false, 'locked: the fields do not open');
  r.editor.type.caption('Sneaky');
  await settle(r.c);
  assert.deepEqual(r.app.puts, []);
  r.editor.askUnlock();
  assert.equal(r.editor.view().ask, 'unlock');
  assert.deepEqual(r.app.puts, [], 'asking sends nothing');
  r.editor.answerUnlock(false);
  assert.equal(r.editor.view().ask, null);
  assert.equal(r.editor.view().locked, true);
  r.editor.askUnlock();
  r.editor.answerUnlock(true);
  assert.equal(r.editor.view().locked, false);
  assert.equal(r.editor.view().open, true, 'after his yes the fields are open');
  assert.deepEqual(r.app.puts, [], 'agreeing sends nothing either');
  r.editor.type.caption('Honest change');
  await settle(r.c);
  assert.equal(r.app.puts.length, 1);
  assert.equal(r.app.puts[0].takeBackApproval, true);
});

test('read only: posted, publishing, imported and failed posts cannot be typed into, and the reason is plain', async () => {
  for (const over of [{ state: 'published' }, { state: 'publishing' }, { importStatus: 'verified' }, { state: 'failed' }, { state: 'rejected' }, { state: 'mystery' }]) {
    const r = rig({ raw: rawOf(over) });
    const v = r.editor.view();
    assert.equal(v.can, false, JSON.stringify(over));
    assert.match(v.why, /./);
    r.editor.open();
    r.editor.type.caption('Nope');
    await settle(r.c);
    assert.deepEqual(r.app.puts, [], JSON.stringify(over));
  }
});

test('a hashtag that is not allowed is said and not sent; a good one is saved', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.tags('#AI #no-way');
  assert.match(r.editor.view().caption.tagsError, /letters|digits/i);
  await settle(r.c);
  assert.deepEqual(r.app.puts, []);
  r.editor.type.tags('#AI #Naya');
  assert.equal(r.editor.view().caption.tagsError, '');
  await settle(r.c);
  assert.deepEqual(r.app.puts[0].doc.hashtags, ['#AI', '#Naya']);
});

test('the leave question: nothing to lose lets him go; unsaved text asks and waits for his answer', async () => {
  const r = rig();
  assert.equal(r.editor.unsaved(), false);
  r.editor.open();
  r.editor.type.caption('Not saved yet');
  assert.equal(r.editor.unsaved(), true);
  const asked = r.editor.askLeave();
  assert.equal(r.editor.view().ask, 'leave');
  assert.equal(r.editor.askLeave(), asked, 'one question at a time');
  r.editor.answerLeave(false);
  assert.equal(await asked, false);
  assert.equal(r.editor.view().ask, null);
  const again = r.editor.askLeave();
  r.editor.answerLeave(true);
  assert.equal(await again, true);
});

test('Approve waits with the reason while text is not saved, while the pictures are drawn, and not otherwise', async () => {
  const r = rig();
  assert.equal(r.editor.approveBlock(), '');
  r.editor.open();
  r.editor.type.caption('Changed');
  assert.match(r.editor.approveBlock(), /not saved yet/i);
  await settle(r.c);
  assert.match(r.editor.approveBlock(), /drawn/i);
  finishDraw(r);
  assert.equal(r.editor.approveBlock(), '');
});

test('a read of the post while he has unsaved text does not replace his text; when all is saved a changed post is taken in as a normal step', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.caption('Mine');
  r.editor.sync({ ...r.app.raw, spec: { ...r.app.raw.spec, caption: 'Other' }, specHash: 'h-else' });
  assert.equal(r.editor.view().caption.text, 'Mine');
  await settle(r.c);
  finishDraw(r);
  r.editor.sync({ ...r.app.raw, spec: { ...r.app.raw.spec, caption: 'Taken in' }, specHash: 'h9', job: null });
  assert.equal(r.editor.view().caption.text, 'Taken in');
  assert.equal(r.editor.view().canUndo, true);
});

test('the slide he is on decides which fields show', async () => {
  const r = rig();
  r.editor.open();
  r.editor.show(2);
  const v = r.editor.view();
  assert.equal(v.slide.index, 2);
  assert.deepEqual(v.slide.fields.map((f) => f.key), ['heading', 'body']);
  assert.equal(v.slide.fields[0].value, 'Tool two');
  r.editor.type.field(2, 'body', 'Nayi line');
  r.editor.show(0);
  assert.equal(r.editor.view().slide.fields.find((f) => f.key === 'hook').value, 'Hello');
  r.editor.show(2);
  assert.equal(r.editor.view().slide.fields.find((f) => f.key === 'body').value, 'Nayi line', 'his text is still there when he comes back');
});

test('"Leave and lose it" really loses it: nothing is sent afterwards and no draft is left to come back; "Stay" keeps everything', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.caption('Typed and not saved');
  await r.c.advance(600);
  assert.ok(r.store.map.has('asm.v5.draft.ip_e1.caption'));
  const stay = r.editor.askLeave();
  r.editor.answerLeave(false);
  assert.equal(await stay, false);
  assert.ok(r.store.map.has('asm.v5.draft.ip_e1.caption'));
  const go = r.editor.askLeave();
  r.editor.answerLeave(true);
  assert.equal(await go, true);
  await settle(r.c, 5000);
  assert.deepEqual(r.app.puts, []);
  assert.equal(r.store.map.has('asm.v5.draft.ip_e1.caption'), false);
});

test('the page is told when a save is done, so it can read the post and show the pictures being drawn', async () => {
  const seen = [];
  const c = clock();
  const storeB = storage();
  const app = { raw: rawOf(), puts: [], verdicts: [] };
  const drafts = createDrafts({ storage: storeB, now: () => c.now() + 1_000_000 });
  const keeper = createPictureDrafts({ id: 'ip_e1', drafts, writer: createDraftWriter({ drafts, timers: c.timers }) });
  const editor = createEditor({ id: 'ip_e1', raw: app.raw, put: async () => ({ specHash: 'h1', drawing: true }), check: async () => ({ doc: null, hash: 'h0' }), timers: c.timers, keeper, onSaved: (info) => seen.push(info.drawing) });
  editor.open();
  editor.type.caption('x');
  await c.advance(1300);
  assert.deepEqual(seen, [true]);
});

test('the view says which slides have text but no picture yet, only when the pictures are there and not being drawn', () => {
  const file = (n) => ({ n, jpg: `/files/p/ip_e1/${n}.jpg` });
  const four = rig({ raw: rawOf({ slideFiles: [file(1), file(2), file(3)] }) });
  assert.deepEqual(four.editor.view().slide.missing, { from: 4, to: 4 }, 'four text slides, three pictures');
  const same = rig({ raw: rawOf({ slideFiles: [file(1), file(2), file(3), file(4)] }) });
  assert.equal(same.editor.view().slide.missing, null);
  const drawing = rig({ raw: rawOf({ slideFiles: [], job: { type: 'imagepost.make', status: 'running' } }) });
  assert.equal(drawing.editor.view().slide.missing, null, 'drawn again: nothing is missing, it is on its way');
  const none = rig({ raw: rawOf({ slideFiles: [{ n: 1, jpg: 'https://elsewhere.example/1.jpg' }] }) });
  assert.equal(none.editor.view().slide.missing, null, 'a picture that is not the app\u2019s own does not count, and no pictures means no claim');
});

test('what he typed stays in the box after the save: the server trims it, the box keeps his trailing space and new line, and nothing is redrawn', async () => {
  const r = rig();
  r.editor.open();
  r.editor.show(1);
  r.editor.type.caption('Caption ek do teen \n');
  r.editor.type.field(1, 'heading', 'Naya heading ');
  await settle(r.c);
  r.events.length = 0;
  finishDraw(r); // the page reads the post again: the app holds the trimmed text
  assert.equal(r.app.raw.spec.caption, 'Caption ek do teen', 'the app trimmed it');
  assert.equal(r.editor.view().caption.text, 'Caption ek do teen \n', 'the box keeps what he typed');
  assert.equal(r.editor.view().slide.fields.find((f) => f.key === 'heading').value, 'Naya heading ');
  assert.equal(r.events.filter((k) => k === 'full').length, 0, 'the page is not redrawn over the box he is typing in');
  r.editor.type.caption('Caption ek do teen \nchaar');
  await settle(r.c);
  assert.equal(r.app.puts.length, 2);
  assert.equal(r.app.puts[1].doc.caption, 'Caption ek do teen \nchaar', 'the next word is not stuck to the last');
});

test('undo back to the saved text leaves no draft behind: a reload does not bring the undone text back or save it', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.caption('Caption more words');
  r.editor.type.field(1, 'heading', 'Heading changed');
  await r.c.advance(600); // the browser keeps what he typed after a short quiet; the save has not gone out yet
  r.editor.undo();
  r.editor.undo();
  await r.c.advance(2000);
  assert.equal(r.editor.view().caption.text, 'Caption');
  const back = r.again();
  assert.equal(back.editor.view().caption.text, 'Caption', 'the undone caption is not back');
  assert.equal(back.editor.view().notice, '', 'nothing was brought back');
  assert.equal(back.editor.unsaved(), false);
  await back.c.advance(2000);
  assert.deepEqual(back.app.puts.map((p) => p.doc.caption), [], 'and nothing is saved by itself after the reload');
});

test('undo to a text the app holds (not the first one) also drops the draft of the text that was undone', async () => {
  const r = rig();
  r.editor.open();
  r.editor.type.caption('Caption A');
  await settle(r.c);
  finishDraw(r);
  r.editor.type.caption('Caption B');
  await r.c.advance(600);
  r.editor.undo(); // back to A, which the app holds: the draft of B must go
  r.editor.flush(); // the page is closing (pagehide)
  const back = r.again();
  assert.equal(back.editor.view().caption.text, 'Caption A');
  assert.equal(back.editor.view().notice, '');
});

test('a refused text: the status and Approve say it in simple English with the place, the field carries the note, and fixing the text saves it by itself', async () => {
  const r = rig();
  r.editor.open();
  r.app.verdicts.push(Object.assign(new Error('The post is not valid: slides.0.hook: Too big: expected string to have <=80 characters'), { status: 422, code: 'invalid' }));
  r.editor.type.field(0, 'hook', 'x'.repeat(92));
  await settle(r.c);
  assert.equal(r.editor.status().text, 'Not saved. Slide 1, Hook is too long: 92 of 80 characters. Fix it and it saves by itself.');
  assert.equal(r.editor.status().action, null);
  assert.equal(r.editor.approveBlock(), 'Fix the text first: Slide 1, Hook is too long: 92 of 80 characters.');
  assert.deepEqual(r.editor.view().notes['slide-0-hook'], { text: 'Too long: 92 of 80 characters', bad: true });
  assert.doesNotMatch(JSON.stringify([r.editor.status(), r.editor.approveBlock(), r.editor.view().notes]), /too big|expected string|slides\.0/i);
  r.editor.type.field(0, 'hook', 'Short hook');
  await settle(r.c);
  assert.equal(r.app.puts.length, 2, 'the fixed text goes out by itself');
  assert.equal(r.editor.status().text, 'Saved. Drawing the new pictures…');
  assert.equal(r.editor.view().notes['slide-0-hook'], undefined);
});

test('any other failed save: Approve names what to do instead of waiting for a Saved that never comes', async () => {
  const r = rig();
  r.editor.open();
  r.app.verdicts.push(Object.assign(new Error('The app is busy'), { status: 500 }));
  r.editor.type.caption('Caption two words');
  await settle(r.c);
  assert.match(r.editor.status().text, /^Not saved\. /);
  assert.deepEqual(r.editor.status().action, { key: 'retry', label: 'Try again' });
  assert.equal(r.editor.approveBlock(), 'The last change could not be saved. Press Try again first.');
});

test('text brought back from slide 2 opens on slide 2, so he sees what came back', async () => {
  const r = rig();
  r.editor.open();
  r.editor.show(2);
  r.editor.type.field(2, 'heading', 'Typed on the third slide');
  await r.c.advance(600);
  const back = r.again();
  assert.equal(back.editor.slideOn(), 2);
  assert.equal(back.editor.view().slide.index, 2);
});

test('the text panel walks over the slides itself when the page shows fewer pictures than there are slides (none yet, or one slide has none)', async () => {
  const r = rig();
  r.editor.open();
  r.editor.showing(4);
  assert.equal(r.editor.view().slide.walk, false, 'the pictures cover every slide: the strip does the walking');
  r.editor.showing(0); // the page shows no picture (the post is drawn again after a reload)
  assert.equal(r.editor.view().slide.walk, true);
  assert.equal(r.editor.view().slide.missing, null, 'no picture at all is not "slide 5 has none"');
  r.editor.show(3);
  assert.equal(r.editor.view().slide.index, 3, 'he can reach the last slide\u2019s text');
  assert.equal(r.editor.view().slide.fields.find((f) => f.key === 'heading').value, 'Follow');
  r.editor.showing(3);
  assert.equal(r.editor.view().slide.walk, true);
  assert.deepEqual(r.editor.view().slide.missing, { from: 4, to: 4 });
  r.editor.showing(4);
  assert.equal(r.editor.view().slide.walk, false);
});

test('Approve waits with a plain reason while the caption with its hashtags is over 2,200 characters, even when it is saved', async () => {
  const tags = ['#abcdefghijklmnopqrstuvwxyzabcdefghijklmn', '#bbcdefghijklmnopqrstuvwxyzabcdefghijklmn', '#cbcdefghijklmnopqrstuvwxyzabcdefghijklmn', '#dbcdefghijklmnopqrstuvwxyzabcdefghijklmn', '#ebcdefghijklmnopqrstuvwxyzabcdefghijklmn'];
  const over = rig({ raw: rawOf({}, { caption: 'a'.repeat(2100), hashtags: tags }) });
  assert.equal(over.editor.approveBlock(), 'The caption with its hashtags is too long for Instagram: 2,311 of 2,200 characters. Shorten it first.');
  const fits = rig({ raw: rawOf({}, { caption: 'a'.repeat(2100), hashtags: ['#abcdefgh'] }) });
  assert.equal(fits.editor.approveBlock(), '');
});
