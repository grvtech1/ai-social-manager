// P09 step 4 (v2): a single picture on the post page: "Export picture" as its one primary (never "publish"), the words after the
// export, the alt text, the switch-off line, and the laptop-only answer shown once as a toast (never in the error box).
import './posts-design-helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './posts-design-helpers.js';

const A = await import('../public/v2/features/posts/posts.api.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');

const OFF_LINE = 'Design tools for image posts are switched off. Turn them on in Settings, AI.';
const READY = 'Ready: export the picture, then post it yourself.';
const model = (d) => A.buildDetail(d, { options: H.OPTIONS });
const page = (d, ui = {}) => String(detailHtml(model(d), ui));
const count = (text, part) => text.split(part).length - 1;

test('an approved single: the status says export, the primary is Export picture, no publish word anywhere', () => {
  const out = page(H.singleOf('approved'));
  const words = H.textOf(out);
  assert.ok(words.includes(READY));
  assert.match(out, /<button[^>]*data-action="export-single"[^>]*>[^<]*Export picture/);
  assert.doesNotMatch(out, /data-action="(publish|publish-all|publish-facebook)"/);
  assert.doesNotMatch(words, /publish/i);
  assert.doesNotMatch(words, /The app cannot publish to Instagram yet/);
});

test('Instagram not being ready never hides Export picture on a single', () => {
  const d = H.singleOf('approved', { instagram: { ready: false, missing: ['Connect Instagram'], via: null } });
  const out = page(d);
  assert.match(out, /data-action="export-single"/);
  assert.ok(H.textOf(out).includes(READY));
  assert.doesNotMatch(H.textOf(out), /cannot publish to Instagram|Where it goes|Connect Instagram/);
});

test('a single has no Where section, no slide strip and no slide-count line', () => {
  const out = page(H.singleOf('approved'));
  assert.doesNotMatch(out, /pp-sec-where|pp-pstrip|pp-plimits/);
  assert.match(page(H.detail('approved', {}, { on: true, ids: true })), /pp-sec-where/, 'a carousel keeps its Where section');
});

test('the Approve toast of a single says export; a carousel keeps its own words', async () => {
  const single = await H.openPost(H.singleOf('review'));
  await single.click('approve');
  assert.equal(single.log.toasts.at(-1)[0], 'Approved. Export the picture when you are ready.');
  const carousel = await H.openPost(H.detail('review', {}, { on: true, ids: true }));
  await carousel.click('approve');
  assert.equal(carousel.log.toasts.at(-1)[0], 'Approved. It is locked and ready to publish.');
});

test('alt text: pre-filled, labelled, saved with the caption; Approve is off with a reason until there is one', () => {
  const filled = page(H.singleOf('review'));
  assert.match(filled, /Short description for people who cannot see the picture/);
  assert.match(filled, /data-alt[^>]*>Search Gmail by sender</);
  const empty = page(H.singleOf('review', {}, { altText: '' }));
  assert.match(empty, /data-action="approve"[^>]*aria-disabled="true"/);
  assert.ok(H.textOf(empty).includes('Add a short description first.'));
  assert.doesNotMatch(page(H.singleOf('review')), /Add a short description first/);
});

test('saving the caption of a single sends its short description too; typing it counts as unsaved', async () => {
  const p = await H.openPost(H.singleOf('review'));
  await p.type({ 'data-alt': '' }, 'A new description');
  await p.click('caption-save');
  assert.deepEqual(p.log.sent.at(-1), ['caption', 'p1', { caption: 'Three Gmail tricks that save time every week.', hashtags: ['#AI'], altText: 'A new description' }]);
  const dirty = A.unsavedChanges(model(H.singleOf('review')), { caption: { text: 'Three Gmail tricks that save time every week.', tags: ['#AI'], alt: 'changed' } });
  assert.equal(dirty.count, 1);
  const same = A.unsavedChanges(model(H.singleOf('review')), { caption: { text: 'Three Gmail tricks that save time every week.', tags: ['#AI'], alt: 'Search Gmail by sender' } });
  assert.equal(same.count, 0);
});

test('Export picture sends the request and then says where the picture is, in the video export\'s way', async () => {
  const dir = 'D:/exports/2026-12-20_single_p1';
  const p = await H.openPost(H.singleOf('approved'), { answers: { exportSingle: { dir, reused: false, files: ['image.jpg'], post: {} } } });
  await p.click('export-single');
  assert.deepEqual(p.log.sent[0], ['exportSingle', 'p1', {}]);
  assert.ok(H.textOf(p.el.innerHTML).includes('Picture saved. Nothing was posted. Post it yourself from this folder:'));
  assert.match(p.el.innerHTML, new RegExp(`<code[^>]*>${dir}</code>`));
  assert.match(p.el.innerHTML, /data-action="copy"/, 'Copy caption is still there');
});

