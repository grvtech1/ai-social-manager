// UI3 step 9 (S4): the editing parts as markup. Quiet by default; the fields only for the slide on show; the caption edited where it stands; the status
// in words; the conflict and the two questions as they should read. Pure views: no style attribute, no script, nothing escapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionEditView, conflictView, editAskView, editBarView, editView, fieldsView, histView, noticeView, statusView, noteView, countView } from '../public/v5/features/pictures/picture.edit.view.js';
import { pictureView } from '../public/v5/features/pictures/picture.view.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { raw } from '../public/v5/core/html.js';

const field = (over = {}) => ({ key: 'heading', name: 'slide-1-heading', label: 'Headline', multiline: false, list: false, max: 60, value: 'Tool one', lang: '', ...over });
const view = (over = {}) => ({
  can: true, locked: false, why: null, open: false, ask: null, notice: '',
  slide: { index: 1, total: 5, missing: null, fields: [] },
  caption: { text: 'Caption', tags: '#AI #Tools', tagsError: '', counts: { chars: 7, tags: 2, withTags: 19, overCaption: false, overInstagram: false, tagsFull: false }, limit: { caption: 2100, withTags: 2200, tags: 5 } },
  canUndo: false, canRedo: false, conflict: null, ...over,
});
const status = (over = {}) => ({ text: '', kind: 'quiet', action: null, alert: false, ...over });
const clean = (s) => assert.doesNotMatch(String(s), /\sstyle=|<style|<script|\son[a-z]+=/i);

test('quiet by default: the two ways in, "Change the text" and "Change the slides", and nothing else; the fields are not drawn', () => {
  const html = String(editView(view()));
  assert.match(html, /<button[^>]*data-edit="open"[^>]*>Change the text</);
  assert.match(html, /<button[^>]*data-edit="slides"[^>]*>Change the slides</);
  assert.equal((html.match(/<button/g) ?? []).length, 2);
  assert.doesNotMatch(html, /<input|<textarea/);
  assert.match(html, /id="pic-status"/);
  assert.match(html, /id="pic-hist"/);
  clean(html);
});

test('open: the fields of the slide on show are there, each with its label and its own text, under one heading with no slide total; Done is in the bar', () => {
  const v = view({ open: true, slide: { index: 1, total: 5, fields: [field(), field({ key: 'body', name: 'slide-1-body', label: 'Body', multiline: true, max: 240, value: 'Line one\nLine two' })] } });
  const html = String(editView(v));
  assert.doesNotMatch(html, /data-edit="(done|open)"/, 'the open section has no button of its own; Done is in the bar');
  assert.match(html, /<legend[^>]*>Text on this slide<\/legend>/);
  assert.doesNotMatch(html, /Slide 2 of 5|of 5/, 'one total, in one place: under the picture');
  assert.match(String(editBarView(v)), /<button[^>]*data-edit="done"[^>]*>Done</);
  assert.match(html, /<label[^>]*for="pic-f-slide-1-heading"[^>]*>Headline<\/label>/);
  assert.match(html, /<textarea[^>]*id="pic-f-slide-1-heading"[^>]*data-field="slide-1-heading"[^>]*rows="1"[^>]*data-one="1">Tool one<\/textarea>/, 'a one-line box is a box that grows with its text');
  assert.match(html, /<textarea[^>]*id="pic-f-slide-1-body"[^>]*data-field="slide-1-body"[^>]*>Line one\nLine two<\/textarea>/);
  assert.doesNotMatch(html, /<form/);
  clean(html);
});

test('a field marks its language so a Devanagari line is read and spelled as Hindi; every typed character is escaped', () => {
  const html = String(fieldsView(view({ open: true, slide: { index: 0, total: 2, fields: [field({ value: '\u0906\u0938\u093e\u0928 <b>"x"</b>', lang: 'hi' })] } })));
  assert.match(html, /lang="hi"/);
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<b>"x"/);
});

test('a slide with no text to change says so, and a closed editor draws no fields', () => {
  assert.match(String(fieldsView(view({ open: true }))), /This slide has no text to change\./);
  assert.equal(String(fieldsView(view({ open: false }))), '');
});

