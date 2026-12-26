// UI3 step 9 (S4): the document he edits (slides, caption, hashtags) as whole immutable snapshots, and who may edit it. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { changesBetween, docOf, editRules, fieldsOf, sameDoc, setCaption, setField, setTags, tagsText, valueOf } from '../public/v5/features/pictures/picture.doc.model.js';

const slides = () => [
  { type: 'cover', hook: 'Three AI tools', sub: 'Save an hour', badge: 'NEW' },
  { type: 'point', heading: 'Tool one', body: 'Line one\nLine two' },
  { type: 'list', heading: 'Steps', items: ['Open it', 'Press go'] },
  { type: 'cta', heading: 'Follow', body: 'For more' },
];
const raw = (over = {}) => ({ id: 'ip_a', state: 'review', specHash: 'h1', importStatus: null, spec: { slides: slides(), caption: 'A caption', hashtags: ['#AI', '#Tools'] }, ...over });

test('docOf is the post as whole values, deeply frozen; no spec means no document', () => {
  const d = docOf(raw());
  assert.deepEqual(Object.keys(d), ['slides', 'caption', 'hashtags']);
  assert.equal(d.slides.length, 4);
  assert.ok(Object.isFrozen(d) && Object.isFrozen(d.slides) && Object.isFrozen(d.slides[1]) && Object.isFrozen(d.hashtags));
  assert.equal(docOf(raw({ spec: null })), null);
  assert.equal(docOf({}), null);
  assert.deepEqual(docOf(raw({ spec: { slides: slides() } })).hashtags, [], 'a missing caption and tags are empty, not undefined');
  assert.equal(docOf(raw({ spec: { slides: slides() } })).caption, '');
});

test('sameDoc compares by value, whatever the key order', () => {
  assert.equal(sameDoc(docOf(raw()), docOf(raw())), true);
  const a = docOf(raw());
  const b = { hashtags: a.hashtags, caption: a.caption, slides: a.slides.map((s) => Object.fromEntries(Object.entries(s).reverse())) };
  assert.equal(sameDoc(a, b), true);
  assert.equal(sameDoc(a, setCaption(a, 'Other')), false);
  assert.equal(sameDoc(null, a), false);
  assert.equal(sameDoc(null, null), true);
});

test('fieldsOf lists the text of one slide with its saved value, from the older screen\u2019s own field rules', () => {
  const d = docOf(raw());
  assert.deepEqual(fieldsOf(d, 1).map((f) => [f.key, f.value, f.multiline, f.list]), [['heading', 'Tool one', false, false], ['body', 'Line one\nLine two', true, false]]);
  assert.deepEqual(fieldsOf(d, 2).find((f) => f.key === 'items'), { ...fieldsOf(d, 2).find((f) => f.key === 'items') });
  assert.equal(fieldsOf(d, 2).find((f) => f.key === 'items').value, 'Open it\nPress go');
  assert.ok(fieldsOf(d, 0).find((f) => f.key === 'hook').max > 0, 'a limit the server also sets is passed on');
  assert.deepEqual(fieldsOf(d, 9), []);
  assert.equal(valueOf(d.slides[2], { key: 'items', list: true }), 'Open it\nPress go');
});

test('setField returns a new document and leaves the old one alone; text is cleaned the way the older screen cleans it', () => {
  const d = docOf(raw());
  const n = setField(d, 1, 'heading', '  Naya heading  ');
  assert.notEqual(n, d);
  assert.equal(d.slides[1].heading, 'Tool one');
  assert.equal(n.slides[1].heading, 'Naya heading');
  assert.equal(n.slides[0], d.slides[0], 'the other slides are the same objects');
  assert.ok(Object.isFrozen(n) && Object.isFrozen(n.slides[1]));
  assert.deepEqual(setField(d, 2, 'items', 'A\n\n B ').slides[2].items, ['A', 'B']);
  assert.equal(setField(d, 1, 'nope', 'x'), d, 'a key that is not a text field changes nothing');
  assert.equal(setField(d, 9, 'heading', 'x'), d);
});

test('setCaption and setTags: the caption as typed; the tags from words with or without #, the older rules for each tag', () => {
  const d = docOf(raw());
  assert.equal(setCaption(d, 'Naya caption').caption, 'Naya caption');
  assert.equal(setCaption(d, 'Naya caption').slides, d.slides);
  const ok = setTags(d, 'AI, #Tools   #Naya');
  assert.deepEqual(ok.doc.hashtags, ['#AI', '#Tools', '#Naya']);
  assert.equal(ok.error, null);
  assert.equal(setTags(d, '').doc.hashtags.length, 0);
  const bad = setTags(d, '#AI #no-way');
  assert.equal(bad.doc, d, 'a tag that is not allowed changes nothing');
  assert.match(bad.error, /letters|digits/i);
  assert.match(setTags(d, '#a1 #a2 #a3 #a4 #a5 #a6').error, /5|five/i);
  assert.equal(setTags(d, '#AI #ai').error !== null, true, 'the same tag twice is said');
  assert.equal(tagsText(d), '#AI #Tools');
});