test('the switch off, on a single made while it was on: Export picture stays, off, and its reason is the one line', () => {
  const out = page(H.singleOf('approved', {}, { on: false }));
  assert.match(out, /data-action="export-single"[^>]*aria-disabled="true"/);
  assert.equal(count(H.textOf(out), OFF_LINE), 1);
  const review = H.textOf(page(H.singleOf('review', {}, { on: false })));
  assert.equal(count(review, OFF_LINE), 1);
});

test('the switch on shows no switch-off line', () => {
  assert.doesNotMatch(H.textOf(page(H.singleOf('approved'))), /switched off/);
});

const phoneAnswer = (message) => Object.assign(new Error(message), { code: 'laptop_only', status: 403, hint: 'Open the app on the laptop.' });

test('from a paired phone each laptop-only button shows the server\'s sentence once, as a toast, and nothing else', async () => {
  for (const [action, name, sentence] of [['export-single', 'exportSingle', 'Export the picture at the laptop.'], ['undo', 'undo', 'Undo this at the laptop.'], ['slide-single', 'single', 'Make the picture at the laptop.']]) {
    const post = { undo: { ...H.singleOf('approved'), undoSteps: 2 }, 'slide-single': H.detail('review', {}, { on: true, ids: true }) }[action] ?? H.singleOf('approved');
    const p = await H.openPost(post, { phone: true, answers: { [name]: () => { throw phoneAnswer(sentence); } } });
    await p.click(action);
    assert.deepEqual(p.log.toasts.map(([text]) => text), [sentence], action);
    assert.equal(p.log.said.filter(([kind]) => kind === 'assertive').length, 0, `${action}: nothing assertive`);
    assert.deepEqual(p.log.said, [], `${action}: the toast is the one announcement`);
    assert.doesNotMatch(p.el.innerHTML, /pp-perr|That did not work/, `${action}: the error box stays empty`);
    assert.ok(!p.log.toasts[0][0].includes('Open the app on the laptop'), 'the hint is not in the toast');
  }
});

test('Export picture and Undo stay visible on a phone; Make one picture is not on a single\'s own page (L7)', () => {
  const out = page({ ...H.singleOf('approved'), undoSteps: 1 });
  for (const action of ['export-single', 'undo']) assert.match(out, new RegExp(`data-action="${action}"`));
  assert.doesNotMatch(out, /data-action="slide-single"/);
  assert.doesNotMatch(H.textOf(out), /Make one picture from this slide/);
  assert.match(page(H.detail('review', {}, { on: true, ids: true })), /data-action="slide-single"/, 'a carousel keeps it');
});

test('H1: switch OFF, a single made earlier: no short-description field, and Save caption never sends altText; the caption saves', async () => {
  const off = H.singleOf('review', {}, { on: false });
  const out = page(off);
  assert.doesNotMatch(out, /data-alt|pp-alt/);
  assert.doesNotMatch(H.textOf(out), /Short description for people who cannot see the picture/);
  const p = await H.openPost(off);
  await p.type({ 'data-caption': '' }, 'A new caption');
  await p.click('caption-save');
  assert.deepEqual(p.log.sent.at(-1), ['caption', 'p1', { caption: 'A new caption', hashtags: ['#AI'] }]);
  assert.ok(!('altText' in p.log.sent.at(-1)[2]));
  assert.equal(p.log.toasts.at(-1)[0], 'Caption saved.');
  assert.match(page(H.singleOf('review')), /data-alt/, 'switch on: the field is there');
});

test('L8: a single shows the short-description field even when its caption is empty', () => {
  const d = H.singleOf('review');
  d.spec.caption = '';
  const out = page(d);
  assert.match(out, /data-alt[^>]*>Search Gmail by sender</);
  assert.match(out, /data-action="caption-save"/);
});

test('L6: a single\'s page shows Reject while it can be changed (switch on); not when posted, not with the switch off', () => {
  for (const state of ['review', 'approved']) assert.match(page(H.singleOf(state)), /data-action="reject"/, state);
  assert.doesNotMatch(page(H.singleOf('published')), /data-action="reject"/);
  assert.doesNotMatch(page(H.singleOf('review', {}, { on: false })), /data-action="reject"/);
  assert.match(page(H.detail('review', {}, { on: true, ids: true })), /data-action="reject"/, 'a carousel keeps its Reject');
});
