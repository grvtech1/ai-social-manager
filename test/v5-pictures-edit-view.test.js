// UI3 step 9 (S4): the editing parts as markup. Quiet by default; the fields only for the slide on show; the caption edited where it stands; the status
// in words; the conflict and the two questions as they should read. Pure views: no style attribute, no script, nothing escapes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionEditView, conflictView, editAskView, editView, fieldsView, histView, statusView, countView } from '../public/v5/features/pictures/picture.edit.view.js';
import { pictureView } from '../public/v5/features/pictures/picture.view.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { raw } from '../public/v5/core/html.js';

const field = (over = {}) => ({ key: 'heading', name: 'slide-1-heading', label: 'Headline', multiline: false, list: false, max: 60, value: 'Tool one', lang: '', ...over });
const view = (over = {}) => ({
  can: true, locked: false, why: null, open: false, ask: null, notice: '',
  slide: { index: 1, total: 5, fields: [] },
  caption: { text: 'Caption', tags: '#AI #Tools', tagsError: '', counts: { chars: 7, tags: 2, withTags: 19, overCaption: false, overInstagram: false, tagsFull: false }, limit: { caption: 2100, withTags: 2200, tags: 5 } },
  canUndo: false, canRedo: false, conflict: null, ...over,
});
const status = (over = {}) => ({ text: '', kind: 'quiet', action: null, alert: false, ...over });
const clean = (s) => assert.doesNotMatch(String(s), /\sstyle=|<style|<script|\son[a-z]+=/i);

test('quiet by default: one clear button "Change the text" and nothing else; the fields are not drawn', () => {
  const html = String(editView(view()));
  assert.match(html, /<button[^>]*data-edit="open"[^>]*>Change the text</);
  assert.equal((html.match(/<button/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<input|<textarea/);
  assert.match(html, /id="pic-status"/);
  assert.match(html, /id="pic-hist"/);
  clean(html);
});

test('open: the button says Done and the fields of the slide on show are there, each with its label, its own text and the slide it belongs to', () => {
  const v = view({ open: true, slide: { index: 1, total: 5, fields: [field(), field({ key: 'body', name: 'slide-1-body', label: 'Body', multiline: true, max: 240, value: 'Line one\nLine two' })] } });
  const html = String(editView(v));
  assert.match(html, /<button[^>]*data-edit="done"[^>]*>Done</);
  assert.match(html, /The text of slide 2/);
  assert.match(html, /Slide 2 of 5/);
  assert.match(html, /<label[^>]*for="pic-f-slide-1-heading"[^>]*>Headline<\/label>/);
  assert.match(html, /<input[^>]*type="text"[^>]*id="pic-f-slide-1-heading"[^>]*data-field="slide-1-heading"[^>]*value="Tool one"/);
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
  assert.match(String(countView(view())), /7 of 2100 characters/);
  assert.match(String(countView(view())), /19 of 2200 with the hashtags/);
  const over = String(countView(view({ caption: { ...view().caption, counts: { chars: 2300, tags: 0, withTags: 2300, overCaption: true, overInstagram: true, tagsFull: false } } })));
  assert.match(over, /class="[^"]*bad/);
  assert.match(over, /2300 of 2100 characters/);
});

test('the status line: nothing while quiet; Saving as a status; Not saved as an alert with the reason and Try again; the reason is text, never markup', () => {
  assert.equal(String(statusView(status(), view())), '');
  assert.match(String(statusView(status({ text: 'Saving…', kind: 'busy' }), view())), /<p[^>]*role="status"[^>]*>Saving…<\/p>/);
  const bad = String(statusView(status({ text: 'Not saved. <b>boom</b>', kind: 'bad', alert: true, action: { key: 'retry', label: 'Try again' } }), view()));
  assert.match(bad, /role="alert"/);
  assert.match(bad, /&lt;b&gt;boom/);
  assert.match(bad, /<button[^>]*data-edit="retry"[^>]*>Try again</);
  assert.match(String(statusView(status(), view({ notice: 'Your unsaved text from earlier was brought back.' }))), /brought back/);
  assert.match(String(statusView(status(), view({ caption: { ...view().caption, tagsError: 'A hashtag is letters, digits or _ , 2 to 40 characters.' } }))), /Hashtags: A hashtag is letters/);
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

test('an approved post: the lock is said in words and the button is "Change it"; no fields', () => {
  const html = String(editView(view({ locked: true })));
  assert.match(html, /This version is approved, so its text is locked\./);
  assert.match(html, /<button[^>]*data-edit="unlock"[^>]*>Change it</);
  assert.doesNotMatch(html, /data-edit="open"/);
});

test('a post that cannot change says why in one quiet line and offers no button', () => {
  const html = String(editView(view({ can: false, why: 'This post is posted, so its text cannot change.' })));
  assert.match(html, /This post is posted, so its text cannot change\./);
  assert.doesNotMatch(html, /<button/);
});

test('the conflict: what changed, the saved version against his text, two choices, his text still on screen', () => {
  const html = String(conflictView(view({ conflict: { changes: [{ where: 'Slide 2: Headline', theirs: 'Saved <i>one</i>', mine: 'Mine' }, { where: 'Caption', theirs: '', mine: 'My caption' }] } })));
  assert.match(html, /This post changed since you opened it/);
  assert.match(html, /Your text is still here and nothing was lost/);
  assert.match(html, /Slide 2: Headline/);
  assert.match(html, /Saved version/);
  assert.match(html, /Saved &lt;i&gt;one&lt;\/i&gt;/);
  assert.match(html, /<button[^>]*data-edit="keep"[^>]*>Keep my text</);
  assert.match(html, /<button[^>]*data-edit="use"[^>]*>Use the saved version</);
  assert.equal(String(conflictView(view())), '');
  assert.match(String(conflictView(view({ conflict: { changes: [] } }))), /The saved version already has your text\./);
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