test('the caption stands where it is and becomes a box in place when he opens the text; hashtags are one line of words', () => {
  const closed = String(pictureView(pictureModel({ id: 'ip_v', title: 'T', state: 'review', slideFiles: [{ n: 1, jpg: '/files/p/ip_v/1.jpg' }], slideText: [], caption: 'A caption\n#AI', renderIssues: [] }), { edit: { section: raw(String(editView(view()))), caption: null } }));
  assert.match(closed, /<p class="pic-cap-text">A caption/);
  assert.doesNotMatch(closed, /<textarea/);
  const edit = String(captionEditView(view({ open: true })));
  assert.match(edit, /<textarea[^>]*id="pic-f-caption"[^>]*data-field="caption"[^>]*>Caption<\/textarea>/);
  assert.match(edit, /<input[^>]*id="pic-f-hashtags"[^>]*data-field="hashtags"[^>]*value="#AI #Tools"/);
  assert.match(edit, /id="pic-count"/);
  assert.match(edit, /Words with or without #, up to 5, separated by spaces\./);
  const open = String(pictureView(pictureModel({ id: 'ip_v', title: 'T', state: 'review', slideFiles: [{ n: 1, jpg: '/files/p/ip_v/1.jpg' }], slideText: [], caption: 'A caption\n#AI', renderIssues: [] }), { edit: { section: raw(String(editView(view({ open: true })))), caption: raw(edit) } }));
  assert.doesNotMatch(open, /pic-cap-text/);
  assert.equal((open.match(/id="pic-f-caption"/g) ?? []).length, 1);
  clean(edit);
});

test('the counter says how long the caption is, and warns in words when Instagram would refuse it', () => {
  assert.equal(String(countView(view())).replace(/<[^>]+>/g, ''), '19 of 2,200 characters, hashtags included', 'one number; the other limit only when it is close or broken');
  const over = String(countView(view({ caption: { ...view().caption, counts: { chars: 2300, tags: 0, withTags: 2300, overCaption: true, overInstagram: true, tagsFull: false } } })));
  assert.match(over, /class="[^"]*bad/);
  assert.match(over, /The caption alone: 2,300 of 2,100 characters/);
  const close = String(countView(view({ caption: { ...view().caption, counts: { chars: 1950, tags: 0, withTags: 1950, overCaption: false, overInstagram: false, tagsFull: false } } })));
  assert.match(close, /The caption alone: 1,950 of 2,100/, 'close to the limit: said');
});