test('changesBetween says what differs between the saved version and his: where, theirs, his', () => {
  const base = docOf(raw());
  const theirs = setCaption(setField(base, 1, 'heading', 'Tool two'), 'Their caption');
  const mine = setCaption(setField(base, 1, 'heading', 'Tool three'), 'My caption');
  const c = changesBetween(theirs, mine);
  assert.deepEqual(c.map((x) => x.where), ['Slide 2: Headline', 'Caption']);
  assert.deepEqual(c[0], { where: 'Slide 2: Headline', theirs: 'Tool two', mine: 'Tool three' });
  assert.deepEqual(changesBetween(base, base), []);
  assert.deepEqual(changesBetween(base, setTags(base, '#Only').doc).map((x) => x.where), ['Hashtags']);
  const fewer = { ...base, slides: base.slides.slice(0, 3) };
  assert.deepEqual(changesBetween(base, fewer), [{ where: 'The slides', theirs: '4 slides', mine: '3 slides' }]);
});

test('changesBetween: the same slides in another order are one line about the order, not a list of words; as many slides but other ones say so', () => {
  const base = docOf(raw());
  const order = [{ where: 'The order of the slides', theirs: 'As it was saved.', mine: 'As you put them.' }];
  const [cover, point, list, cta] = base.slides;
  assert.deepEqual(changesBetween(base, { ...base, slides: [cover, list, point, cta] }), order);
  const twin = { type: 'point', heading: 'Tool nine', body: 'Line nine' };
  const alike = { ...base, slides: [cover, point, twin, cta] };
  assert.deepEqual(changesBetween(alike, { ...alike, slides: [cover, twin, point, cta] }), order, 'two slides of one kind that changed places');
  assert.deepEqual(changesBetween(base, { ...base, slides: [cover, point, twin, cta] }), [{ where: 'The slides', theirs: '4 slides', mine: '4 slides, not the same ones' }]);
  assert.deepEqual(changesBetween(base, { ...base, caption: 'Other', slides: [cover, list, point, cta] }).map((x) => x.where), ['The order of the slides', 'Caption']);
});

test('editRules: review and a draw in progress can be edited; approved is locked until he agrees; the rest is read only with the reason', () => {
  assert.deepEqual(editRules(raw()), { can: true, locked: false, why: null });
  assert.equal(editRules(raw({ state: 'generating' })).can, true);
  assert.deepEqual(editRules(raw({ state: 'generating', spec: null })), { can: false, locked: false, why: null }, 'the AI is still writing it: the page says that already');
  const approved = editRules(raw({ state: 'approved' }));
  assert.deepEqual([approved.can, approved.locked], [true, true]);
  for (const state of ['published', 'publishing', 'failed', 'rejected']) {
    const r = editRules(raw({ state }));
    assert.equal(r.can, false, state);
    assert.match(r.why, /./);
  }
  assert.match(editRules(raw({ state: 'published' })).why, /posted/i);
  assert.equal(editRules(raw({ importStatus: 'verified' })).can, false);
  assert.match(editRules(raw({ importStatus: 'verified' })).why, /imported/i);
  assert.equal(editRules(raw({ spec: null })).can, false);
  assert.equal(editRules(raw({ state: 'mystery' })).can, false, 'an unknown state is read only');
  assert.equal(editRules(raw({ job: { type: 'imagepost.publish', status: 'running' } })).can, false, 'while it is being posted nothing changes');
});

test('restoreDoc brings back text kept in the browser over the saved document, field by field, and says whether the saved text moved on meanwhile', async () => {
  const { restoreDoc, draftName } = await import('../public/v5/features/pictures/picture.doc.model.js');
  assert.equal(draftName.slide(2, 'heading'), 'slide-2-heading');
  assert.equal(draftName.caption, 'caption');
  assert.equal(draftName.tags, 'hashtags');
  const d = docOf(raw());
  const kept = { 'slide-1-heading': { text: 'Kept heading', serverChanged: false }, caption: { text: 'Kept caption', serverChanged: false }, hashtags: { text: '#New #Ones', serverChanged: false } };
  const seen = [];
  const out = restoreDoc(d, (field, serverText) => { seen.push([field, serverText]); return kept[field] ?? null; });
  assert.equal(out.doc.slides[1].heading, 'Kept heading');
  assert.equal(out.doc.caption, 'Kept caption');
  assert.deepEqual(out.doc.hashtags, ['#New', '#Ones']);
  assert.deepEqual(out.fields.sort(), ['caption', 'hashtags', 'slide-1-heading']);
  assert.equal(out.serverChanged, false);
  assert.ok(seen.some(([f, t]) => f === 'slide-1-body' && t === 'Line one\nLine two'), 'each field is asked with the text the app holds now');
  assert.equal(restoreDoc(d, () => null).doc, d, 'nothing kept: the same document');
  assert.equal(restoreDoc(d, (f) => (f === 'caption' ? { text: 'Kept', serverChanged: true } : null)).serverChanged, true);
  assert.equal(restoreDoc(d, (f) => (f === 'hashtags' ? { text: '#no-way', serverChanged: false } : null)).doc.hashtags.join(), '#AI,#Tools', 'tags that are not allowed are not brought back');
});

test('sameDoc is "the same to the server": spaces around a line or the caption and a slide id the server gave do not make a different document', () => {
  const a = docOf(raw());
  assert.equal(sameDoc(a, setCaption(a, `${a.caption} \n`)), true, 'the server trims the caption');
  assert.equal(sameDoc(a, setField(a, 0, 'hook', ` ${a.slides[0].hook}  `)), true, 'and every line');
  const withIds = { ...a, slides: a.slides.map((s, i) => ({ id: `s${i + 1}`, ...s })) };
  assert.equal(sameDoc(a, withIds), true, 'a slide that had no id gets one');
  assert.equal(sameDoc(a, setCaption(a, `${a.caption} more`)), false, 'a real change is still a change');
  assert.equal(sameDoc(a, setField(a, 0, 'hook', 'Not the same hook')), false);
});