test('the status line: nothing while quiet; Saving as a status; Not saved as an alert with the reason and Try again; the reason is text, never markup', () => {
  assert.equal(String(statusView(status())), '');
  assert.match(String(statusView(status({ text: 'Saving…', kind: 'busy' }))), /<p[^>]*role="status"[^>]*>Saving…<\/p>/);
  const bad = String(statusView(status({ text: 'Not saved. <b>boom</b>', kind: 'bad', alert: true, action: { key: 'retry', label: 'Try again' } })));
  assert.match(bad, /role="alert"/);
  assert.match(bad, /&lt;b&gt;boom/);
  assert.match(bad, /<button[^>]*data-edit="retry"[^>]*>Try again</);
  assert.match(String(noticeView(view({ notice: 'Your unsaved text from earlier was brought back.' }))), /brought back/);
  assert.match(String(noteView({ text: 'Hashtags: A hashtag is letters, digits or _ , 2 to 40 characters.', bad: true })), /class=\"bad\">Hashtags: A hashtag is letters/);
  clean(bad);
});

test('Undo and Redo are two buttons with words, off when there is nothing to do; none when nothing can ever be undone', () => {
  assert.equal(String(histView(view())), '');
  const some = String(histView(view({ canUndo: true })));
  assert.match(some, /<button[^>]*data-edit="undo"[^>]*aria-label="Undo the last change"[^>]*>Undo</);
  assert.match(some, /<button[^>]*data-edit="redo"[^>]*disabled[^>]*>Redo</);
  assert.doesNotMatch(some.split('data-edit="undo"')[1].split('</button>')[0], /disabled/);
  assert.equal(String(histView(view({ canUndo: true, locked: true }))), '', 'a locked post has no Undo');
});

test('an approved post: the lock is said in words and both ways in ask first; no fields', () => {
  const html = String(editView(view({ locked: true })));
  assert.match(html, /This version is approved, so it is locked\./);
  assert.match(html, /<button[^>]*data-edit="unlock"[^>]*>Change the text</);
  assert.match(html, /<button[^>]*data-edit="unlock-slides"[^>]*>Change the slides</);
  assert.doesNotMatch(html, /data-edit="(open|slides)"/);
});

test('a post that cannot change says why in one quiet line and offers no button', () => {
  const html = String(editView(view({ can: false, why: 'This post is posted, so its text cannot change.' })));
  assert.match(html, /This post is posted, so its text cannot change\./);
  assert.doesNotMatch(html, /<button/);
});

test('the bar over the slides says that he does not have to save; the one over his text does not repeat it', () => {
  const bar = (over) => String(editBarView(view({ can: true, ...over })));
  assert.match(bar({ arranging: true }), /id="pic-status"[^>]*><\/div><p class="muted pic-bar-idle">What you change is saved by itself\.<\/p>/);
  assert.doesNotMatch(bar({ open: true }), /pic-bar-idle/);
});

test('the conflict: what changed, the saved version against his text, two choices, his text still on screen', () => {
  const html = String(conflictView(view({ conflict: { changes: [{ where: 'Slide 2: Headline', theirs: 'Saved <i>one</i>', mine: 'Mine' }, { where: 'Caption', theirs: '', mine: 'My caption' }] } })));
  assert.match(html, /This post changed since you opened it/);
  assert.match(html, /Your changes are still here and nothing was lost/);
  assert.match(html, /Slide 2: Headline/);
  assert.match(html, /Saved version/);
  assert.match(html, /Your version/);
  assert.match(html, /Saved &lt;i&gt;one&lt;\/i&gt;/);
  assert.match(html, /<button[^>]*data-edit="keep"[^>]*>Keep my version</);
  assert.match(html, /<button[^>]*data-edit="use"[^>]*>Use the saved version</);
  assert.equal(String(conflictView(view())), '');
  assert.match(String(conflictView(view({ conflict: { changes: [] } }))), /The saved version already has your changes\./);
  clean(html);
});

test('the two questions are native dialogs with a safe button first; neither is drawn unless asked', () => {
  assert.equal(String(editAskView(view())), '');
  const unlock = String(editAskView(view({ ask: 'unlock' })));
  assert.match(unlock, /<dialog[^>]*id="pic-edit-dialog"[^>]*role="alertdialog"/);
  assert.match(unlock, /Change this approved post\?/);
  assert.match(unlock, /This takes your approval back/);
  assert.match(unlock, /data-edit="unlock-stay"[^>]*>Leave it approved</);
  assert.match(unlock, /data-edit="unlock-go"[^>]*>Take approval back and change it</);
  assert.ok(unlock.indexOf('unlock-stay') < unlock.indexOf('unlock-go'), 'the safe button comes first');
  const leave = String(editAskView(view({ ask: 'leave' })));
  assert.match(leave, /Leave without saving\?/);
  assert.match(leave, /data-edit="leave-stay"[^>]*>Stay and keep it</);
  assert.match(leave, /data-edit="leave-go"[^>]*>Leave and lose it</);
  clean(unlock + leave);
});

test('while the fields are open the bar holds only the status, Undo, Redo and Done; closed, there is no editing bar', () => {
  assert.equal(editBarView(view()), null);
  const bar = String(editBarView(view({ open: true })));
  assert.match(bar, /id="pic-status"/);
  assert.match(bar, /id="pic-hist"/);
  assert.deepEqual([...bar.matchAll(/data-edit="([a-z-]+)"/g)].map((m) => m[1]), ['done']);
  assert.doesNotMatch(bar, /approve|reject/i);
  assert.doesNotMatch(String(editView(view({ open: true }))), /id="pic-status"/, 'the status lives in the bar while open');
  assert.match(String(editView(view())), /id="pic-status"/, 'closed: the status stays by the button, so a failure is never hidden');
  clean(bar);
});

test('the conflict box is the first thing in the open panel, above the fields', () => {
  const html = String(editView(view({ open: true, conflict: { changes: [{ where: 'Caption', theirs: 'A', mine: 'B' }] }, slide: { index: 0, total: 2, missing: null, fields: [field()] } })));
  assert.ok(html.indexOf('pic-conflict') > -1 && html.indexOf('pic-conflict') < html.indexOf('pic-fields'));
  assert.match(html, /id="pic-conflict"[^>]*tabindex="-1"/);
});

test('a line with *stars* gets the hint once, under the first field that uses them; a slide with none has no hint', () => {
  const some = String(fieldsView(view({ open: true, slide: { index: 0, total: 2, missing: null, fields: [field({ value: 'Tool one' }), field({ key: 'hook', name: 'slide-0-hook', label: 'Hook', value: 'AI ne *jhoothi* tip' }), field({ key: 'sub', name: 'slide-0-sub', label: 'Sub', value: 'Aur *ek*' })] } })));
  assert.equal(some.split("Put *stars* round a word to mark it yellow.").length - 1, 1);
  assert.ok(some.indexOf('Put *stars*') > some.indexOf('AI ne *jhoothi*') && some.indexOf('Put *stars*') < some.indexOf('Aur *ek*'));
  assert.doesNotMatch(String(fieldsView(view({ open: true, slide: { index: 0, total: 2, missing: null, fields: [field()] } }))), /stars/);
});

test('when the text has slides the pictures do not have, it says which, in words, and shows no second total', () => {
  const one = String(fieldsView(view({ open: true, slide: { index: 0, total: 5, missing: { from: 5, to: 5 }, fields: [field()] } })));
  assert.match(one, /Slide 5 has no picture yet./);
  const more = String(fieldsView(view({ open: true, slide: { index: 0, total: 7, missing: { from: 5, to: 7 }, fields: [field()] } })));
  assert.match(more, /Slides 5 to 7 have no picture yet./);
  assert.doesNotMatch(more, /of 7/);
});

test('on the page, the editing bar takes the place of the usual bar (Approve and Reject) while the fields are open, and gives it back when they close', () => {
  const m = pictureModel({ id: 'ip_v', title: 'T', state: 'review', slideFiles: [{ n: 1, jpg: '/files/p/ip_v/1.jpg' }], slideText: [], caption: 'A caption', renderIssues: [] });
  const usual = raw('<button data-pic="approve">Approve this version</button>');
  const open = String(pictureView(m, { bar: usual, edit: { section: '', caption: null, ask: '', bar: editBarView(view({ open: true })) } }));
  assert.match(open, /id="pic-bar">[^]*data-edit="done"/);
  assert.doesNotMatch(open, /data-pic="approve"/);
  const closed = String(pictureView(m, { bar: usual, edit: { section: '', caption: null, ask: '', bar: null } }));
  assert.match(closed, /data-pic="approve"/);
  assert.doesNotMatch(closed, /data-edit="done"/);
  assert.doesNotMatch(closed, /loading="lazy"/, 'the small pictures all load');
});

test('every box has its own note slot, tied to it for a screen reader; a count is quiet text, a refusal is red words; nothing for no note', () => {
  const html = String(fieldsView(view({ open: true, slide: { index: 0, total: 2, missing: null, fields: [field()] } })));
  assert.match(html, /aria-describedby="pic-note-slide-1-heading"/);
  assert.match(html, /<p class="pic-field-note" id="pic-note-slide-1-heading" data-note="slide-1-heading"><\/p>/);
  const cap = String(captionEditView(view()));
  assert.match(cap, /data-note="caption"/);
  assert.match(cap, /data-note="hashtags"/);
  assert.equal(String(noteView(undefined)), '');
  assert.match(String(noteView({ text: '72 of 80 characters', bad: false })), /class="muted">72 of 80 characters/);
  assert.match(String(noteView({ text: 'Too long: 92 of 80 characters', bad: true })), /class="bad">Too long: 92 of 80 characters/);
  assert.match(String(noteView({ text: '<b>x</b>', bad: true })), /&lt;b&gt;/);
});

test('when the page shows fewer pictures than there are slides, the text panel has its own Previous and Next and says which slide it is on; otherwise it has none', () => {
  const walking = String(fieldsView(view({ open: true, slide: { index: 0, total: 5, walk: true, missing: null, fields: [field()] } })));
  assert.match(walking, /<legend[^>]*>Text on slide 1 of 5<\/legend>/);
  assert.match(walking, /data-edit="text-prev"[^>]*disabled/, 'no slide before the first');
  assert.doesNotMatch(walking, /data-edit="text-next"[^>]*disabled/);
  const last = String(fieldsView(view({ open: true, slide: { index: 4, total: 5, walk: true, missing: null, fields: [field()] } })));
  assert.match(last, /data-edit="text-next"[^>]*disabled/, 'no slide after the last');
  assert.doesNotMatch(last, /data-edit="text-prev"[^>]*disabled/);
  const strip = String(fieldsView(view({ open: true, slide: { index: 1, total: 5, walk: false, missing: null, fields: [field()] } })));
  assert.doesNotMatch(strip, /text-prev|text-next|of 5/);
});

test('the conflict says what each choice does: Keep my version saves ALL he sees, text and order, also where only the other change touched something', () => {
  const html = String(conflictView(view({ conflict: { changes: [{ where: 'Caption', theirs: 'A', mine: 'B' }] } })));
  assert.match(html, /Keep my version saves all the text and the order of the slides as you see them here\. That also replaces anything the other change touched, even where you changed nothing\./);
  assert.match(html, /Use the saved version drops your changes/);
  assert.ok(html.indexOf('Keep my version saves all') < html.indexOf('data-edit="keep"'), 'said before the buttons');
});

test('asked before the slides of an approved post, the question says what each press does', () => {
  const plain = String(editAskView(view({ ask: 'unlock', wants: 'slides' })));
  assert.match(plain, /Changing, adding or moving a slide takes your approval back/);
  assert.match(plain, /data-edit="unlock-go"[^>]*>Open the slides</);
  assert.doesNotMatch(plain, /This takes your approval back|one picture/i);
  const one = String(editAskView(view({ ask: 'unlock', wants: 'slides', oneToo: true })));
  assert.match(one, /Making one picture from a slide does not: this post stays approved\./);
  assert.ok(one.indexOf('unlock-stay') < one.indexOf('unlock-go'), 'the safe button comes first');
  const text = String(editAskView(view({ ask: 'unlock', wants: 'text', oneToo: true })));
  assert.match(text, /This takes your approval back/);
  assert.doesNotMatch(text, /one picture/i);
  clean(plain + one + text);
});
